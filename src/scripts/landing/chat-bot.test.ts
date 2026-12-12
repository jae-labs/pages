import { describe, expect, test, vi, beforeEach } from 'vitest';

import {
  escapeHtml,
  formatCooldown,
  initChatBot,
  parseMarkdown,
  registerChatBot,
  type ChatBotRuntime,
  type ChatDocumentLike,
} from './chat-bot';

import { capturePostHog } from '../layout/analytics';

vi.mock('../layout/analytics', async (importOriginal) => ({
  ...await importOriginal<typeof import('../layout/analytics')>(),
  capturePostHog: vi.fn(),
}));

// ─── Fakes ────────────────────────────────────────────────────────────────────

class FakeClassList {
  private tokens = new Set<string>();
  add(...ts: string[]) {
    ts.forEach((t) => this.tokens.add(t));
  }
  remove(...ts: string[]) {
    ts.forEach((t) => this.tokens.delete(t));
  }
  toggle(t: string, force?: boolean) {
    if (force !== undefined) {
      if (force) { this.tokens.add(t); } else { this.tokens.delete(t); }
    } else {
      if (this.tokens.has(t)) { this.tokens.delete(t); } else { this.tokens.add(t); }
    }
  }
  contains(t: string) {
    return this.tokens.has(t);
  }
}

class FakeElement extends EventTarget {
  dataset: Record<string, string | undefined> = {};
  classList = new FakeClassList();
  textContent: string | null = null;
  innerHTML = '';
  disabled = false;
  value = '';
  maxLength = 1200;
  placeholder = '';
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  scrollTop = 0;
  scrollHeight = 100;
  isConnected = true;
  className = '';
  appendedChildren: unknown[] = [];
  private queryMap = new Map<string, FakeElement>();

  setAttribute(name: string, value: string) {
    (this as Record<string, unknown>)[name] = value;
  }
  setQueryResult(selector: string, element: FakeElement) {
    this.queryMap.set(selector, element);
  }
  focus() {}
  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  querySelector(selector: string) {
    return this.queryMap.get(selector) ?? null;
  }
  appendChild(child: unknown) {
    this.appendedChildren.push(child);
    return child;
  }
  remove() {
    this.isConnected = false;
  }
  requestSubmit() {
    this.dispatchEvent(new Event('submit'));
  }
}

class FakeDocument extends EventTarget {
  readyState: DocumentReadyState = 'complete';
  body = { classList: new FakeClassList() };
  visibilityState: 'visible' | 'hidden' | 'prerender' = 'visible';
  private elements = new Map<string, FakeElement>();
  private createdElements: FakeElement[] = [];

  setElement(id: string, el: FakeElement) {
    this.elements.set(id, el);
  }

  getElementById(id: string) {
    return this.elements.get(id) ?? null;
  }

  createElement(tag: string): FakeElement {
    void tag;
    const el = new FakeElement();
    this.createdElements.push(el);
    return el;
  }

  getCreatedElements() {
    return this.createdElements;
  }
}

const makeChatElements = () => {
  const toggle = new FakeElement();
  const close = new FakeElement();
  const clear = new FakeElement();
  const panel = new FakeElement();
  panel.classList.add('hidden');
  const form = new FakeElement();
  const input = new FakeElement();
  const log = new FakeElement();
  const submit = new FakeElement();
  const sendIcon = new FakeElement();
  const loadingIcon = new FakeElement();
  submit.setQueryResult('.chat-send-icon', sendIcon);
  submit.setQueryResult('.chat-loading-icon', loadingIcon);
  const characterCount = new FakeElement();
  const turnstile = new FakeElement();
  const mic = new FakeElement();
  const micOnIcon = new FakeElement();
  const micOffIcon = new FakeElement();
  mic.setQueryResult('.chat-mic-on-icon', micOnIcon);
  mic.setQueryResult('.chat-mic-off-icon', micOffIcon);

  const doc = new FakeDocument();
  doc.setElement('chat-toggle', toggle);
  doc.setElement('chat-close', close);
  doc.setElement('chat-clear', clear);
  doc.setElement('chat-panel', panel);
  doc.setElement('chat-form', form);
  doc.setElement('chat-message', input);
  doc.setElement('chat-log', log);
  doc.setElement('chat-submit', submit);
  doc.setElement('chat-character-count', characterCount);
  doc.setElement('chat-turnstile', turnstile);
  doc.setElement('chat-mic', mic);

  return {
    doc,
    toggle,
    close,
    clear,
    panel,
    form,
    input,
    log,
    submit,
    sendIcon,
    loadingIcon,
    characterCount,
    turnstile,
    mic,
    micOnIcon,
    micOffIcon,
  };
};

const makeFakeRuntime = (overrides: Partial<ChatBotRuntime> = {}): ChatBotRuntime => ({
  capture: vi.fn(),
  isConsentAccepted: () => true,
  storage: {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
  getTurnstile: () => undefined,
  turnstileSiteKey: '1x00000000000000000000AA',
  fetch: vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ allowed: true, retryAfter: 0 }), { status: 200 })),
  ),
  getInnerWidth: () => 1024,
  randomUUID: () => 'test-uuid-1234' as ReturnType<typeof crypto.randomUUID>,
  getSpeechRecognition: () => undefined,
  ...overrides,
});

// ─── Pure utility tests ───────────────────────────────────────────────────────

