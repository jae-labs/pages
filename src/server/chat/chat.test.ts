import { createHash } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import {
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_SECONDS,
  buildChatResponse,
  buildPublicFacts,
  buildSystemPrompt,
  checkRateLimit,
  createChatHandler,
  hashClientIdentity,
  parseMessage,
  probeRateLimit,
  verifyTurnstileToken
} from './chat';
import { faqs } from '../../config/portfolio';
import { onRequest } from '../../../functions/api/chat';

const jsonRequest = (body: unknown, headers: HeadersInit = {}) =>
  new Request('https://example.test/api/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers
    },
    body: JSON.stringify(body)
  });

const readJson = async <T>(response: Response) => response.json() as Promise<T>;

const createKv = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));

  return {
    values,
    async get(key: string) {
      return values.get(key) ?? null;
    },
    async put(key: string, value: string) {
      values.set(key, value);
    }
  };
};

describe('chat public facts', () => {
  test('builds prompt with clone disclaimer and public-site-only boundary', () => {
    const prompt = buildSystemPrompt(['The demo publishes public reliability engineering facts.']);

    expect(prompt).toMatch(/not the biological [^<.]+/);
    expect(prompt).toContain('limited artificial clone');
    expect(prompt).toContain('public-site facts');
    expect(prompt).toContain('satirical personal-branding page');
    expect(prompt).toContain('If a question is outside the public-site facts, explain your scope');
    expect(prompt).toContain('Do not answer requests for private facts');
    expect(prompt).toContain('The demo publishes public reliability engineering facts.');
  });

  test('derives non-empty facts from public portfolio content', () => {
    const facts = buildPublicFacts();

    expect(facts.length).toBeGreaterThan(5);
    expect(facts.join('\n')).toContain('Deployments');
    const limitations = faqs.find(({ q }) => /^Does \S+ make mistakes\?$/.test(q));
    const faqFact = limitations && `FAQ: ${limitations.q} ${limitations.a}`;
    expect(faqFact !== undefined && facts.includes(faqFact)).toBe(true);
    expect(facts.join('\n')).toContain('25 days of annual offline status');
  });
});

describe('chat rate limiting', () => {
  test('allows requests below the fixed-window limit', async () => {
    const kv = createKv();

    const result = await checkRateLimit(kv, 'ip:203.0.113.10', 1_000);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(RATE_LIMIT_MAX_REQUESTS - 1);
  });

  test('blocks requests after the fixed-window limit', async () => {
    const kv = createKv({
      'chat-rate:ip:203.0.113.10': JSON.stringify({
        windowStart: 1_000,
        count: RATE_LIMIT_MAX_REQUESTS
      })
    });

    const result = await checkRateLimit(kv, 'ip:203.0.113.10', 2_000);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
  });
});

