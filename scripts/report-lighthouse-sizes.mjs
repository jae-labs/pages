import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';

const metricsDir = '.lighthouse-metrics';
const metricsPath = join(metricsDir, 'metrics.json');

async function builtJavaScriptBytes(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const sizes = await Promise.all(entries.map(async (entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return builtJavaScriptBytes(path);
    return entry.isFile() && /\.(?:m?js)$/.test(entry.name) ? (await stat(path)).size : 0;
  }));
  return sizes.reduce((total, size) => total + size, 0);
}

const reports = (await readdir('.lighthouseci')).filter((name) => /^lhr-.*\.json$/.test(name));
if (reports.length !== 1) throw new Error('Expected exactly one homepage Lighthouse report.');
const { audits, finalDisplayedUrl } = JSON.parse(await readFile(join('.lighthouseci', reports[0]), 'utf8'));
if (new URL(finalDisplayedUrl).pathname !== '/') throw new Error('Expected the homepage Lighthouse report.');

const metrics = {
  page: audits['total-byte-weight']?.numericValue,
  javascript: audits['resource-summary']?.details?.items?.find(({ resourceType }) => resourceType === 'script')?.transferSize,
  builtJavaScript: await builtJavaScriptBytes('dist')
};
if (Object.values(metrics).some((size) => !Number.isSafeInteger(size) || size < 0)) {
  throw new Error('The Lighthouse report did not contain usable byte measurements.');
}

const baseline = process.env.LIGHTHOUSE_EXACT_BASE_CACHE_HIT === 'true'
  ? await readFile(metricsPath, 'utf8')
  .then(JSON.parse)
  .catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
    })
  : null;
const hasBaseline = baseline && Object.keys(metrics).every((key) => Number.isSafeInteger(baseline[key]) && baseline[key] >= 0);
const names = { page: 'Homepage transfer', javascript: 'Homepage JavaScript transfer', builtJavaScript: 'All built JavaScript (raw)' };
const fmt = new Intl.NumberFormat('en-US');
const bytes = (value) => fmt.format(value) + ' B';
const comparison = (key) => {
  if (!hasBaseline) return '—';
  const delta = metrics[key] - baseline[key];
  return (delta > 0 ? '+' : '') + bytes(delta);
};
const summary = [
  '### Lighthouse homepage size (report only)',
  '',
  '| Metric | Current | Change vs. exact PR base |',
  '| --- | ---: | ---: |',
  ...Object.keys(metrics).map((key) => '| ' + names[key] + ' | ' + bytes(metrics[key]) + ' | ' + comparison(key) + ' |'),
  '',
  hasBaseline
    ? 'Transfer measurements use the local static build, without third-party origins.'
    : 'No exact cached PR-base baseline is available. These are absolute measurements of the local static build.',
  ''
].join('\n');

await mkdir(metricsDir, { recursive: true });
await writeFile(metricsPath, JSON.stringify(metrics) + '\n');
if (process.env.GITHUB_STEP_SUMMARY) {
  await writeFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n', { flag: 'a' });
} else {
  process.stdout.write(summary + '\n');
}
