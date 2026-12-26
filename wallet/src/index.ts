// @utopia/wallet: the Utopia wallet, for scripted agents and tests. The CLI (src/cli.ts) and the
// MCP server (src/mcp.ts) are built on the same API.
export { createWallet, ESCROW_MOVES, openWallet, pickNetworks, redact, Wallet } from './wallet.ts';
export type { ApprovalSummary, EscrowInput, EscrowResult, Money, NetworkStatus, OpenOptions, PayInput, PayResult, ProofResult, WalletStatus } from './wallet.ts';
export { DEFAULT_CAPS, capsForDay, type AssetCaps, type Caps } from './caps.ts';
export type { ApprovalView, PaymentRecord } from './records.ts';
export { createMcpServer, serveStdio, INSTRUCTIONS } from './mcp.ts';
export { WalletError, defaultHome } from './files.ts';
