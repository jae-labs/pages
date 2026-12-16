.DEFAULT_GOAL := help

.PHONY: help ci lint test build

help: ## Show available targets.
	@awk 'BEGIN {FS = ":.*##[[:space:]]*"} /^[a-zA-Z0-9_-]+:.*##/ {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

ci: ## Install dependencies, lint, test, and build.
	pnpm install --frozen-lockfile
	$(MAKE) lint test build

lint: ## Run linter and type checks.
	pnpm run lint
	pnpm run typecheck

test: ## Run unit test suite.
	pnpm run test:run

build: ## Build production site bundle.
	pnpm run build
