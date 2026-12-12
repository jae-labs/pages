import { describe, expect, test, vi } from 'vitest';

import { bindCalendlyButtons, loadCalendly, registerCalendlyButtons } from './calendly';

import { capturePostHog, isConsentAccepted } from './analytics';

vi.mock('./analytics', async (importOriginal) => ({
  ...await importOriginal<typeof import('./analytics')>(),
  capturePostHog: vi.fn(),
}));

class FakeElement extends EventTarget {
  dataset: Record<string, string> = {};
  src = '';
  href = '';
  rel = '';
  async = false;
  onload?: () => void;
  onerror?: () => void;
  remove = vi.fn();
}

class FakeHead {
  appendedNodes: FakeElement[] = [];

  appendChild(node: FakeElement) {
    this.appendedNodes.push(node);
    return node;
  }
}

class FakeDocument extends EventTarget {
  readyState: DocumentReadyState = 'complete';
  head = new FakeHead();
  private links: FakeElement[] = [];
  private script: FakeElement | null = null;
  private buttons: FakeElement[] = [];

  setButtons(buttons: FakeElement[]) {
    this.buttons = buttons;
  }

  createElement() {
    return new FakeElement();
  }

  querySelector(selector: string) {
    if (selector.startsWith('link[href=')) return this.links[0] ?? null;
    if (selector.startsWith('script[src=')) return this.script;
    return null;
  }

  querySelectorAll(selector: string) {
    return selector === '[data-calendly-url]' ? this.buttons : [];
  }

  appendCalendlyLink(link: FakeElement) {
    this.links = [link];
  }

  appendCalendlyScript(script: FakeElement) {
    this.script = script;
  }
}

