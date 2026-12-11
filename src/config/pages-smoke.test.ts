import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { smokeDeployment } from '../../scripts/smoke-pages.mjs';

const smokeSource = readFileSync(new URL('../../scripts/smoke-pages.mjs', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
const project = smokeSource.match(/RELEASE_HOST = \/\^\[0-9a-f\]\{8\}\\\.([\w-]+)\\\.pages\\\.dev\$\//)?.[1];
const title = pageSource.match(/<Layout\s+title="([^"]+)"/)?.[1];
if (!project || !title) throw new Error('Production deployment project or homepage title is missing.');

const origin = `https://ae12b34f.${project}.pages.dev`;
const asset = '/_astro/Layout.astro.aB12-CD3.js';
const homepage = `<TITLE> ${title} </TITLE><main class="page"></main>
  <script src="https://elsewhere.test${asset}"></script>
  <script defer SRC = '${asset}'></script>`;
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=UTF-8' } });

describe('Cloudflare deployment smoke', () => {
  it('only reads the exact homepage and its same-origin built JavaScript', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(html(homepage))
      .mockResolvedValueOnce(new Response('export{};', { headers: { 'content-type': 'application/javascript' } }));
    await expect(smokeDeployment(origin, homepage, request)).resolves.toBe(asset);
    expect(request.mock.calls.map(([url, opts]) => [String(url), opts?.method, opts?.redirect])).toEqual([
      [origin + '/', 'GET', 'manual'],
      [origin + asset, 'GET', 'manual']
    ]);
  });

  it.each([
    ['empty', ''],
    ['non-HTTPS', origin.replace('https:', 'http:')],
    ['mutable build alias', `https://branch.${project}.pages.dev`],
    ['unexpected host suffix', origin + '.elsewhere.test'],
    ['non-root route', origin + '/not-the-homepage'],
  ])('refuses an unsafe or mutable deployment URL: %s', async (label, value) => {
    const request = vi.fn<typeof fetch>();
    await expect(smokeDeployment(value, homepage, request)).rejects.toThrow(/deployment URL/);
    expect(request, label).not.toHaveBeenCalled();
  });

  it('rejects a stale homepage asset instead of accepting any published hash', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(html(homepage.replaceAll(asset, '/_astro/old.01234567.js')));
    await expect(smokeDeployment(origin, homepage, request)).rejects.toThrow('from this build');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects a homepage redirect and never follows it', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      status: 302, headers: { location: 'https://elsewhere.test/' }
    }));
    await expect(smokeDeployment(origin, homepage, request)).rejects.toThrow('HTTP 302');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects an asset route returning an HTML fallback despite HTTP 200', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(html(homepage)).mockResolvedValueOnce(html(homepage));
    await expect(smokeDeployment(origin, homepage, request)).rejects.toThrow('unexpected content type');
  });
});
