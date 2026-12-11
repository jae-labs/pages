import { expect, test, vi } from 'vitest';

import { capturePostHog } from '../layout/analytics';

vi.mock('../layout/analytics', () => ({
  capturePostHog: vi.fn(),
  isConsentAccepted: () => true,
}));
vi.mock('vidstack/player', () => ({}));
vi.mock('vidstack/player/layouts/default', () => ({}));
vi.mock('vidstack/player/ui', () => ({}));
vi.mock('vidstack/player/styles/default/theme.css?url', () => ({ default: '/player-theme.css' }));
vi.mock('vidstack/player/styles/default/layouts/video.css?url', () => ({ default: '/player-layout.css' }));
vi.mock('hls.js', () => ({ default: class Hls {} }));

class MediaElement extends EventTarget {
  dataset: Record<string, string> = {};
  hidden = false;
  setAttribute = vi.fn();
  removeAttribute = vi.fn();
  hasAttribute = (name: string) => name === 'data-can-play';
}

class StylesheetLink {
  rel = '';
  href = '';
  onload?: () => void;
  onerror?: () => void;
}

test('mounts the default video player without refetching existing styles', async () => {
  const player = new MediaElement();
  const trigger = new MediaElement();
  const play = vi.fn().mockResolvedValue(undefined);
  const whenDefined = vi.fn(async () => { Object.assign(player, { play }); });
  const doc = Object.assign(new EventTarget(), {
    readyState: 'complete',
    getElementById: (id: string) => {
      if (id === 'hero-video') return player;
      if (id === 'hero-video-trigger') return trigger;
      return null;
    },
    querySelectorAll: () => [],
    querySelector: (selector: string) => selector.includes('/player-theme.css') ? {} : null,
    createElement: () => new StylesheetLink(),
    head: {
      appendChild: vi.fn((link: StylesheetLink) => link.onload?.()),
    },
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('customElements', { whenDefined });
  try {
    await import('./hero-player');
    expect(trigger.dataset.bound).toBe('true');
    const click = new Event('click', { cancelable: true });
    trigger.dispatchEvent(click);

    await vi.waitFor(() => expect(play).toHaveBeenCalledExactlyOnceWith(click));
    expect(whenDefined).toHaveBeenCalledExactlyOnceWith('media-player');
    expect(doc.head.appendChild).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ href: '/player-layout.css', rel: 'stylesheet' }),
    );
    expect(trigger.hidden).toBe(true);

    const provider = { type: 'hls', library: undefined as (() => Promise<{ default: unknown }>) | undefined, config: {} };
    player.dispatchEvent(new CustomEvent('provider-change', { detail: provider }));
    const library = await provider.library?.();
    expect(library?.default).toBeTypeOf('function');
    expect(provider.config).toMatchObject({ maxBufferLength: 10 });

    player.dispatchEvent(new Event('play'));
    expect(capturePostHog).toHaveBeenCalledWith('hero_video_played', undefined);
  } finally {
    vi.unstubAllGlobals();
  }
});