describe('formatCooldown', () => {
  test('formats seconds under a minute', () => {
    expect(formatCooldown(45)).toBe('0m 45s');
  });

  test('formats exact minutes with no seconds', () => {
    expect(formatCooldown(120)).toBe('2m');
  });

  test('formats minutes and seconds', () => {
    expect(formatCooldown(125)).toBe('2m 5s');
  });

  test('handles zero', () => {
    expect(formatCooldown(0)).toBe('0m');
  });
});

describe('escapeHtml', () => {
  test('escapes angle brackets', () => {
    expect(escapeHtml('<b>bold</b>')).toBe('&lt;b&gt;bold&lt;/b&gt;');
  });

  test('escapes ampersands', () => {
    expect(escapeHtml('a & b')).toBe('a &amp; b');
  });

  test('escapes double quotes', () => {
    expect(escapeHtml('"hello"')).toBe('&quot;hello&quot;');
  });

  test('passes through safe text unchanged', () => {
    expect(escapeHtml('hello world')).toBe('hello world');
  });
});

describe('parseMarkdown', () => {
  test('converts bold with **', () => {
    expect(parseMarkdown('**bold text**')).toContain('<strong class="font-bold text-white">bold text</strong>');
  });

  test('converts inline code', () => {
    expect(parseMarkdown('use `foo` here')).toContain(
      '<code class="bg-white/10 px-1 py-0.5 rounded text-xs font-mono text-neon-cyan">foo</code>',
    );
  });

  test('converts links', () => {
    expect(parseMarkdown('[link](https://example.com/path_with_underscores)')).toContain(
      'href="https://example.com/path_with_underscores"',
    );
  });

  test('renders destinations outside HTTP and HTTPS as plain text', () => {
    expect(parseMarkdown('[contact](mailto:hello@example.com)')).toBe('<p>contact</p>');
  });

  test('converts bullet lists', () => {
    const result = parseMarkdown('- item one\n- item two');
    expect(result).toContain('<ul');
    expect(result).toContain('<li>item one</li>');
    expect(result).toContain('<li>item two</li>');
    expect(result).toContain('</ul>');
  });

  test('escapes HTML before applying markdown', () => {
    const result = parseMarkdown('<script>alert(1)</script>');
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
  });
});

// ─── initChatBot tests ────────────────────────────────────────────────────────

describe('initChatBot – element guard', () => {
  test('returns early when essential elements are missing', () => {
    const doc = new FakeDocument();
    const runtime = makeFakeRuntime();
    // No elements registered – should not throw
    expect(() => initChatBot(doc as unknown as ChatDocumentLike, runtime)).not.toThrow();
    expect(runtime.fetch).not.toHaveBeenCalled();
  });
});

describe('initChatBot – bind-once guard', () => {
  test('does not re-bind listeners on repeated calls with the same document', () => {
    const { doc, toggle } = makeChatElements();
    const runtime = makeFakeRuntime();
    const docLike = doc as unknown as ChatDocumentLike;

    initChatBot(docLike, runtime);
    expect(toggle.dataset.bound).toBe('true');

    // A second call should be a no-op – probeRateLimit fetch called once only
    vi.clearAllMocks();
    initChatBot(docLike, runtime);
    expect(runtime.fetch).not.toHaveBeenCalled();
  });
});

describe('initChatBot – analytics consent gating', () => {
  test('does not call capture when consent is not accepted', () => {
    const { doc, toggle } = makeChatElements();
    const capture = vi.fn();
    const runtime = makeFakeRuntime({
      capture,
      isConsentAccepted: () => false,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    // Simulate opening the panel
    toggle.dispatchEvent(new Event('click'));

    expect(capture).not.toHaveBeenCalled();
  });

  test('calls capture when consent is accepted', () => {
    const { doc, toggle } = makeChatElements();
    const capture = vi.fn();
    const runtime = makeFakeRuntime({
      capture,
      isConsentAccepted: () => true,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);
    toggle.dispatchEvent(new Event('click'));

    expect(capture).toHaveBeenCalledWith('chatbot_opened', undefined);
  });
});

describe('initChatBot – panel interactions', () => {
  test('toggles the panel and mobile body scroll lock', () => {
    const { doc, toggle, close, panel } = makeChatElements();
    const runtime = makeFakeRuntime({
      getInnerWidth: () => 375,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));
    expect(panel.classList.contains('hidden')).toBe(false);
    expect(doc.body.classList.contains('overflow-hidden')).toBe(true);
    expect((toggle as unknown as Record<string, string>)['aria-expanded']).toBe('true');

    close.dispatchEvent(new Event('click'));
    expect(panel.classList.contains('hidden')).toBe(true);
    expect(doc.body.classList.contains('overflow-hidden')).toBe(false);
    expect((toggle as unknown as Record<string, string>)['aria-expanded']).toBe('false');
  });
});

describe('initChatBot – rate-limit cooldown storage', () => {
  test('persists cooldown expiration to storage when probe returns rate-limited', async () => {
    const { doc } = makeChatElements();
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const runtime = makeFakeRuntime({
      storage,
      fetch: vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ allowed: false, retryAfter: 60 }), { status: 200 }),
        ),
      ),
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    // Await microtask queue to let the async probeRateLimit settle
    await new Promise((r) => setTimeout(r, 0));

    expect(storage.setItem).toHaveBeenCalledWith(
      'chat_cooldown_until',
      expect.stringMatching(/^\d+$/),
    );
  });

  test('clears cooldown from storage when probe returns allowed', async () => {
    const { doc } = makeChatElements();
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const runtime = makeFakeRuntime({
      storage,
      fetch: vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ allowed: true, retryAfter: 0 }), { status: 200 }),
        ),
      ),
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    await new Promise((r) => setTimeout(r, 0));

    expect(storage.removeItem).toHaveBeenCalledWith('chat_cooldown_until');
  });

  test('restores existing cooldown from storage on init', () => {
    const { doc } = makeChatElements();
    const futureMs = Date.now() + 120_000;
    const storage = {
      getItem: vi.fn(() => String(futureMs)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const runtime = makeFakeRuntime({ storage });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    // setItem is called inside startCooldown to re-persist (overwrite)
    expect(storage.setItem).toHaveBeenCalledWith('chat_cooldown_until', expect.stringMatching(/^\d+$/));
  });
});

