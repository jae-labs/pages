.PHONY: ci

ci:
	pnpm install --frozen-lockfile
	pnpm run check
