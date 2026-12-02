import { describe, expect, it, vi } from 'vitest';
import { smokeDeployment } from '../../scripts/smoke-pages.mjs';

const origin = 'https://ae12b34f.jae-pages.pages.dev';
const asset = '/_astro/Layout.astro.aB12-CD3.js';
const homepage = `<TITLE> lui.z | portfolio </TITLE><main class="page"></main>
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
    '', 'http://ae12b34f.jae-pages.pages.dev', 'https://branch.jae-pages.pages.dev',
    'https://ae12b34f.jae-pages.pages.dev.attacker.test', origin + '/not-the-homepage'
  ])('refuses an unsafe or mutable deployment URL before sending any request: %s', async (value) => {
    const request = vi.fn<typeof fetch>();
    await expect(smokeDeployment(value, homepage, request)).rejects.toThrow(/deployment URL/);
    expect(request).not.toHaveBeenCalled();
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
