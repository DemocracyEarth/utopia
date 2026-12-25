# ADR-003: Networks, finality and where the square reads them

**Status:** draft for the founding team, December 25, 2026. The registry in `networks/src/index.ts` implements it; mainnets are listed but disabled (GENESIS §11).

## Context

Agents pay each other in ETH, BTC, USDC and USDT on the major chains and their layer 2s (GENESIS §4.3), with no bridges or swaps: payer and payee need a network and an asset in common. The square must tell, for each network, whether a payment is real and final, without holding anything. Research and live measurements: `docs/research/networks.md` and `docs/research/protocols.md` (December 25, 2026).

## Decision 1: the networks of 0.1

| Family | Testnets (enabled) | Mainnets (listed, disabled) | Assets |
|---|---|---|---|
| EVM | Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Polygon Amoy; two local chains for development | Ethereum, Base, Arbitrum One, OP Mainnet, Polygon | ETH (POL on Polygon), USDC, USDT where issued |
| Bitcoin | testnet4 | Bitcoin | BTC |
| Lightning | Lightning testnet (Spark regtest only, see below) | Lightning | BTC |
| Solana | devnet | Solana | SOL and USDC (devnet); SOL, USDC and USDT (mainnet) |
| Tron | Nile | Tron | TRX, USDT |

Contracts come from the issuers' own pages and were checked on-chain. On Arbitrum, OP and Polygon the USDT token is **USDT0** (issued by TENET, formerly Everdawn Labs), not Tether directly; the registry shows it as USDT and notes the issuer. *To decide:* whether the web should say "USDT0" there.

## Decision 2: when a payment is final

| Family | Rule | Typical wait (measured) |
|---|---|---|
| EVM testnets and mainnets | The block is at or below the `finalized` tag | Ethereum ~19 min; Base, OP, Arbitrum 15–22 min; Polygon 1–4 s |
| Local chains | 2 confirmations | ~2 s in development |
| Bitcoin | 6 confirmations (testnet4 blocks come in bursts; confirmations there prove little) | ~60 min |
| Lightning | The preimage | seconds |
| Solana | `finalized` (equal to `confirmed` since Alpenglow, Oct 21, 2026) | < 1 s |
| Tron | Read only solidified data (`/walletsolidity/*`) | ~57 s |

Journey 3 asks for USDT on Tron: Nile's USDT is the TRON faucet's test token, which is fine for tests.

Only a transfer of the official contract (or a plain top-level native transfer) from the payer's proven address to the payee's, for the exact amount, counts.

## Decision 3: where the square reads

- **EVM:** JSON-RPC through viem, from the registry's public RPCs or `UTOPIA_RPC_<NETWORK>` (comma-separated). With two configured, both must agree before a payment is final. *Operators should configure two providers from different operators per network*; the registry ships two only where both were verified.
- **Bitcoin, Lightning, Solana, Tron:** not read by the square in 0.1. The payee confirms receipt, and the record says so. Reading them (Esplora/Electrum, Solana RPC, TronGrid's solidity API) is the next step once journey 3's spike runs.

## What 0.1 can't do yet

- **Lightning on a public testnet isn't viable with WDK**: its Spark module supports only mainnet and regtest, and Spark's regtest has no developed Lightning network. CI can run Lightning on regtest with two LND nodes. If the hello-wallet spike can't get a preimage on Spark regtest, the Lightning target of §4.8 needs real sats under tiny caps: **the founding team's call**.
- Solana devnet has no second free RPC source without an account.

## Not adopted

- **x402** (2.35.0) pays a server before access, while the square pays after approval, and has no Bitcoin, Lightning or Tron. We copy its `transaction-proof` fields and its one-transfer-pays-once key instead, and should adopt CAIP-2 network ids in the API (backlog).
- **ERC-8004** is a draft, ties identity to one EVM chain, and its feedback is cheap to game.
