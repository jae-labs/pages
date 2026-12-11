import { readFileSync } from 'node:fs';
import posthog from 'posthog-js';
import { describe, expect, test, vi } from 'vitest';

import { ACCEPTED, COOKIE_CONSENT_KEY, loadAnalytics, loadPostHog, isConsentAccepted, capturePostHog, capturePostHogIfConsented } from './analytics';

vi.mock('posthog-js', () => ({
  default: {
    init: vi.fn(),
    capture: vi.fn(),
  },
}));

class FakeHead {
  appendedNodes: Array<{ src?: string; rel?: string; href?: string }> = [];

  appendChild(node: { src?: string; rel?: string; href?: string }) {
    this.appendedNodes.push(node);
  }
}

class FakeDocument {
  head = new FakeHead();
  title = 'Test Title';

  createElement() {
    return {
      async: false,
      src: '',
      rel: '',
      href: '',
      onload: undefined as (() => void) | undefined,
    };
  }
}

describe('layout analytics module', () => {
  test('loads Google Analytics once and queues gtag commands with the canonical arguments shape', () => {
    const doc = new FakeDocument();
    const analyticsWindow: {
      __gaInitialized?: boolean;
      dataLayer?: Array<IArguments | unknown[]>;
      gtag?: (...args: unknown[]) => void;
      location?: {
        href?: string;
        pathname?: string;
      };
    } = {
      location: {
      href: 'https://example.test/analytics',
      pathname: '/analytics',
      },
    };

    loadAnalytics(doc as unknown as Document, analyticsWindow as never, 'G-TEST123');
    loadAnalytics(doc as unknown as Document, analyticsWindow as never, 'G-TEST123');

    expect(doc.head.appendedNodes).toHaveLength(1);
    expect(doc.head.appendedNodes[0]?.src).toBe('https://www.googletagmanager.com/gtag/js?id=G-TEST123');
    expect(analyticsWindow.__gaInitialized).toBe(true);

    expect(analyticsWindow.dataLayer).toHaveLength(3);
    expect(Object.prototype.toString.call(analyticsWindow.dataLayer?.[0])).toBe('[object Arguments]');
    expect(Array.from(analyticsWindow.dataLayer?.[1] ?? [])).toEqual([
      'config',
      'G-TEST123',
      { anonymize_ip: true, send_page_view: false },
    ]);
    expect(Array.from(analyticsWindow.dataLayer?.[2] ?? [])).toEqual([
      'event',
      'page_view',
      {
        page_location: 'https://example.test/analytics',
        page_path: '/analytics',
        page_title: 'Test Title',
      },
    ]);
  });

  test('loads PostHog once only when a key is available', async () => {
    const analyticsWindow: {
      __posthog_initialized?: boolean;
    } = {};
    const client = {
      init: vi.fn(),
    };

    loadPostHog(analyticsWindow as never, 'ph_test_key', 'https://analytics.example.test', client);
    loadPostHog(analyticsWindow as never, 'ph_test_key', 'https://analytics.example.test', client);
    loadPostHog({} as never, '', 'https://analytics.example.test', client);

    const chatComponent = readFileSync(new URL('../../components/landing/ChatBot.astro', import.meta.url), 'utf8');
    const chatId = chatComponent.match(/<section id="([^"]+)" class="ph-no-capture\b/)?.[1];
    if (!chatId) throw new Error('Chat session replay exclusion marker is missing.');

    expect(client.init).toHaveBeenCalledTimes(1);
    expect(client.init).toHaveBeenCalledWith('ph_test_key', {
      api_host: 'https://analytics.example.test',
      capture_pageview: 'history_change',
      persistence: 'localStorage',
      autocapture: true,
      session_recording: {
        maskAllInputs: true,
        blockSelector: `#${chatId}`,
      },
    });
  });

  test('recognizes accepted consent from storage', () => {
    expect(
      isConsentAccepted({
        getItem: (key: string) => (key === COOKIE_CONSENT_KEY ? ACCEPTED : null),
      }),
    ).toBe(true);
  });
});

describe('consented PostHog delivery', () => {
  test('initializes the lazy client and allows retry after initialization fails', async () => {
    const analyticsWindow = { __posthog_initialized: false };
    const init = vi.mocked(posthog.init);
    init.mockClear();
    init.mockImplementationOnce(() => { throw new Error('SDK unavailable'); });

    loadPostHog(analyticsWindow as never, 'ph_test_key');
    await vi.waitFor(() => {
      expect(init).toHaveBeenCalledOnce();
      expect(analyticsWindow.__posthog_initialized).toBe(false);
    });

    loadPostHog(analyticsWindow as never, 'ph_test_key');
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(2));
    expect(analyticsWindow.__posthog_initialized).toBe(true);
  });

  test('only sends events with consent, preserving optional properties', async () => {
    const capture = vi.mocked(posthog.capture);
    capture.mockClear();

    capturePostHogIfConsented('not-consented', undefined, { getItem: () => 'rejected' });
    capturePostHogIfConsented('consented', { source: 'test' }, { getItem: () => 'accepted' });
    capturePostHog('no-properties');

    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
    expect(capture).toHaveBeenCalledWith('consented', { source: 'test' });
    expect(capture).toHaveBeenCalledWith('no-properties');
  });
});