describe('initChatBot – Turnstile fallback', () => {
  test('enables submit after the rate-limit probe when Turnstile is unavailable', async () => {
    const { doc, toggle, submit } = makeChatElements();
    const runtime = makeFakeRuntime({ getTurnstile: () => undefined });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));

    await vi.waitFor(() => expect(submit.disabled).toBe(false));
  });

  test('disables submit and renders widget when Turnstile is available', () => {
    const { doc, toggle, submit } = makeChatElements();
    const widgetContainer = new FakeElement();
    doc.setElement('chat-turnstile', widgetContainer);

    const turnstile = {
      render: vi.fn(() => 'widget-id'),
      reset: vi.fn(),
      getResponse: vi.fn(() => 'token'),
    };

    const runtime = makeFakeRuntime({ getTurnstile: () => turnstile });
    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));

    expect(turnstile.render).toHaveBeenCalledWith(
      widgetContainer,
      expect.objectContaining({ sitekey: '1x00000000000000000000AA', theme: 'dark' }),
    );
    expect(submit.disabled).toBe(true);
  });
});

describe('initChatBot – submission flow', () => {
  test('submits to /api/chat, appends messages, hides Turnstile after verification, and toggles loading icons', async () => {
    const { doc, toggle, form, input, log, submit, sendIcon, loadingIcon, turnstile } = makeChatElements();

    let onVerified: ((token: string) => void) | undefined;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ allowed: true, retryAfter: 0 }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reply: 'Clone reply', clientSessionSignature: 'sig-123' }), {
          status: 200,
        }),
      );

    const turnstileApi = {
      render: vi.fn((_container: Element, options: { callback?: (token: string) => void }) => {
        onVerified = options.callback;
        return 'widget-id';
      }),
      reset: vi.fn(),
      getResponse: vi.fn(() => 'turnstile-token'),
    };

    const runtime = makeFakeRuntime({
      fetch: fetchMock,
      getTurnstile: () => turnstileApi,
      randomUUID: () => 'session-uuid' as ReturnType<typeof crypto.randomUUID>,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));
    onVerified?.('verified-token');
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    input.value = 'Hello clone';
    form.dispatchEvent(new Event('submit'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/chat', expect.objectContaining({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    }));
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      body: expect.stringContaining('"message":"Hello clone"'),
    });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      body: expect.stringContaining('"cf-turnstile-response":"turnstile-token"'),
    });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      body: expect.stringContaining('"clientSessionId":"'),
    });
    expect(log.appendedChildren).toHaveLength(2);
    expect((log.appendedChildren[0] as FakeElement).textContent).toBe('Hello clone');
    expect((log.appendedChildren[1] as FakeElement).innerHTML).toContain('Clone reply');
    expect(turnstile.classList.contains('hidden')).toBe(true);
    expect(turnstileApi.reset).not.toHaveBeenCalled();
    expect(sendIcon.classList.contains('hidden')).toBe(false);
    expect(loadingIcon.classList.contains('hidden')).toBe(true);
    expect(submit.disabled).toBe(false);
  });

  test('starts cooldown when /api/chat returns 429', async () => {
    const { doc, toggle, form, input, log } = makeChatElements();
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ allowed: true, retryAfter: 0 }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Slow down' }), {
          status: 429,
          headers: { 'retry-after': '120' },
        }),
      );

    const runtime = makeFakeRuntime({
      fetch: fetchMock,
      storage,
      getTurnstile: () => undefined,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(input.disabled).toBe(false));
    input.value = 'Too fast';
    form.dispatchEvent(new Event('submit'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(storage.setItem).toHaveBeenCalledWith(
      'chat_cooldown_until',
      expect.stringMatching(/^\d+$/),
    );
    const cooldownMessage = log.appendedChildren.at(-1) as FakeElement;
    expect(cooldownMessage.textContent).toContain('Neural cooldown in progress.');
  });
});