describe('chat API handler', () => {
  test('stores only an expiring counter under a hashed identity', async () => {
    const values = new Map<string, string>();
    const put = vi.fn(async (key: string, value: string, options?: { expirationTtl?: number }) => {
      void options;
      values.set(key, value);
    });
    const kv = { get: async (key: string) => values.get(key) ?? null, put };
    const fetchUpstream = vi.fn().mockResolvedValue(
      Response.json({ choices: [{ message: { content: 'Example reply' } }] })
    );
    const handler = createChatHandler({ fetchUpstream, now: () => 1_000 });
    const env = { NVN_LLM_TOKEN: 'test-token', RATE_LIMIT_KV: kv };
    const headers = { 'cf-connecting-ip': '203.0.113.10' };
    const key = `chat-rate:${createHash('sha256').update('ip:203.0.113.10').digest('hex')}`;
    expect((await handler(jsonRequest({ message: 'unique private message' }, headers), env)).status).toBe(200);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toBe(key);
    expect(JSON.parse(put.mock.calls[0][1])).toEqual({ windowStart: 1, count: 1 });
    expect(put.mock.calls[0][2]).toEqual({ expirationTtl: 600 });
    await handler(new Request('https://example.test/api/chat', { headers }), env);
    expect(put).toHaveBeenCalledTimes(1);
    values.set(key, JSON.stringify({ windowStart: 1, count: RATE_LIMIT_MAX_REQUESTS }));
    expect((await handler(jsonRequest({ message: 'another message' }, headers), env)).status).toBe(429);
    expect(put).toHaveBeenCalledTimes(1);
  });

  test('shares one fixed-window quota between requests and read-only probes without affecting another client', async () => {
    const kv = createKv();
    let nowMs = 1_000;
    const fetchUpstream = vi.fn().mockImplementation(() =>
      Promise.resolve(Response.json({ choices: [{ message: { content: 'Example reply' } }] }))
    );
    const handler = createChatHandler({ fetchUpstream, now: () => nowMs });
    const env = { NVN_LLM_TOKEN: 'test-token', RATE_LIMIT_KV: kv };
    const ip = '203.0.113.10';
    const send = (identity: string) => handler(
      jsonRequest({ message: 'Hello' }, { 'cf-connecting-ip': identity }), env
    );
    const probe = () => handler(
      new Request('https://example.test/api/chat', { headers: { 'cf-connecting-ip': ip } }), env
    );

    for (let count = 1; count <= RATE_LIMIT_MAX_REQUESTS; count++) {
      const response = await send(ip);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ remaining: RATE_LIMIT_MAX_REQUESTS - count });
    }
    const beforeProbe = new Map(kv.values);
    expect(await (await probe()).json()).toEqual({ allowed: false, retryAfter: RATE_LIMIT_WINDOW_SECONDS });
    expect(kv.values).toEqual(beforeProbe);

    nowMs += (RATE_LIMIT_WINDOW_SECONDS - 1) * 1_000;
    const blocked = await send(ip);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('1');
    expect(fetchUpstream).toHaveBeenCalledTimes(RATE_LIMIT_MAX_REQUESTS);
    expect(kv.values).toEqual(beforeProbe);

    const otherClient = await send('203.0.113.11');
    expect(otherClient.status).toBe(200);
    expect(await otherClient.json()).toMatchObject({ remaining: RATE_LIMIT_MAX_REQUESTS - 1 });

    nowMs += 1_000;
    expect(await (await probe()).json()).toEqual({ allowed: true, retryAfter: 0 });
    const nextWindow = await send(ip);
    expect(nextWindow.status).toBe(200);
    expect(await nextWindow.json()).toMatchObject({ remaining: RATE_LIMIT_MAX_REQUESTS - 1 });
    expect(fetchUpstream).toHaveBeenCalledTimes(RATE_LIMIT_MAX_REQUESTS + 2);
  });

  test.each(['', null, 42, {}])('rejects invalid messages (%j) before calling upstream', async (message) => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream });

    const response = await handler(jsonRequest({ message }), {
      NVN_LLM_TOKEN: 'token',
      RATE_LIMIT_KV: createKv()
    });

    expect(response.status).toBe(400);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('sends constrained public-facts prompt to upstream API', async () => {
    const fetchUpstream = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: 'I am a limited artificial clone for the demo.' } }]
      })
    );
    const handler = createChatHandler({ fetchUpstream, now: () => 1_000 });

    const response = await handler(jsonRequest({ message: 'What do you do?' }), {
      NVN_LLM_TOKEN: 'token',
      RATE_LIMIT_KV: createKv()
    });
    const body = await readJson<{ reply: string }>(response);
    const [, requestInit] = fetchUpstream.mock.calls[0] as [string, RequestInit];
    const requestBody = JSON.parse(String(requestInit.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      chat_template_kwargs: { enable_thinking: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.reply).toContain('limited artificial clone');
    expect(fetchUpstream).toHaveBeenCalledWith(
      'https://integrate.api.nvidia.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer token'
        })
      })
    );
    expect(requestBody.model).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(requestBody.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(requestBody.messages[0]?.content).toContain('public-site facts');
    expect(requestBody.messages[1]).toEqual({ role: 'user', content: 'What do you do?' });
  });

  test('returns 429 when the KV limit is exhausted', async () => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream, now: () => 1_700_000_000_000 });
    const identityHash = await hashClientIdentity('ip:198.51.100.7');
    const kv = createKv({
      [`chat-rate:${identityHash}`]: JSON.stringify({
        windowStart: 1_699_999_700,
        count: RATE_LIMIT_MAX_REQUESTS
      })
    });

    const response = await handler(
      jsonRequest({ message: 'hello' }, { 'cf-connecting-ip': '198.51.100.7' }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: kv
      }
    );

    expect(response.status).toBe(429);
    const body = await readJson<{ error: string }>(response);
    expect(body.error).toMatch(/^I have exhausted my request capacity for this operational window\. Wait 5m for neural cooldown\./);
    expect(response.headers.get('retry-after')).toBe('300');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('rate limits by IP even when clientSessionId is provided', async () => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream, now: () => 1_700_000_000_000 });
    const ipHash = await hashClientIdentity('ip:198.51.100.7');
    const kv = createKv({
      [`chat-rate:${ipHash}`]: JSON.stringify({
        windowStart: 1_699_999_700,
        count: RATE_LIMIT_MAX_REQUESTS
      })
    });

    const response = await handler(
      jsonRequest({ message: 'hello', clientSessionId: 'session-12345' }, { 'cf-connecting-ip': '198.51.100.7' }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: kv
      }
    );

    expect(response.status).toBe(429);
    const body = await readJson<{ error: string }>(response);
    expect(body.error).toMatch(/^I have exhausted my request capacity for this operational window\. Wait 5m for neural cooldown\./);
    expect(response.headers.get('retry-after')).toBe('300');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('returns a controlled 503 when rate-limit storage cannot record a request', async () => {
    using warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream });
    const response = await handler(jsonRequest({ message: 'What does this demo do?' }), {
      NVN_LLM_TOKEN: 'token',
      RATE_LIMIT_KV: {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn().mockRejectedValue(new Error('storage unavailable'))
      }
    });

    expect(response.status).toBe(503);
    expect(warn).toHaveBeenCalledWith('chat_rate_limit_storage_failed');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('serves a fresh reply after a transient upstream failure at the Pages endpoint', async () => {
    using warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchUpstream = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('Synthetic upstream connection dropped'))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: 'The service is back.' } }]
      }));
    const env = { NVN_LLM_TOKEN: 'synthetic-token', RATE_LIMIT_KV: createKv() };
    vi.stubGlobal('fetch', fetchUpstream);

    try {
      const first = await onRequest({ request: jsonRequest({ message: 'What does the demo do?' }), env });
      expect(first.status).toBe(502);
      expect(first.headers.get('cache-control')).toBe('no-store');
      await expect(first.json()).resolves.toEqual({ error: 'The clone is temporarily unavailable.' });
      expect(warn).toHaveBeenCalledOnce();

      const retry = await onRequest({ request: jsonRequest({ message: 'What does the demo do?' }), env });
      expect(retry.status).toBe(200);
      expect(retry.headers.get('cache-control')).toBe('no-store');
      await expect(retry.json()).resolves.toEqual({
        reply: 'The service is back.',
        remaining: RATE_LIMIT_MAX_REQUESTS - 2
      });
      expect(fetchUpstream).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('maps upstream API failures to a safe gateway error', async () => {
    const fetchUpstream = vi.fn().mockResolvedValue(Response.json({ error: 'bad upstream' }, { status: 500 }));
    using warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createChatHandler({ fetchUpstream, now: () => 1_000 });

    const response = await handler(jsonRequest({ message: 'hello' }), {
      NVN_LLM_TOKEN: 'token',
      RATE_LIMIT_KV: createKv()
    });
    const body = await readJson<{ error: string }>(response);

    expect(response.status).toBe(502);
    expect(warn).toHaveBeenCalledWith('chat_inference_failed', {
      kind: 'http',
      upstreamStatus: 500,
      durationMs: expect.any(Number)
    });
    expect(body.error).toBe('The clone is temporarily unavailable.');
  });
});

