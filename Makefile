# Leash: contracts in contracts/, the invoice agent in agent/, the dashboard in web/.
FORGE ?= forge

.PHONY: install build test test-fork coverage check agent-test e2e web all

install:
	git submodule update --init --recursive
	cd agent && npm ci
	cd web && npm ci

build:
	cd contracts && $(FORGE) build
	node tools/check-shanghai.mjs contracts/out
	cd agent && npm run abi
	cd web && npm run abi

test:
	cd contracts && $(FORGE) test

test-fork:
	cd contracts && $(FORGE) test --match-path 'test/fork/*' --fork-url aevum

coverage:
	cd contracts && $(FORGE) coverage --no-match-coverage 'test|script' --ir-minimum

agent-test:
	cd agent && npm run typecheck && npm test

e2e: build
	cd agent && npm run e2e

web:
	cd web && npm run typecheck && npm run build

check: build test agent-test e2e web

all: check test-fork