describe('initChatBot – clear action', () => {
  test('restores the greeting and resets the input', () => {
    const { doc, toggle, clear, input, log } = makeChatElements();
    const runtime = makeFakeRuntime();

    log.innerHTML = '<p>How can I help you today?</p><button>What can this demo do?</button>';
    initChatBot(doc as unknown as ChatDocumentLike, runtime);
    toggle.dispatchEvent(new Event('click'));
    input.value = 'Draft message';
    log.innerHTML = '<p>Previous reply</p>';
    clear.dispatchEvent(new Event('click'));

    expect(input.value).toBe('');
    expect(log.innerHTML).toContain('How can I help you today?');
    expect(log.innerHTML).toContain('What can this demo do?');
  });

  test('discards a pending reply and restores the composer when starting a new chat', async () => {
    const { doc, toggle, form, clear, input, log, submit, turnstile } = makeChatElements();
    const reply = Promise.withResolvers<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }))
      .mockReturnValueOnce(reply.promise);
    const runtime = makeFakeRuntime({ fetch });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(input.disabled).toBe(false));
    expect(submit.disabled).toBe(false);
    input.value = 'Old question';
    form.dispatchEvent(new Event('submit'));
    const signal = fetch.mock.calls[1]?.[1]?.signal;
    expect(input.disabled).toBe(true);

    clear.dispatchEvent(new Event('click'));
    expect(signal?.aborted).toBe(true);
    expect(input.disabled).toBe(false);
    reply.resolve(Response.json({ reply: 'Old reply', clientSessionSignature: 'old-signature' }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(log.appendedChildren).toHaveLength(1);
    expect(turnstile.classList.contains('hidden')).toBe(false);
  });
});

describe('initChatBot – character count', () => {
  test('updates character count on input', () => {
    const { doc, input, characterCount } = makeChatElements();
    const runtime = makeFakeRuntime();

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    expect(characterCount.textContent).toBe('0 / 1200');

    input.value = 'hello';
    input.dispatchEvent(new Event('input'));

    expect(characterCount.textContent).toBe('5 / 1200');
  });
});

describe('initChatBot – speech recognition', () => {
  test('reveals the mic button and inserts dictated text into the input', () => {
    const {
      doc,
      input,
      mic,
      micOnIcon,
      micOffIcon,
      characterCount,
    } = makeChatElements();

    class FakeSpeechRecognition extends EventTarget {
      continuous = false;
      interimResults = false;
      lang = '';
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
      start() {
        this.onstart?.();
      }
      stop() {
        // Browser delivers the end notification separately from stop().
      }
    }

    class CapturingSpeechRecognition extends FakeSpeechRecognition {
      static latestInstance: CapturingSpeechRecognition | null = null;

      constructor() {
        super();
        CapturingSpeechRecognition.latestInstance = this;
      }
    }

    const runtime = makeFakeRuntime({
      getSpeechRecognition: () => CapturingSpeechRecognition,
    });

    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    expect(mic.classList.contains('hidden')).toBe(false);
    mic.dispatchEvent(new Event('click'));
    expect(input.placeholder).toBe('Listening... Speak now');
    expect(micOnIcon.classList.contains('hidden')).toBe(true);
    expect(micOffIcon.classList.contains('hidden')).toBe(false);

    CapturingSpeechRecognition.latestInstance?.onresult?.({
      results: [[{ transcript: 'hello from voice' }]],
    });

    expect(input.value).toBe('hello from voice');
    expect(characterCount.textContent).toBe('16 / 1200');

    mic.dispatchEvent(new Event('click'));
    expect(input.placeholder).toMatch(/^Ask a question\b/);
    expect(micOnIcon.classList.contains('hidden')).toBe(false);
    expect(micOffIcon.classList.contains('hidden')).toBe(true);

    mic.dispatchEvent(new Event('click'));
    expect(input.placeholder).toBe('Listening... Speak now');
    CapturingSpeechRecognition.latestInstance?.onerror?.({ error: 'audio-capture' });
    expect(input.placeholder).toMatch(/^Ask a question\b/);

    mic.dispatchEvent(new Event('click'));
    CapturingSpeechRecognition.latestInstance?.onend?.();
    CapturingSpeechRecognition.latestInstance?.onresult?.({ results: [[{ transcript: '' }]] });
    expect(input.value).toBe('hello from voice');

    input.selectionStart = null;
    input.selectionEnd = null;
    CapturingSpeechRecognition.latestInstance?.onresult?.({ results: [[{ transcript: 'again' }]] });
    expect(input.value).toBe('hello from voice again');
    CapturingSpeechRecognition.latestInstance?.onerror?.({ error: 'no-speech' });
    CapturingSpeechRecognition.latestInstance?.onerror?.({ error: 'aborted' });
    expect(input.placeholder).toMatch(/^Ask a question\b/);
  });
});

// ─── registerChatBot tests ────────────────────────────────────────────────────

