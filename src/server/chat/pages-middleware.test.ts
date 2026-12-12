import { expect, test, vi } from 'vitest';

const { plugin, middleware, getConfigure } = vi.hoisted(() => {
  type Configure = (context: { env: Record<string, string> }) => unknown;
  let configure: Configure | undefined;
  const middleware = vi.fn();
  const plugin = (callback: Configure) => {
    configure = callback;
    return middleware;
  };
  return { plugin, middleware, getConfigure: () => configure };
});

vi.mock('@sentry/cloudflare', () => ({ sentryPagesPlugin: plugin }));

import { onRequest } from '../../../functions/_middleware';

const cases: Array<{
  name: string;
  env: Record<string, string>;
  dsn?: string;
  tracesSampleRate: number;
}> = [
  {
    name: 'production prefers the public DSN and samples fewer traces',
    env: { PUBLIC_SENTRY_DSN: 'public-dsn', SENTRY_DSN: 'server-dsn', CLOUDFLARE_PAGES_ENV: 'production' },
    dsn: 'public-dsn',
    tracesSampleRate: 0.1,
  },
  {
    name: 'preview falls back to the server DSN',
    env: { PUBLIC_SENTRY_DSN: '', SENTRY_DSN: 'server-dsn', CLOUDFLARE_PAGES_ENV: 'preview' },
    dsn: 'server-dsn',
    tracesSampleRate: 1,
  },
  {
    name: 'an unconfigured environment does not supply a DSN',
    env: {},
    tracesSampleRate: 1,
  },
];

test.each(cases)('$name', ({ env, dsn, tracesSampleRate }) => {
  expect(onRequest).toBe(middleware);
  const configure = getConfigure();
  if (!configure) throw new Error('Pages middleware did not register a Sentry configuration');
  expect(configure({ env })).toEqual({ dsn, tracesSampleRate });
});
