# One command runs everything: make check
.PHONY: install dev check check-postgres test build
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
# The square's tests and the journeys on a real PostgreSQL. Each test square gets its own database there.
# UTOPIA_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/postgres make check-postgres
check-postgres:
	@test -n "$$UTOPIA_TEST_DATABASE_URL" || { echo "Set UTOPIA_TEST_DATABASE_URL to a PostgreSQL server for tests."; exit 1; }
	pnpm build
	pnpm test:postgres
