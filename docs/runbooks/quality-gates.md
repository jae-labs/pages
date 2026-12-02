# Quality Gates

Run `pnpm check` before completing code changes. CI uses the same command after a frozen install.
CI also checks workflow files with actionlint before installing project dependencies. The homepage accessibility smoke
test runs in Chromium after the static build.

## Checks

| Command | What it checks |
| --- | --- |
| `pnpm lint` | ESLint diagnostics |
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
