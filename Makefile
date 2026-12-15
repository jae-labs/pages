.PHONY: ci lint test build

ci:
	pnpm install --frozen-lockfile
	$(MAKE) lint test build

lint:
	pnpm run lint
	pnpm run typecheck

test:
	pnpm run test:run

build:
	pnpm run build
