.DEFAULT_GOAL := help
.PHONY: help install run catalog icons card-data lambda fmt fmt-check lint typecheck boundary test doc e2e infra-check check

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

icons: ## Render the app icons from web/icons/icon.svg
	node tools/render-icons.mjs

card-data: ## Copy the muscle map and colours from web/ into the link-preview card
	node tools/export-card-data.mjs

# Deploy only; not part of `check`. Zips land in target/lambda/<bin>/bootstrap.zip.
lambda: ## Build the arm64 Lambda zips (needs cargo-lambda: tools/cargo-lambda-requirements.txt)
	cargo lambda build --release --arm64 --output-format zip --bin tetsu-lambda
	cargo lambda build --release --arm64 --output-format zip --bin tetsu-presignup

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
	npx tsc -p tsconfig.sw.json

# Decision 4: tetsu-core and tetsu-card never depend on async, HTTP or AWS crates.
boundary: ## Fail if tetsu-core or tetsu-card depends on tokio, axum, hyper, lambda or aws
	@for crate in tetsu-core tetsu-card; do \
		if cargo tree -p $$crate -e normal | grep -E 'tokio|axum|hyper|lambda|aws'; then \
			echo "$$crate must stay pure (decision 4): remove the dependency above"; exit 1; \
		fi; \
	done

test: ## Rust and JS unit tests
	cargo test --workspace
	node --test "tests/js/*.test.js"

doc:
	RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps

e2e: ## Playwright against tetsu-local
	npx playwright test --trace off

infra-check: ## tofu fmt, validate and test
	tofu fmt -check -recursive infra
	@for dir in infra/bootstrap infra/app; do \
		echo "== $$dir"; \
		tofu -chdir=$$dir init -backend=false -input=false && \
		tofu -chdir=$$dir validate && \
		tofu -chdir=$$dir test || exit 1; \
	done

check: fmt-check lint typecheck boundary test doc e2e infra-check ## Everything CI runs
