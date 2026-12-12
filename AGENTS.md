# AGENTS.md

## Mission

- Treat this repository as production marketing infrastructure for `justanother.engineer`.
- Optimize for correctness, accessibility, SEO, performance, static output, and clean public presentation.
- Preserve the satirical `lui.z` persona unless the user explicitly asks to change branding or voice.

## Start Here

- Use the Node version in `.nvmrc` and the pnpm version in `package.json`.
- Install dependencies with `pnpm install --frozen-lockfile`.
- Install hooks with `lefthook install` (configured in `lefthook.yml`).
- Start the static site locally with `pnpm dev`.

## Repository Structure

- Page composition: `src/pages/index.astro`
- Document shell, metadata, global scripts: `src/layouts/Layout.astro`
- Landing sections: `src/components/landing/`
- Layout-scoped UI: `src/components/layout/`
- Portfolio content source: `src/config/portfolio/`
- Public content export surface: `src/config/portfolio.ts`
- Shared content types: `src/types/portfolio.ts`
- Browser scripts: `src/scripts/`
- Server-only chatbot logic: `src/server/chat/`
- Cloudflare Pages functions: `functions/`
- Global styles and theme tokens: `src/styles/global.css`
- Astro-optimized images: `src/assets/`
- Static passthrough files: `public/`

## Change Rules

- Keep portfolio text and structured content in `src/config/portfolio/`. Do not hardcode reusable portfolio copy inside components.
- Keep components render-focused. If a page or layout grows UI-heavy, extract a focused component instead of expanding the shell.
- Keep server-only chat logic out of client code. Never expose `NVN_LLM_TOKEN` or related secrets to the browser.
- Preserve static output. Do not introduce SSR unless explicitly requested.
- Use `src/assets/` for optimized imports and `public/` for unchanged public files.
- Keep chatbot provider wording vendor-generic in copy unless exact env var names are required.
- Do not persist chat messages. Store only short-lived rate-limit counters keyed by hashed identities in KV, and exclude the chat widget from session replay.
- Do not commit large media. Use `media.justanother.engineer` for large public assets.
- Update `public/llms.txt` when public discovery content changes and `public/robots.txt` when crawler policy or the sitemap URL changes.

## Boundaries

- Do not casually change SEO metadata, canonical behavior, crawler files, external links, or satirical framing.
- Do not add secrets, private profile data, or employer-confidential information.

## Testing

Follow the [JAE Labs testing guidelines](https://github.com/jae-labs/.github/blob/main/AGENTS.md#testing).

- Run `make ci` (or `pnpm check`) for lint, type checking, unit tests, and the static build.
- Run `pnpm run test:browser` to build and preview the site for the full Chromium accessibility, consent, and keyboard suite.
- To also exercise the small WebKit keyboard smoke locally, install WebKit with `pnpm exec playwright install --with-deps webkit`, then run `PLAYWRIGHT_WEBKIT_SMOKE=true pnpm run test:browser --project=webkit-smoke`. PR CI runs both projects against one static preview.
- Run `pnpm run test:coverage` for line and branch coverage of TypeScript and JavaScript in `src/` and `functions/`. Astro templates and static discovery files use composition checks and built-site browser tests; they are outside the measured source scope.

## Engineering Principles & Org Standards

Follow the shared JAE Labs [engineering principles](https://github.com/jae-labs/.github/blob/main/AGENTS.md#engineering-principles), [CI and security](https://github.com/jae-labs/.github/blob/main/AGENTS.md#ci-and-security), [dependencies and releases](https://github.com/jae-labs/.github/blob/main/AGENTS.md#dependencies-and-releases), and [pull request rules](https://github.com/jae-labs/.github/blob/main/AGENTS.md#pull-requests).
