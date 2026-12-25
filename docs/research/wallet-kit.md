# Tether's WDK covers every network family, but only EVM is proven here

As of December 25, 2026, Tether's Wallet Development Kit (WDK) is the one open-source, self-custodial kit that reaches all five families Utopia 0.1 needs (EVM, Bitcoin, Lightning, Solana, Tron) from one BIP-39 seed and one API. Every package is Apache-2.0 and still `1.0.0-beta`, with releases every two weeks; no third-party audit has been published. `@utopia/wallet` builds on it. EVM works end to end on local chains (ETH and ERC-20 payments, receipts, Transfer logs, EIP-191 signatures). Bitcoin, Solana and Tron derive addresses and sign proofs offline, and their signatures verify; their sending is wired but untested, for want of testnet servers and coins. Spark, WDK's Lightning module, can't even produce an address offline.

## Per family (installed versions are the latest on npm, December 25, 2026)

| Family | Package | Version (published) | Signing | Tested here |
|---|---|---|---|---|
| Core | `@tetherto/wdk` | 1.0.0-beta.24 (Dec 2) | one seed, one module per network | yes |
| EVM | `@tetherto/wdk-wallet-evm` | 1.0.0-beta.29 (Dec 2), on ethers 6.17.0 | EIP-191 `personal_sign` | ETH + ERC-20 sends on anvil, receipts, logs; signatures verify with viem |
| Bitcoin | `@tetherto/wdk-wallet-btc` | 1.0.0-beta.19 (Dec 2) | BIP-137 message signature (P2WPKH), base64 | offline: BIP-84 address, signature verifies; sending untested |
| Solana | `@tetherto/wdk-wallet-solana` | 1.0.0-beta.24 (Dec 16) | Ed25519 over the UTF-8 message, hex | offline: address, signature verifies; sending untested |
| Tron | `@tetherto/wdk-wallet-tron` | 1.0.0-beta.21 (Dec 2) | TIP-191 (`signMessageV2`), hex | offline: address, signature verifies; sending untested |
| Lightning | `@tetherto/wdk-wallet-spark` | 1.0.0-beta.37 (Dec 16), on `@buildonspark/spark-sdk` 0.17.0 | Spark identity key over SHA-256 of the message | nothing: needs Spark's operators even for the address |
| Utilities | `@tetherto/wdk-utils` | 1.0.0-beta.19 (Dec 16) | scrypt + AES-256-GCM (`encrypt`/`decrypt`, on @noble), address and BOLT11 validators | keystore round trip, wrong passphrase |

## What we found in the code

- **EVM is solid and flexible.** Providers can be a URL, a list (failover) or a ready-made ethers provider, and `transferMaxFee` refuses an overpriced transaction before it is signed. WDK reads the nonce uncached, but ethers' 250 ms request cache makes a payment right after another see stale balances and fees; the wallet passes its own providers with the cache off and a 30 s timeout. `waitForTransaction` returns the full receipt, so the Transfer log's index comes straight from it.
- **Bitcoin defaults to mainnet servers.** With no client configured, `WalletAccountReadOnlyBtc` connects to `electrum.blockstream.info:50001` (mainnet) whatever the network, and `WalletManagerBtc.getFeeRates` reads mainnet `mempool.space`. The wallet always passes a client: the configured testnet server, or one that refuses to connect. The registry has no testnet4 server, so Bitcoin needs `UTOPIA_RPC_BITCOIN_TESTNET4` (Electrum or Blockbook URL).
- **Tron needs a provider URL even to sign**; the wallet passes a placeholder when none is set.
- **Spark signs in before anything else.** `getAccount` authenticates with Spark's operators (regtest: `spark-operator.breez.technology`), so offline it fails with a DNS error and there is no address. Only `MAINNET` and `REGTEST` work (the README says `TESTNET` and `SIGNET` fall back to local endpoints), so Utopia's `lightning-testnet` maps to Spark regtest, whose invoices are `lnbcrt…`. We did not try it online: signing in registers the wallet's identity with a third-party service.
- **WDK's own key storage is sound.** `wdk-utils` `encrypt` uses @noble scrypt (default N = 2^16) and AES-256-GCM with a random 32-byte salt and 12-byte IV; a wrong passphrase fails the GCM tag. The wallet uses it with N = 2^17 (about 0.2 s).
- **The agent tooling around WDK is weaker than the kit.** The deprecated `wdk-mcp-toolkit` wrote seeds in plain text to `.vscode/mcp.json`; `@tetherto/wdk-policies` says it is not a security boundary; WDK CLI (1.0.0-beta.10, Dec 18) runs a signing daemon with a 16-tool MCP that includes swaps, bridges and arbitrary contract calls (notes of December 21).

## Maturity and risk

All beta, small community (tetherto/wdk: 296 stars, no tagged releases on GitHub), steady downloads (wdk-wallet-evm about 102,000 a month). Tether's announcements speak of security reviews but name no auditor, scope or date, and none could be found. A breaking change between betas is likely; the wallet pins exact versions.

## Alternatives, if WDK falls short

- **Per family, mature libraries:** viem or ethers (EVM), bitcoinjs-lib or BDK (Bitcoin), `@solana/kit` (Solana), TronWeb (Tron), and for Lightning a node of the agent's own (LND, Core Lightning, LDK Node), Breez SDK, or Nostr Wallet Connect to an existing wallet. More code to own, but each is older and audited or widely used.
- **Hosted wallets with server-side policy** (Coinbase CDP and Wallet MCP, Privy, Turnkey): enforce limits outside the agent's computer, but need a provider account and give up self-custody.
- **WDK CLI as the signer:** keeps keys in a separate daemon, but its tool surface is far broader than Utopia needs, and it has the same same-user limits.

## Sources

- npm registry metadata for each package, December 25, 2026 (`npm view <pkg> time version license`).
- The installed packages' READMEs and source in `wallet/node_modules/@tetherto/*`, December 25, 2026.
- [tetherto/wdk on GitHub](https://github.com/tetherto/wdk), December 25, 2026.
- [WDK docs: Spark configuration](https://docs.wdk.tether.io/sdk/wallet-modules/wallet-spark/configuration) and [Spark module](https://docs.wdk.tether.io/sdk/wallet-modules/wallet-spark), December 25, 2026.
- [The Block, October 17, 2025](https://www.theblock.co/news/business/2025-10-17-tether-open-sources-wallet-kit-humans-ai-agents-bitcoin-ethereum-beyond-375125) and [Tether's announcement](https://tether.io/news/tether-champions-global-financial-freedom-infrastructure-with-open-source-release-of-its-wallet-development-kit-wdk/), read December 25, 2026.
- Security scans of WDK's agent skills (not of the library): [ClawHub](https://clawhub.ai/tether-skills/skills/tether-wdk/security-audit), [skills.sh](https://skills.sh/tetherto/wdk-agent-skills/wdk/security/snyk), December 25, 2026.
- [notes/agent_wallets.md](notes/agent_wallets.md): WDK CLI, the deprecated MCP toolkit, wdk-policies and download counts, December 21, 2026.
- Probes run on this machine (Node 23.7, macOS, network denied with `sandbox-exec` for the offline checks), December 25, 2026.