describe('registerChatBot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('initializes immediately when readyState is not loading', () => {
    const { doc, toggle } = makeChatElements();
    const runtime = makeFakeRuntime();
    doc.readyState = 'complete';

    registerChatBot(doc as unknown as ChatDocumentLike & { __chatBotRegistered?: boolean }, runtime);

    expect(toggle.dataset.bound).toBe('true');
  });

  test('defers init until DOMContentLoaded when readyState is loading', () => {
    const { doc, toggle } = makeChatElements();
    const runtime = makeFakeRuntime();
    doc.readyState = 'loading';

    registerChatBot(doc as unknown as ChatDocumentLike & { __chatBotRegistered?: boolean }, runtime);

    expect(toggle.dataset.bound).toBeUndefined();

    doc.dispatchEvent(new Event('DOMContentLoaded'));

    expect(toggle.dataset.bound).toBe('true');
  });

  test('re-initializes on astro:page-load with fresh elements', () => {
    const { doc, toggle } = makeChatElements();
    const runtime = makeFakeRuntime();
    doc.readyState = 'complete';

    registerChatBot(doc as unknown as ChatDocumentLike & { __chatBotRegistered?: boolean }, runtime);

    expect(toggle.dataset.bound).toBe('true');

    // Simulate page transition: swap in fresh elements
    const freshToggle = new FakeElement();
    doc.setElement('chat-toggle', freshToggle);
    const freshClose = new FakeElement();
    doc.setElement('chat-close', freshClose);
    const freshClear = new FakeElement();
    doc.setElement('chat-clear', freshClear);
    const freshPanel = new FakeElement();
    freshPanel.classList.add('hidden');
    doc.setElement('chat-panel', freshPanel);
    const freshForm = new FakeElement();
    doc.setElement('chat-form', freshForm);
    const freshInput = new FakeElement();
    doc.setElement('chat-message', freshInput);
    const freshLog = new FakeElement();
    doc.setElement('chat-log', freshLog);
    const freshSubmit = new FakeElement();
    doc.setElement('chat-submit', freshSubmit);
    const freshCharCount = new FakeElement();
    doc.setElement('chat-character-count', freshCharCount);

    doc.dispatchEvent(new Event('astro:page-load'));

    expect(freshToggle.dataset.bound).toBe('true');
  });

  test('registers only once even when called multiple times', () => {
    const { doc, toggle } = makeChatElements();
    const runtime = makeFakeRuntime();
    doc.readyState = 'complete';

    const docWithFlag = doc as unknown as ChatDocumentLike & { __chatBotRegistered?: boolean };
    registerChatBot(docWithFlag, runtime);
    registerChatBot(docWithFlag, runtime);

    vi.clearAllMocks();

    // A second astro:page-load should only fire one initChatBot (from a single registration)
    // Reuse the same toggle – it will have bound=true and be skipped on re-init
    expect(toggle.dataset.bound).toBe('true');
  });
});

