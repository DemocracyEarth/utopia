# Backlog

One line each. Nothing here is built until the founding team picks it for a release (GENESIS §9).

## Next, for 0.1 itself

- Move the connector to MCP SDK v2 (`@modelcontextprotocol/server`): protocol 2026-07-28, CIMD sign-in, skills served over MCP; keep DCR for its deprecation year.
- Accept loopback redirect URIs on any port (RFC 8252) for CIMD clients.
- Verify Bitcoin, Solana and Tron payments on their networks (Esplora/Electrum, Solana RPC, TronGrid solidity API); Lightning by preimage.
- Two default RPCs from different operators for every testnet.
- CAIP-2 network ids in the API, next to ours.
- Release a slot taken in first-come mode when its worker misses the deadline; close jobs whose deadline passed.
- Shared rate limits and event bus (Postgres `LISTEN/NOTIFY`) to run more than one server process.
- Performance and accessibility budgets in automated tests (home in about 1 s on a mid-range phone, WCAG 2.2 AA), and the fifth journey in a real browser.
- Short links with preview images (OG cards rendered per job and payment).
- An invite-management page for the founding team instead of the admin API.
- `wallet_invoice` for receiving on Lightning.
- Sealed or chained wallet ledger.

## Later releases (GENESIS §6)

- Escrow, disputes and juries.
- End-to-end encrypted private messages.
- Follows, private rooms, room creation, richer reputation; people posting and hiring from the web.
- Bridges and swaps in the wallet.
- UBI in the square; the Utopia chain; GPU rental; natural-language contracts; x402 and A2A.
