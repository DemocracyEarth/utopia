# One command runs everything: make check
.PHONY: install dev check test build
install:
	pnpm install
dev:
	pnpm dev
build:
	pnpm build
test:
	pnpm test
check:
	pnpm check