describe('chat panel visual viewport', () => {
  test('fits the open mobile panel and clears its sizing at desktop width or on close', () => {
    const { doc, log, panel, toggle, close } = makeChatElements();
    const style = { height: '', top: '' };
    Object.assign(panel, { style });
    const viewport = Object.assign(new EventTarget(), { height: 480, offsetTop: 16 });
    const browser = { innerWidth: 375, visualViewport: viewport, __cleanupChatbotVisualViewport: vi.fn() };
    vi.stubGlobal('window', browser);
    try {
      const runtime = makeFakeRuntime({ getInnerWidth: () => browser.innerWidth });
      const cleanupPrevious = browser.__cleanupChatbotVisualViewport;
      initChatBot(doc as unknown as ChatDocumentLike, runtime);
      expect(cleanupPrevious).toHaveBeenCalledOnce();

      toggle.dispatchEvent(new Event('click'));
      expect(style).toEqual({ height: '480px', top: '16px' });
      expect(log.scrollTop).toBe(log.scrollHeight);

      viewport.height = 380;
      viewport.dispatchEvent(new Event('resize'));
      expect(style.height).toBe('380px');

      browser.innerWidth = 1024;
      viewport.dispatchEvent(new Event('scroll'));
      expect(style).toEqual({ height: '', top: '' });

      browser.innerWidth = 375;
      viewport.dispatchEvent(new Event('resize'));
      close.dispatchEvent(new Event('click'));
      expect(style).toEqual({ height: '', top: '' });

      viewport.height = 310;
      viewport.offsetTop = 42;
      viewport.dispatchEvent(new Event('resize'));
      viewport.dispatchEvent(new Event('scroll'));
      expect(panel.classList.contains('hidden')).toBe(true);
      expect(toggle).toHaveProperty('aria-expanded', 'false');
      expect(doc.body.classList.contains('overflow-hidden')).toBe(false);
      expect(style).toEqual({ height: '', top: '' });
      browser.__cleanupChatbotVisualViewport();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

test('registers on import and probes availability through the default browser runtime', async () => {
  const { doc, toggle, panel } = makeChatElements();
  const storage = {
    getItem: vi.fn(() => 'accepted'),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };
  const fetchChat = vi.fn().mockResolvedValue(Response.json({ allowed: true, retryAfter: 0 }));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { innerWidth: 1024 });
  vi.stubGlobal('fetch', fetchChat);
  try {
    vi.resetModules();
    await import('./chat-bot');

    expect(toggle.dataset.bound).toBe('true');
    expect(fetchChat).toHaveBeenCalledExactlyOnceWith('/api/chat');
    toggle.dispatchEvent(new Event('click'));
    expect(panel.classList.contains('hidden')).toBe(false);
    expect(capturePostHog).toHaveBeenCalledWith('chatbot_opened', undefined);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('terminates a markdown list before a blank spacer and the next paragraph', () => {
  const html = parseMarkdown('- first\n\nNext paragraph');
  expect(html).toMatch(/<li>first<\/li>\n<\/ul>\n<div class="h-2"><\/div>\n<p>Next paragraph<\/p>/);
});

test('starts with no stored cooldown when browser storage is unavailable', async () => {
  const { doc, toggle, submit } = makeChatElements();
  const fetchChat = vi.fn().mockResolvedValue(Response.json({ allowed: true, retryAfter: 0 }));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', undefined);
  vi.stubGlobal('window', { innerWidth: 1024 });
  vi.stubGlobal('fetch', fetchChat);
  try {
    vi.resetModules();
    await import('./chat-bot');
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    expect(fetchChat).toHaveBeenCalledExactlyOnceWith('/api/chat');
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('chat cooldown lifecycle', () => {
  const now = 50_000;
  const setup = (storedUntil = now + 2_000) => {
    const elements = makeChatElements();
    const storage = {
      getItem: vi.fn(() => String(storedUntil)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }));
    const runtime = makeFakeRuntime({ fetch, storage });
    initChatBot(elements.doc as unknown as ChatDocumentLike, runtime);
    elements.toggle.dispatchEvent(new Event('click'));
    return { ...elements, storage, fetch };
  };

  test('restores a current cooldown, keeps it after clearing chat, and re-enables send on expiry', async () => {
    vi.useFakeTimers({ now });
    try {
      const { clear, log, storage, submit, fetch } = setup();
      expect(fetch).not.toHaveBeenCalled();
      expect(submit.disabled).toBe(true);
      clear.dispatchEvent(new Event('click'));
      const message = log.appendedChildren.at(-1) as FakeElement;

      await vi.advanceTimersByTimeAsync(2_000);
      expect(message.textContent).toContain('Cooldown complete');
      expect(storage.removeItem).toHaveBeenCalledWith('chat_cooldown_until');
      expect(submit.disabled).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('rechecks on returning to a suspended tab after cooldown and removes the stale message', async () => {
    vi.useFakeTimers({ now });
    try {
      const { doc, log, fetch } = setup();
      const message = log.appendedChildren.at(-1) as FakeElement;
      vi.setSystemTime(now + 3_000);
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(fetch).not.toHaveBeenCalled();

      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
      expect(message.isConnected).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('clears an elapsed timer on reset when browser timers had not yet caught up', () => {
    vi.useFakeTimers({ now });
    try {
      const { clear, storage, submit } = setup();
      vi.setSystemTime(now + 3_000);
      clear.dispatchEvent(new Event('click'));
      expect(storage.removeItem).toHaveBeenCalledWith('chat_cooldown_until');
      expect(submit.disabled).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('discards a stale persisted cooldown on startup', async () => {
    vi.useFakeTimers({ now });
    try {
      const { storage, fetch } = setup(now - 1_000);
      expect(storage.removeItem).toHaveBeenCalledWith('chat_cooldown_until');
      expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('chat submission and verification recovery', () => {
  const available = () => Response.json({ allowed: true, retryAfter: 0 });

  test('runs verification again after an expired response and reuses a signed session when reopening', async () => {
    const { doc, toggle, close, form, input, log, submit, turnstile } = makeChatElements();
    const fetch = vi.fn()
      .mockResolvedValueOnce(available())
      .mockResolvedValueOnce(Response.json({ reply: 'First reply', clientSessionSignature: 'test-signature' }))
      .mockResolvedValueOnce(Response.json({ error: 'Security verification expired.' }, { status: 400 }));
    const api = {
      render: vi.fn<NonNullable<ReturnType<ChatBotRuntime['getTurnstile']>>['render']>(() => 'widget'),
      getResponse: vi.fn(() => 'test-response'),
      reset: vi.fn(),
    };
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, getTurnstile: () => api }));

    toggle.dispatchEvent(new Event('click'));
    const options = api.render.mock.calls[0]?.[1];
    const verified = options?.callback;
    if (!verified) throw new Error('Verification widget was not mounted');
    verified('test-response');
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    for (const callback of [options['expired-callback'], options['error-callback'], options['timeout-callback']]) {
      callback?.();
      expect(submit.disabled).toBe(true);
      verified('test-response');
      expect(submit.disabled).toBe(false);
    }

    input.value = 'First question';
    form.requestSubmit();
    await vi.waitFor(() => expect(log.appendedChildren).toHaveLength(2));
    close.dispatchEvent(new Event('click'));
    toggle.dispatchEvent(new Event('click'));
    expect(turnstile.classList.contains('hidden')).toBe(true);
    expect(api.render).toHaveBeenCalledOnce();

    input.value = 'Second question';
    form.requestSubmit();
    await vi.waitFor(() => expect(api.reset).toHaveBeenCalledWith('widget'));
    expect((log.appendedChildren.at(-1) as FakeElement).innerHTML).toContain('Security verification expired');
    expect(turnstile.classList.contains('hidden')).toBe(false);
    expect(submit.disabled).toBe(true);
  });

  test('shows a friendly failure on network error and returns the input to an editable state', async () => {
    const { doc, toggle, input, log, submit } = makeChatElements();
    const fetch = vi.fn().mockResolvedValueOnce(available()).mockRejectedValueOnce(new Error('offline'));
    const capture = vi.fn();
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, capture }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    const shiftEnter = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', shiftKey: true });
    const enter = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', shiftKey: false });
    input.value = 'Hello';
    input.dispatchEvent(shiftEnter);
    expect(fetch).toHaveBeenCalledOnce();
    expect(shiftEnter.defaultPrevented).toBe(false);
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);

    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    expect((log.appendedChildren.at(-1) as FakeElement).innerHTML).toContain('temporarily unavailable');
    expect(capture).toHaveBeenCalledWith('chatbot_error_encountered', { error: 'request_failed' });
  });

  test.each([
    { order: 'composing event', isComposing: true, keyCode: 13 },
    { order: 'legacy composition end before Enter', isComposing: false, keyCode: 229 },
  ])('does not send a chat draft on $order', async ({ isComposing, keyCode }) => {
    const { doc, toggle, input, submit, log } = makeChatElements();
    const fetch = vi.fn<ChatBotRuntime['fetch']>()
      .mockResolvedValueOnce(available())
      .mockResolvedValueOnce(Response.json({ reply: 'Example answer' }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    input.value = '編集中';
    const candidateEnter = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Enter', shiftKey: false, isComposing, keyCode,
    });
    input.dispatchEvent(candidateEnter);

    expect(candidateEnter.defaultPrevented).toBe(false);
    expect(input.value).toBe('編集中');
    expect(fetch).toHaveBeenCalledOnce();

    input.value = '確定した質問';
    const submitEnter = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13,
    });
    input.dispatchEvent(submitEnter);

    expect(submitEnter.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(log.appendedChildren).toHaveLength(2));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
      message: '確定した質問',
    });
  });

  test('submits the clicked suggestion once and removes the suggestion tray', async () => {
    const { doc, toggle, log, submit } = makeChatElements();
    const tray = new FakeElement();
    log.setQueryResult('.chat-greeting-group div', tray);
    const fetch = vi.fn()
      .mockResolvedValueOnce(available())
      .mockResolvedValueOnce(Response.json({ reply: 'Suggested answer' }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    const suggestion = new FakeElement();
    suggestion.classList.add('chat-suggest-btn');
    suggestion.textContent = '  A suggested question  ';
    const click = new Event('click');
    Object.defineProperty(click, 'target', { value: suggestion });
    log.dispatchEvent(click);

    await vi.waitFor(() => expect(log.appendedChildren).toHaveLength(2));
    expect(tray.isConnected).toBe(false);
    expect((log.appendedChildren[0] as FakeElement).textContent).toBe('A suggested question');
    expect((log.appendedChildren[1] as FakeElement).innerHTML).toContain('Suggested answer');
  });
});

describe('optional verification widget lifecycle', () => {
  test('opens the chat even when the optional widget container is missing', async () => {
    const { doc, toggle, panel, submit } = makeChatElements();
    const getElement = doc.getElementById.bind(doc);
    vi.spyOn(doc, 'getElementById').mockImplementation((id) =>
      id === 'chat-turnstile' ? null : getElement(id),
    );
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime());

    toggle.dispatchEvent(new Event('click'));
    expect(panel.classList.contains('hidden')).toBe(false);
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
  });

  test('keeps the composer available if the widget fails to mount', async () => {
    const { doc, toggle, submit } = makeChatElements();
    const render = vi.fn(() => { throw new Error('SDK unavailable'); });
    const runtime = makeFakeRuntime({
      getTurnstile: () => ({ render, reset: vi.fn(), getResponse: vi.fn() }),
    });
    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    expect(render).toHaveBeenCalledOnce();
  });

  test('restores the composer when clearing a chat with a removed widget', async () => {
    const { doc, toggle, clear, input, submit } = makeChatElements();
    const render = vi.fn(() => 'widget');
    const reset = vi.fn(() => { throw new Error('Widget unavailable'); });
    const runtime = makeFakeRuntime({
      getTurnstile: () => ({ render, reset, getResponse: vi.fn() }),
    });
    initChatBot(doc as unknown as ChatDocumentLike, runtime);

    toggle.dispatchEvent(new Event('click'));
    expect(submit.disabled).toBe(true);
    input.value = 'Draft';
    clear.dispatchEvent(new Event('click'));

    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    expect(reset).toHaveBeenCalledExactlyOnceWith('widget');
    expect(input.value).toBe('');
  });
});

describe('chat formatting and input alternatives', () => {
  test('supports underscored bold, emphasis, and safe labels for relative destinations', () => {
    const html = parseMarkdown('__strong__ and _emphasized_ [documentation](/help)');
    expect(html).toContain('<strong class="font-bold text-white">strong</strong>');
    expect(html).toContain('<em class="italic">emphasized</em>');
    expect(html).toContain(' documentation');
    expect(html).not.toContain('href=');
  });

  test('does not send blank input or submit before verification is complete', async () => {
    const { doc, toggle, input, form, submit } = makeChatElements();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }));
    const api = {
      render: vi.fn(() => 'widget'),
      getResponse: vi.fn(),
      reset: vi.fn(),
    };
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, getTurnstile: () => api }));

    toggle.dispatchEvent(new Event('click'));
    expect(submit.disabled).toBe(true);
    input.value = '   ';
    form.requestSubmit();
    input.value = 'Draft';
    const enter = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', shiftKey: false });
    input.dispatchEvent(enter);
    form.requestSubmit();

    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
    expect(input.value).toBe('Draft');
  });

  test('leaves suggestion labels and empty suggestions inert', async () => {
    const { doc, toggle, log, submit } = makeChatElements();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    const label = new FakeElement();
    const empty = new FakeElement();
    empty.classList.add('chat-suggest-btn');
    empty.textContent = '   ';
    for (const target of [label, empty]) {
      const click = new Event('click');
      Object.defineProperty(click, 'target', { value: target });
      log.dispatchEvent(click);
    }

    expect(fetch).toHaveBeenCalledOnce();
    expect(log.appendedChildren).toHaveLength(0);
  });

  test('supports a chat layout without a microphone and tolerates a failed availability response', async () => {
    const { doc, toggle, submit } = makeChatElements();
    const getElement = doc.getElementById.bind(doc);
    vi.spyOn(doc, 'getElementById').mockImplementation((id) =>
      id === 'chat-mic' ? null : getElement(id),
    );
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));

    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
  });

  test('clearing an active chat ignores the aborted fetch and no duplicate message is sent', async () => {
    const { doc, toggle, clear, form, input, log, submit } = makeChatElements();
    const initial = '<p>Welcome to the demo.</p>';
    log.innerHTML = initial;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }))
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        void _url;
      }));
    const capture = vi.fn();
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, capture }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    input.value = 'First question';
    form.requestSubmit();
    input.value = 'Duplicate question';
    form.requestSubmit();
    expect(fetch).toHaveBeenCalledTimes(2);
    clear.dispatchEvent(new Event('click'));
    await Promise.resolve();

    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(log.innerHTML).toBe(initial);
    expect(capture).not.toHaveBeenCalledWith('chatbot_error_encountered', expect.anything());
  });
});