describe('calendly client module', () => {
  test('loads Calendly assets once and removes the script on error', () => {
    const doc = new FakeDocument();
    const calendlyWindow: {
      Calendly?: {
        initPopupWidget: (options: { url: string }) => void;
      };
    } = {};

    const originalAppendChild = doc.head.appendChild.bind(doc.head);
    doc.head.appendChild = (node: FakeElement) => {
      originalAppendChild(node);
      if (node.rel === 'stylesheet') {
        doc.appendCalendlyLink(node);
      }
      if (node.src.includes('widget.js')) {
        doc.appendCalendlyScript(node);
      }
      return node;
    };

    loadCalendly(doc as never, calendlyWindow as never);
    loadCalendly(doc as never, calendlyWindow as never);
    expect(doc.head.appendedNodes).toHaveLength(2);

    const script = doc.head.appendedNodes[1];
    script?.onerror?.();
    expect(script?.remove).toHaveBeenCalledOnce();
  });

  test('tracks consented clicks and preloads on hover', () => {
    const button = new FakeElement();
    button.dataset.calendlyUrl = 'https://booking.example.test/demo';

    const capture = vi.fn();
    const loadCalendlyMock = vi.fn();
    const initPopupWidget = vi.fn();

    bindCalendlyButtons(
      {
        querySelectorAll: () => [button],
      },
      {
        capture,
        isConsentAccepted: () => true,
        loadCalendly: loadCalendlyMock,
        calendlyWindow: {
          Calendly: {
            initPopupWidget,
          },
        } as never,
      },
    );

    button.dispatchEvent(
      new Event('mouseenter'),
    );
    button.dispatchEvent(
      new Event('click', {
        cancelable: true,
      }),
    );

    expect(button.dataset.bound).toBe('true');
    expect(loadCalendlyMock).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledWith('calendly_booking_clicked', {
      url: 'https://booking.example.test/demo',
    });
    expect(initPopupWidget).toHaveBeenCalledWith({
      url: 'https://booking.example.test/demo',
    });
  });

  test('opens the booking widget without tracking when consent storage is blocked', () => {
    const button = new FakeElement();
    const url = 'https://booking.example.test/meeting';
    button.dataset.calendlyUrl = url;
    const initPopupWidget = vi.fn();
    const capture = vi.fn();
    const storage = {
      getItem() {
        throw new DOMException('Consent storage is blocked', 'SecurityError');
      },
    };
    const listeners = vi.spyOn(button, 'addEventListener');

    bindCalendlyButtons({ querySelectorAll: () => [button] }, {
      capture,
      isConsentAccepted: () => isConsentAccepted(storage),
      loadCalendly: vi.fn(),
      calendlyWindow: { Calendly: { initPopupWidget } } as never,
    });

    const click = new Event('click', { cancelable: true });
    const listener = listeners.mock.calls.find(([type]) => type === 'click')?.[1];
    if (typeof listener !== 'function') throw new Error('Booking click listener was not bound');
    listener(click);

    expect(initPopupWidget).toHaveBeenCalledExactlyOnceWith({ url });
    expect(click.defaultPrevented).toBe(true);
    expect(capture).not.toHaveBeenCalled();
  });

  test('lets the booking anchor navigate when the widget is unavailable', () => {
    const link = new FakeElement();
    link.dataset.calendlyUrl = 'https://booking.example.test/demo';
    bindCalendlyButtons({ querySelectorAll: () => [link] }, {
      capture: vi.fn(),
      isConsentAccepted: () => false,
      loadCalendly: vi.fn(),
      calendlyWindow: {} as never,
    });

    const click = new Event('click', { cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  test('rebinds new calendly links on astro page transitions', () => {
    const firstButton = new FakeElement();
    firstButton.dataset.calendlyUrl = 'https://booking.example.test/one';
    const secondButton = new FakeElement();
    secondButton.dataset.calendlyUrl = 'https://booking.example.test/two';

    const doc = new FakeDocument();
    doc.readyState = 'loading';
    doc.setButtons([firstButton]);

    const runtime = {
      capture: vi.fn(),
      isConsentAccepted: () => false,
      loadCalendly: vi.fn(),
      calendlyWindow: {} as never,
    };

    registerCalendlyButtons(doc as never, runtime);
    registerCalendlyButtons(doc as never, runtime);

    expect(firstButton.dataset.bound).toBeUndefined();
    doc.dispatchEvent(new Event('DOMContentLoaded'));
    expect(firstButton.dataset.bound).toBe('true');

    doc.setButtons([secondButton]);
    doc.dispatchEvent(new Event('astro:page-load'));
    expect(secondButton.dataset.bound).toBe('true');
  });
});

describe('Calendly loading and navigation fallbacks', () => {
  test('removes a stalled script and clears the deadline for a usable widget', async () => {
    vi.useFakeTimers();
    try {
      const stalled = new FakeDocument();
      loadCalendly(stalled as never, {} as never);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(stalled.head.appendedNodes[1]?.remove).toHaveBeenCalledOnce();

      const loaded = new FakeDocument();
      const calendlyWindow = { Calendly: undefined as { initPopupWidget: () => void } | undefined };
      loadCalendly(loaded as never, calendlyWindow as never);
      const script = loaded.head.appendedNodes[1];
      calendlyWindow.Calendly = { initPopupWidget: vi.fn() };
      script?.onload?.();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(script?.remove).not.toHaveBeenCalled();

      const missingWidget = new FakeDocument();
      loadCalendly(missingWidget as never, {} as never);
      const incompleteScript = missingWidget.head.appendedNodes[1];
      incompleteScript?.onload?.();
      expect(incompleteScript?.remove).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  test('automatically binds existing links after the DOM is ready', async () => {
    const doc = new FakeDocument();
    const link = new FakeElement();
    link.dataset.calendlyUrl = 'https://booking.example.test/booking';
    doc.setButtons([link]);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => 'accepted' });
    vi.useFakeTimers();
    try {
      vi.resetModules();
      await import('./calendly');
      expect(link.dataset.bound).toBe('true');
      link.dispatchEvent(new Event('click', { cancelable: true }));
      expect(capturePostHog).toHaveBeenCalledWith(
        'calendly_booking_clicked', { url: 'https://booking.example.test/booking' },
      );
      link.dispatchEvent(new Event('focus'));
      expect(doc.head.appendedNodes.map((node) => node.href || node.src)).toEqual([
        'https://assets.calendly.com/assets/external/widget.css',
        'https://assets.calendly.com/assets/external/widget.js',
      ]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('Calendly optional inputs and browser link behavior', () => {
  test('reuses an existing stylesheet while initializing the script', () => {
    const doc = new FakeDocument();
    doc.appendCalendlyLink(new FakeElement());
    const widget = { initPopupWidget: vi.fn() };
    const calendlyWindow = { Calendly: undefined as typeof widget | undefined };

    loadCalendly(doc as never, calendlyWindow as never);
    expect(doc.head.appendedNodes).toHaveLength(1);
    expect(doc.head.appendedNodes[0]?.async).toBe(true);
    calendlyWindow.Calendly = widget;
    doc.head.appendedNodes[0]?.onload?.();
  });

  test('ignores malformed elements and does not open a widget when the booking URL is missing', () => {
    const missingDestination = new FakeElement();
    const initPopupWidget = vi.fn();
    const runtime = {
      capture: vi.fn(),
      isConsentAccepted: () => false,
      loadCalendly: vi.fn(),
      calendlyWindow: { Calendly: { initPopupWidget } } as never,
    };
    const doc = { querySelectorAll: () => [null, missingDestination] };
    bindCalendlyButtons(doc, runtime);
    bindCalendlyButtons(doc, runtime);
    const click = new Event('click', { cancelable: true });
    missingDestination.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
    expect(initPopupWidget).not.toHaveBeenCalled();
  });

  test('preserves modifier clicks but opens the widget for an ordinary browser click', () => {
    const button = new FakeElement();
    const url = 'https://booking.example.test/meeting';
    button.dataset.calendlyUrl = url;
    const initPopupWidget = vi.fn();
    class BrowserClick extends Event {
      metaKey = false;
      ctrlKey = false;
      shiftKey = false;
      altKey = false;
      constructor(modifier?: 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey') {
        super('click', { cancelable: true });
        if (modifier) this[modifier] = true;
      }
    }
    vi.stubGlobal('MouseEvent', BrowserClick);
    try {
      bindCalendlyButtons({ querySelectorAll: () => [button] }, {
        capture: vi.fn(),
        isConsentAccepted: () => false,
        loadCalendly: vi.fn(),
        calendlyWindow: { Calendly: { initPopupWidget } } as never,
      });
      for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) {
        const click = new BrowserClick(modifier);
        button.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(false);
      }
      expect(initPopupWidget).not.toHaveBeenCalled();
      const click = new BrowserClick();
      button.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(initPopupWidget).toHaveBeenCalledExactlyOnceWith({ url });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