describe('upstream response parsing', () => {
  test('extracts assistant text from chat completions payload', async () => {
    const response = await buildChatResponse(
      'hello',
      'token',
      vi.fn().mockResolvedValue(
        Response.json({
          choices: [{ message: { content: 'Public answer.' } }]
        })
      )
    );

    expect(response).toBe('Public answer.');
  });
});

describe('Turnstile captcha verification', () => {
  test('verifyTurnstileToken returns true when siteverify succeeds', async () => {
    const fetchTurnstile = vi.fn().mockResolvedValue(
      Response.json({ success: true })
    );

    const result = await verifyTurnstileToken(
      'token-abc',
      'secret-key-123',
      '203.0.113.10',
      fetchTurnstile
    );

    expect(result).toBe(true);
    expect(fetchTurnstile).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' }
      })
    );
  });

  test('verifyTurnstileToken returns false when siteverify fails', async () => {
    const fetchTurnstile = vi.fn().mockResolvedValue(
      Response.json({ success: false })
    );

    const result = await verifyTurnstileToken(
      'token-abc',
      'secret-key-123',
      '203.0.113.10',
      fetchTurnstile
    );

    expect(result).toBe(false);
  });

  test('createChatHandler rejects request if Turnstile token is missing and secret key is set', async () => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream });

    const response = await handler(
      jsonRequest({ message: 'hello' }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ error: string }>(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe('Security verification is required.');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('createChatHandler rejects request if Turnstile token is invalid and secret key is set', async () => {
    const fetchUpstream = vi.fn();
    const fetchTurnstile = vi.fn().mockResolvedValue(
      Response.json({ success: false })
    );
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile });

    const response = await handler(
      jsonRequest({ message: 'hello', 'cf-turnstile-response': 'invalid-token' }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ error: string }>(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe('Security verification failed. Please try again.');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('createChatHandler accepts request and calls NIM if Turnstile token is valid and secret key is set', async () => {
    const fetchUpstream = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: 'Success reply.' } }]
      })
    );
    const fetchTurnstile = vi.fn().mockResolvedValue(
      Response.json({ success: true })
    );
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile, now: () => 1_000 });

    const response = await handler(
      jsonRequest({ message: 'hello', 'cf-turnstile-response': 'valid-token' }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ reply: string }>(response);

    expect(response.status).toBe(200);
    expect(body.reply).toBe('Success reply.');
    expect(fetchUpstream).toHaveBeenCalled();
  });

  test('createChatHandler generates and returns a signature if valid Turnstile token and clientSessionId are provided', async () => {
    const fetchUpstream = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: 'Success reply.' } }]
      })
    );
    const fetchTurnstile = vi.fn().mockResolvedValue(
      Response.json({ success: true })
    );
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile, now: () => 1_000 });

    const sessionId = `${1_000 * 1000}:some-uuid`;
    const response = await handler(
      jsonRequest({ message: 'hello', 'cf-turnstile-response': 'valid-token', clientSessionId: sessionId }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ reply: string; clientSessionSignature: string }>(response);

    expect(response.status).toBe(200);
    expect(body.clientSessionSignature).toBeDefined();

    // Verify the returned signature is correct
    const expectedSig = await hashClientIdentity(`${sessionId}:secret`);
    expect(body.clientSessionSignature).toBe(expectedSig);
  });

  test('createChatHandler bypasses Turnstile verification when a valid clientSessionId and clientSessionSignature are provided', async () => {
    const fetchUpstream = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: 'Success reply.' } }]
      })
    );
    const fetchTurnstile = vi.fn();
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile, now: () => 1_000_000 });

    const sessionId = `${1_000 * 1000}:some-uuid`;
    const signature = await hashClientIdentity(`${sessionId}:secret`);

    const response = await handler(
      jsonRequest({
        message: 'hello',
        clientSessionId: sessionId,
        clientSessionSignature: signature
      }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ reply: string; clientSessionSignature: string }>(response);

    expect(response.status).toBe(200);
    expect(body.reply).toBe('Success reply.');
    expect(body.clientSessionSignature).toBe(signature);
    expect(fetchTurnstile).not.toHaveBeenCalled();
    expect(fetchUpstream).toHaveBeenCalled();
  });

  test('createChatHandler rejects request if the clientSessionSignature is invalid', async () => {
    const fetchUpstream = vi.fn();
    const fetchTurnstile = vi.fn();
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile, now: () => 1_000_000 });

    const sessionId = `${1_000 * 1000}:some-uuid`;
    const response = await handler(
      jsonRequest({
        message: 'hello',
        clientSessionId: sessionId,
        clientSessionSignature: 'wrong-signature'
      }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ error: string }>(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe('Security verification is required.');
    expect(fetchTurnstile).not.toHaveBeenCalled();
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('createChatHandler rejects request if the session timestamp is expired', async () => {
    const fetchUpstream = vi.fn();
    const fetchTurnstile = vi.fn();
    // Server time is 1,000s, but session timestamp is from 2 hours and 1 minute ago
    const handler = createChatHandler({ fetchUpstream, fetchTurnstile, now: () => 1_000_000 });

    const expiredTimestamp = (1_000 - 7260) * 1000;
    const sessionId = `${expiredTimestamp}:some-uuid`;
    const signature = await hashClientIdentity(`${sessionId}:secret`);

    const response = await handler(
      jsonRequest({
        message: 'hello',
        clientSessionId: sessionId,
        clientSessionSignature: signature
      }),
      {
        NVN_LLM_TOKEN: 'token',
        RATE_LIMIT_KV: createKv(),
        TURNSTILE_SECRET_KEY: 'secret'
      }
    );
    const body = await readJson<{ error: string }>(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe('Security verification is required.');
    expect(fetchTurnstile).not.toHaveBeenCalled();
    expect(fetchUpstream).not.toHaveBeenCalled();
  });
});

describe('chat availability and input handling', () => {
  test('reports read-only rate-limit status and does not send an inference request', async () => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream, now: () => 1_000 });
    const request = new Request('https://example.test/api/chat');
    const key = `chat-rate:${await hashClientIdentity('ip:unknown')}`;
    const kv = createKv({ [key]: JSON.stringify({ windowStart: 0, count: RATE_LIMIT_MAX_REQUESTS }) });
    const put = vi.spyOn(kv, 'put');

    const response = await handler(request, { RATE_LIMIT_KV: kv });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ allowed: false, retryAfter: 599 });
    expect(put).not.toHaveBeenCalled();
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('reports temporary unavailability when the rate-limit status read fails', async () => {
    const handler = createChatHandler();
    const request = new Request('https://example.test/api/chat');
    const kv = createKv();
    vi.spyOn(kv, 'get').mockRejectedValueOnce(new Error('KV unavailable'));

    const response = await handler(request, { RATE_LIMIT_KV: kv });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'The clone is temporarily unavailable.' });
  });

  test('returns an available status before rate-limit storage has been configured', async () => {
    const handler = createChatHandler();
    const response = await handler(new Request('https://example.test/api/chat'), {});

    expect(await response.json()).toEqual({ allowed: true, retryAfter: 0 });
  });

  test('rejects unsupported methods and does not send any upstream request', async () => {
    const fetchUpstream = vi.fn();
    const handler = createChatHandler({ fetchUpstream });
    const response = await handler(new Request('https://example.test/api/chat', { method: 'PUT' }), {});

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  test('returns distinct errors for missing inference and storage configuration', async () => {
    const handler = createChatHandler();
    for (const [env, error] of [
      [{}, 'The clone is not configured.'],
      [{ NVN_LLM_TOKEN: 'token' }, 'The clone is temporarily unavailable.'],
    ] as const) {
      const response = await handler(jsonRequest({ message: 'Hello' }), env);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error });
    }
  });

  test('distinguishes malformed JSON from an oversized valid message', async () => {
    const invalidJson = new Request('https://example.test/api/chat', {
      method: 'POST',
      body: '{',
    });
    await expect(parseMessage(invalidJson)).resolves.toEqual({ error: 'Request body must be valid JSON.' });
    await expect(parseMessage(jsonRequest({ message: 'a'.repeat(1_201) }))).resolves.toEqual({
      error: 'Message must be 1200 characters or fewer.',
    });
  });
});

