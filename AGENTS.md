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
- Run `make ci` (or `pnpm check`) for code changes — runs lint, type checking, tests, and the static build.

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
- Keep tests aligned with behavior changes. Add tests for new behavior, update tests when behavior changes, and remove tests for deleted behavior while keeping coverage for behavior that remains. Use synthetic fixtures, assert observable outcomes, and run the relevant tests before submitting changes.
- Update `public/llms.txt` when public discovery content changes and `public/robots.txt` when crawler policy or the sitemap URL changes.

## Boundaries

- Do not casually change SEO metadata, canonical behavior, crawler files, external links, or satirical framing.
- Do not add secrets, private profile data, or employer-confidential information.
- Do not downgrade tests, bypass checks, or remove coverage to make changes pass.

## Engineering Principles & Org Standards

This repository follows the shared `jae-labs` engineering principles and baseline standards:

- **Principles**:
  - **Reusability**: Centralize shared CI/CD, security, auditing, and telemetry in `jae-labs/.github` (`@main`); keep consumer workflows thin and declarative.
  - **Predictability**: Pin toolchains, lockfiles, and third-party action commit SHAs; fail closed on missing checks or ambiguous inputs.
  - **Consistency**: Keep `README.md` structure (title, badges, overview, quick start, contributing, agent notes, license), `Makefile` (`make ci`), `lefthook.yml`, `.gitignore`, `CODEOWNERS` (`* @jae-labs/maintainers`), `.markdownlint-cli2.yaml`, and daily grouped `.github/dependabot.yml` aligned across `jae-labs`.
  - **Idempotency**: Scripts, hooks, builds, and CI steps must produce the same result on re-run without side effects.
  - **Correctness**: All changes go through pull requests with passing `CI Gate` (`ci-gate-results@main`) and strict branch protection; never bypass checks.
  - **Simplicity**: Avoid unnecessary abstractions, dead code, comments in workflow YAML files, and standalone `docs/` folders outside complex multi-service projects (`jobpulse`).
- **Central `.github` CI/CD**: `jae-labs/.github` hosts org-wide community health files (`profile/`, `CODEOWNERS`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`) and shared `reusable-{ci,cd,ops}-*.yml` / `repo-*.yml` workflows. Consumer repos keep the 5 canonical callers (`ci.yml`, `ci-telemetry.yml`, `dependabot-auto-merge.yml`, `license-report.yml`, `security-advisory.yml`) with `permissions: {}`, `pull_request.types: [opened, synchronize, reopened, ready_for_review]` (no `edited`), `concurrency.cancel-in-progress: ${{ github.event_name == 'pull_request' }}`, path-filtered change detection, and zero comments in workflow YAML files.
- **Repo Basics**:
  - Run `lefthook install` to enable local pre-commit checks (`markdownlint-cli2`, `actionlint`, `gitleaks`, plus ecosystem linters).
  - Keep `.gitignore` tailored to the repo's stack (build artifacts, caches, OS/IDE files, `.env*` with `!.env.example`, AI tooling state).
  - Never commit secrets; use Doppler or GitHub Secrets for runtime credentials.
  - Squash-merge PRs (branches auto-delete on merge) and keep `AGENTS.md`, `README.md`, and `Makefile` in sync when structure or commands change.
