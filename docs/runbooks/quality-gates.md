# Quality Gates

Run `pnpm check` before completing code changes. CI uses the same command after a frozen install.
CI also checks workflow files with actionlint before installing project dependencies. The homepage accessibility smoke
test runs in Chromium after the static build, followed by a report-only Lighthouse size measurement.

## Checks

| Command | What it checks |
| --- | --- |
| `pnpm lint` | Oxlint for JS/TS; ESLint for Astro templates |
| `pnpm typecheck` | Astro and TypeScript diagnostics |
| `pnpm test:run` | Repository tests |
| `pnpm build` | Static build in `dist/` |

Use individual commands for diagnosis. `pnpm check` runs them in this order. `pnpm prepare` installs the Lefthook hooks. The pre-commit hook runs lint and type checks. The pre-push hook runs the full gate.

## Extra validation

- Run `pnpm preview` after building to review static layout, metadata, and assets.
- To reproduce the accessibility smoke test, run `SITE_BASE=/ pnpm build`, then
  `pnpm exec playwright install --only-shell chromium` and `pnpm test:a11y`. Playwright starts a local Astro preview
  and blocks third-party requests. The test checks the homepage's title, language, main landmark, control/link names
  and image alt attributes. It does not check contrast, keyboard behavior, or WCAG conformance.
- For chat changes, run the [Pages smoke test](../deployment.md#chat-smoke-test). Astro preview serves static output. Local Functions testing requires Wrangler and local bindings.
- Recheck the built sitemap, canonical URL, and crawler files when their public URLs or indexing policy change.

## Lighthouse size report

CI runs pinned Lighthouse CI against the already-built homepage in `dist/`, with third-party origins disabled. The job
summary reports homepage transfer bytes, homepage JavaScript transfer bytes, and the total size of all built JavaScript
files before compression. The local transfer measurements are not production CDN measurements. There is no score or
size gate and no Lighthouse report upload.

A successful `main` push caches just these numeric metrics under its exact commit SHA. A pull request shows a delta
only when the cache for its exact base commit exists; otherwise it shows absolute sizes. The first run may not have
a baseline yet. To run locally with Chrome installed, build the site at `/` and then run:

```sh
pnpm dlx @lhci/cli@0.16.1 collect --config=./lighthouserc.json
node scripts/report-lighthouse-sizes.mjs
```

Oxlint checks standalone JavaScript and TypeScript. ESLint remains scoped to
`pnpm lint:astro` because Astro template rules require the Astro parser;
`astro check` remains a separate type check.