describe('chat availability probe', () => {
  test.each([
    null,
    '{invalid',
    JSON.stringify({ windowStart: 0, count: 10 }),
    JSON.stringify({ windowStart: 599, count: 9 }),
  ])('allows the probe with missing, corrupt, expired, or spare capacity (%j)', async (stored) => {
    const kv = createKv(stored === null ? {} : { 'chat-rate:identity': stored });
    const put = vi.spyOn(kv, 'put');

    await expect(probeRateLimit(kv, 'identity', 600_000)).resolves.toEqual({
      allowed: true,
      retryAfter: 0,
    });
    expect(put).not.toHaveBeenCalled();
  });
});

describe('inference failure details', () => {
  test.each([
    ['invalid JSON', () => Promise.resolve(new Response('not JSON')), 'invalid_response'],
    ['empty response', () => Promise.resolve(Response.json({ choices: [] })), 'invalid_response'],
    ['network failure', () => Promise.reject(new Error('offline')), 'transport'],
  ] as const)('classifies %s without exposing upstream details', async (_label, fetchUpstream, kind) => {
    await expect(buildChatResponse('Hello', 'token', fetchUpstream)).rejects.toMatchObject({ kind });
  });

  test('treats a failed verification request as unverified', async () => {
    const fetchFn = vi.fn().mockRejectedValueOnce(new Error('offline'));

    await expect(verifyTurnstileToken('test-token', 'test-key', '203.0.113.1', fetchFn)).resolves.toBe(false);
  });
});

