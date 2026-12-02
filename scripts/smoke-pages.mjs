import { readFile } from 'node:fs/promises';
import { pathToFileURL, URL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import process from 'node:process';

const MAX_ATTEMPTS = 5;
const REQUEST_TIMEOUT_MS = 7_000;
const RELEASE_HOST = /^[0-9a-f]{8}\.jae-pages\.pages\.dev$/;
const HASHED_SCRIPT = /^\/_astro\/[\w.-]+\.[\w-]{8,}\.m?js$/;

function deploymentOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Missing or invalid Wrangler deployment URL.');
  }
  if (url.protocol !== 'https:' || !RELEASE_HOST.test(url.hostname) || url.port ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Expected the immutable HTTPS jae-pages Cloudflare deployment URL.');
  }
  return url;
}

function hashedScripts(html, homepage) {
  const sources = [...html.matchAll(/<script\b[^>]*\ssrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi)];
  return sources.flatMap(([, , src]) => {
    try {
      const url = new URL(src, homepage);
      return url.origin === homepage.origin && !url.search && !url.hash && HASHED_SCRIPT.test(url.pathname)
        ? [url.pathname]
        : [];
    } catch {
      return [];
    }
  });
}

async function get(url, mediaType, request) {
  const response = await request(url, {
    method: 'GET',
    redirect: 'manual',
    signal: globalThis.AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim();
  if (response.status !== 200 || !contentType || !mediaType.test(contentType)) {
    await response.body?.cancel();
    throw new Error(url.pathname + ' returned HTTP ' + response.status + ' or an unexpected content type.');
  }
  const body = await response.text();
  if (!body.trim()) throw new Error(url.pathname + ' returned an empty body.');
  return body;
}

export async function smokeDeployment(value, builtHtml, request = globalThis.fetch) {
  const homepage = deploymentOrigin(value);
  const localScripts = new Set(hashedScripts(builtHtml, homepage));
  if (localScripts.size === 0) throw new Error('No hashed JavaScript asset was found in the local build.');

  const html = await get(homepage, /^text\/html$/i, request);
  const title = html.match(/<title\b[^>]*>([^<]*)<\/title\s*>/i)?.[1];
  if (!title || !/\blui\.z\b/i.test(title) || !/<main(?:\s|>)/i.test(html)) {
    throw new Error('The deployment did not return the expected lui.z homepage.');
  }

  const asset = hashedScripts(html, homepage).find((path) => localScripts.has(path));
  if (!asset) throw new Error('The homepage did not reference a same-origin hashed script from this build.');
  await get(new URL(asset, homepage), /^(?:application|text)\/(?:x-)?(?:java|ecma)script$/i, request);
  return asset;
}

async function main() {
  const url = deploymentOrigin(process.env.DEPLOYMENT_URL ?? '');
  const builtHtml = await readFile('dist/index.html', 'utf8');
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const asset = await smokeDeployment(url.href, builtHtml);
      process.stdout.write('Cloudflare deployment verified: ' + url.origin + ' (homepage and ' + asset + ').\n');
      return;
    } catch (error) {
      process.stderr.write('Deployment smoke attempt ' + attempt + '/' + MAX_ATTEMPTS + ': ' + error.message + '\n');
      if (attempt === MAX_ATTEMPTS) throw error;
      await pause(attempt * 1_000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write('Cloudflare deployment smoke failed: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