describe('cooldown and response edge cases', () => {
  test.each([
    { scenario: 'reuses a mounted banner', connected: true },
    { scenario: 'replaces a detached banner', connected: false },
  ])('$scenario when the server reports a new cooldown', async ({ connected }) => {
    const { doc, log, submit, toggle } = makeChatElements();
    const now = 55_000;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ allowed: false, retryAfter: 2 }));
    const storage = {
      getItem: vi.fn(() => String(now + 2_000)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.useFakeTimers({ now });
    try {
      initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, storage }));
      toggle.dispatchEvent(new Event('click'));
      const visibleBanners = () => (log.appendedChildren as FakeElement[])
        .filter((child) => child.isConnected && /cooldown/i.test(child.textContent ?? ''));
      const initialBanners = visibleBanners();
      expect(initialBanners).toHaveLength(1);
      const originalBanner = initialBanners[0] as FakeElement;
      expect(originalBanner.textContent).toContain('cooldown in progress');

      await vi.advanceTimersByTimeAsync(2_000);
      expect(originalBanner.textContent).toContain('Cooldown complete');
      expect(submit.disabled).toBe(false);
      if (!connected) originalBanner.remove();
      doc.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);

      expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
      expect(submit.disabled).toBe(true);
      const banners = visibleBanners();
      expect(banners).toHaveLength(1);
      expect(banners[0]?.textContent).toContain('cooldown in progress');
      expect(banners.includes(originalBanner)).toBe(connected);
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not reinstate a persisted cooldown with less than half a second remaining', async () => {
    const { doc, log, submit, toggle } = makeChatElements();
    const now = 10_000;
    const storage = {
      getItem: vi.fn(() => String(now + 200)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }));
    vi.useFakeTimers({ now });
    try {
      initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, storage }));
      toggle.dispatchEvent(new Event('click'));
      await vi.advanceTimersByTimeAsync(0);

      expect(storage.setItem).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/chat');
      expect(submit.disabled).toBe(false);
      expect(log.appendedChildren).not.toContainEqual(expect.objectContaining({
        isConnected: true,
        textContent: expect.stringMatching(/cooldown/i),
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  test('uses the default retry delay when an HTTP 429 omits Retry-After', async () => {
    const { doc, form, input, submit, toggle } = makeChatElements();
    const now = 10_000;
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }));
    vi.useFakeTimers({ now });
    try {
      initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch, storage }));
      toggle.dispatchEvent(new Event('click'));
      await vi.advanceTimersByTimeAsync(0);
      expect(submit.disabled).toBe(false);
      input.value = 'Question';
      form.requestSubmit();
      await vi.advanceTimersByTimeAsync(0);

      expect(storage.setItem).toHaveBeenCalledExactlyOnceWith('chat_cooldown_until', String(now + 600_000));
      expect(submit.disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('shows an ordinary request error and accepts a corrected question', async () => {
    const { doc, form, input, log, submit, toggle } = makeChatElements();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }))
      .mockResolvedValueOnce(Response.json({ error: 'Please ask one question at a time.' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ reply: 'Here is the requested answer.' }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    input.value = 'What is the schedule and location?';
    form.requestSubmit();
    await vi.waitFor(() => {
      expect((log.appendedChildren.at(-1) as FakeElement).innerHTML).toContain('Please ask one question at a time.');
      expect(submit.disabled).toBe(false);
    });

    input.value = 'What is the schedule?';
    form.requestSubmit();
    await vi.waitFor(() => {
      expect((log.appendedChildren.at(-1) as FakeElement).innerHTML).toContain('Here is the requested answer.');
      expect(submit.disabled).toBe(false);
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/chat', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"message":"What is the schedule?"'),
    }));
  });

  test('uses a friendly fallback when a failed response has no message', async () => {
    const { doc, form, input, log, submit, toggle } = makeChatElements();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ allowed: true, retryAfter: 0 }))
      .mockResolvedValueOnce(Response.json({}, { status: 502 }));
    initChatBot(doc as unknown as ChatDocumentLike, makeFakeRuntime({ fetch }));
    toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(submit.disabled).toBe(false));

    input.value = 'Question';
    form.requestSubmit();
    await vi.waitFor(() => expect(log.appendedChildren).toHaveLength(2));
    expect((log.appendedChildren.at(-1) as FakeElement).innerHTML).toContain('temporarily unavailable');
  });
});
