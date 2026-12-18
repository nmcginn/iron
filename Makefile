.DEFAULT_GOAL := help
.PHONY: help install run catalog fmt fmt-check lint typecheck boundary test doc e2e infra-check check

help: ## List targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-12s %s\n", $$1, $$2}'

install: ## Fetch Rust and npm dependencies (dev tooling only)
	cargo fetch --locked
	npm ci

run: ## Local server on http://localhost:8080 (web/ + /api, in-memory store)
	cargo run --bin tetsu-local

catalog: ## Regenerate web/data/ from a dataset clone: make catalog DATASET=/path/to/exercises-dataset
	@test -n "$(DATASET)" || { echo "Usage: make catalog DATASET=/path/to/exercises-dataset"; exit 2; }
	node tools/build-catalog.mjs "$(DATASET)"

fmt: ## Format Rust and web code
	cargo fmt --all
	npx biome format --write

fmt-check:
	cargo fmt --all --check
	npx biome format

lint:
	cargo clippy --workspace --all-targets -- -D warnings
	npx biome lint

typecheck:
	npx tsc -p tsconfig.json
	npx tsc -p tsconfig.core.json

# Decision 4: tetsu-core never depends on async, HTTP or AWS crates.
boundary: ## Fail if tetsu-core depends on tokio, axum, hyper, lambda or aws
	@if cargo tree -p tetsu-core -e normal | grep -E 'tokio|axum|hyper|lambda|aws'; then \
		echo "tetsu-core must stay pure (decision 4): remove the dependency above"; exit 1; \
	fi

test: ## Rust and JS unit tests
	cargo test --workspace
	node --test "tests/js/*.test.js"

doc:
	RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps

e2e: ## Playwright against tetsu-local
	npx playwright test --trace off

infra-check: ## tofu fmt, validate and test
	tofu fmt -check -recursive infra
	tofu -chdir=infra/app init -backend=false -input=false
	tofu -chdir=infra/app validate
	tofu -chdir=infra/app test

check: fmt-check lint typecheck boundary test doc e2e infra-check ## Everything CI runs