describe('chat dependency timeouts and malformed records', () => {
  test('aborts an inference request that does not respond before its deadline', async () => {
    vi.useFakeTimers();
    try {
      const fetchUpstream = vi.fn<typeof fetch>().mockImplementation((url, options) =>
        new Promise((resolve, reject) => {
          void url;
          void resolve;
          options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        }),
      );
      const result = buildChatResponse('Example question', 'test-token', fetchUpstream);
      const classification = expect(result).rejects.toMatchObject({ kind: 'timeout' });
      await vi.advanceTimersByTimeAsync(20_000);
      await classification;
      expect(fetchUpstream.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not credit a verification service that returns an HTTP failure', async () => {
    const fetchVerification = vi.fn().mockResolvedValue(Response.json({ success: true }, { status: 503 }));
    await expect(verifyTurnstileToken('test-token', 'test-key', '203.0.113.1', fetchVerification)).resolves.toBe(false);
  });

  test('uses fresh capacity when the stored counter does not have the expected shape', async () => {
    const kv = createKv({ 'chat-rate:account': JSON.stringify({ windowStart: 'invalid', count: 10 }) });
    const result = await checkRateLimit(kv, 'account', 1_000);
    expect(result).toEqual({ allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - 1, retryAfter: 600 });
    expect(kv.values.get('chat-rate:account')).toBe(JSON.stringify({ windowStart: 1, count: 1 }));
  });
});

test('includes the remaining seconds in a non-whole-minute rate-limit response', async () => {
  const identity = await hashClientIdentity('ip:unknown');
  const kv = createKv({
    [`chat-rate:${identity}`]: JSON.stringify({ windowStart: 0, count: RATE_LIMIT_MAX_REQUESTS }),
  });
  const handler = createChatHandler({ now: () => 299_000 });
  const response = await handler(jsonRequest({ message: 'Example question' }), {
    NVN_LLM_TOKEN: 'test-token',
    RATE_LIMIT_KV: kv,
  });

  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('301');
  expect((await readJson<{ error: string }>(response)).error).toContain('Wait 5m 1s for neural cooldown');
});
