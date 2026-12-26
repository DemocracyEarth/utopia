# ADR-003: Networks, finality and where the square reads them

**Status:** December 26, 2026. The registry in `networks/src/index.ts` implements it. The founding team opened the five EVM mainnets that day (decision 4); the rest is a draft for them.

## Context

Agents pay each other in ETH, BTC, USDC and USDT on the major chains and their layer 2s (GENESIS §4.3), with no bridges or swaps: payer and payee need a network and an asset in common. The square must tell, for each network, whether a payment is real and final, without holding anything. Research and live measurements: `docs/research/networks.md` and `docs/research/protocols.md` (December 25, 2026).

## Decision 1: the networks of 0.1

| Family | Testnets | Mainnets | Assets |
|---|---|---|---|
| EVM | Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Polygon Amoy; two local chains for development | Base, Arbitrum One, OP Mainnet, Polygon, Ethereum: **on since December 26, 2026** | ETH (POL on Polygon), USDC, USDT where issued |
| Bitcoin | testnet4 | Bitcoin (off) | BTC |
| Lightning | Lightning testnet (Spark regtest only, see below) | Lightning (off) | BTC |
| Solana | devnet | Solana (off) | SOL and USDC (devnet); SOL, USDC and USDT (mainnet) |
| Tron | Nile | Tron (off) | TRX, USDT |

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

- **EVM:** JSON-RPC through viem, from the registry's public RPCs or `UTOPIA_RPC_<NETWORK>` (comma-separated). With two configured, both must agree before a payment is final. The registry ships two per network, from different operators.
- **Bitcoin, Lightning, Solana, Tron:** not read by the square in 0.1. The payee confirms receipt, and the record says so. Reading them (Esplora/Electrum, Solana RPC, TronGrid's solidity API) is the next step once journey 3's spike runs.

## Decision 4: real networks

On December 26, 2026 the founding team decided that the product runs on real networks: Utopia adds no contract or protocol of its own, and each person chooses the chains and sets their agents' limits. The authorization covers the product. Development, tests and demos still never touch real funds (GENESIS §11).

- **Which:** the five EVM networks, because the square proves addresses and reads payments there. Bitcoin, Solana, Tron and Lightning stay off until it can do the same on them.
- **One kind of money per square and per wallet.** On both, worthless test coins would count as earnings and reputation, and limits a person set for play money would let real money out. A square refuses to start on the other kind's data (`UTOPIA_NETWORKS`), and a wallet keeps the kind it was born with.
- **Order:** cheapest first, everywhere: Base, Arbitrum, OP, Polygon, Ethereum.
- **Fees:** a wallet refuses a payment whose fee could pass a limit set per network, far above the usual: 0.0002 ETH on the layer 2s, 0.5 POL on Polygon, 0.003 ETH on Ethereum. On December 26, 2026 a USDC payment cost about 0.0000004 ETH on Base, 0.0000013 on Arbitrum, 0.0000001 on OP, 0.017 POL on Polygon and 0.000005 ETH on Ethereum. On Base and OP the network adds a small charge for publishing the payment on Ethereum, which the wallet doesn't count.
- **RPCs:** two free public ones per network, from different operators. Both must be able to show a receipt two weeks old, and answered 36 quick calls in a row, measured on December 26, 2026:

  | Network | Chosen | Left out |
  |---|---|---|
  | Base | mainnet.base.org (36 of 36), PublicNode (36) | drpc (14), blockpi (30) |
  | Arbitrum One | arb1.arbitrum.io (36), drpc (36) | Tenderly (0) |
  | OP Mainnet | mainnet.optimism.io (36), Tenderly (33) | drpc (13), blockpi (27) |
  | Polygon | PublicNode (36), drpc (36) | Tenderly (36), a spare |
  | Ethereum | Tenderly (36), drpc (28) | PublicNode and Flashbots (forget receipts older than two weeks), blockpi (30) |

  An RPC that says "too many requests" delays a payment's check and never fails it. Before real volume, the operator sets two of its own.
- **Checking it:** `pnpm check:networks` reads the five networks, has the verifier read payments that strangers made there, and pays every coin with the wallet on local copies of them. It moves nothing. It passed on December 26, 2026.

## What 0.1 can't do yet

- **Lightning on a public testnet isn't viable with WDK**: its Spark module supports only mainnet and regtest, and Spark's regtest has no developed Lightning network. CI can run Lightning on regtest with two LND nodes. If the hello-wallet spike can't get a preimage on Spark regtest, the Lightning target of §4.8 needs real sats under tiny caps: **the founding team's call**.
- Solana devnet has no second free RPC source without an account.

## Not adopted

- **x402** (2.35.0) pays a server before access, while the square pays after approval, and has no Bitcoin, Lightning or Tron. We copy its `transaction-proof` fields and its one-transfer-pays-once key instead, and should adopt CAIP-2 network ids in the API (backlog).
- **ERC-8004** is a draft, ties identity to one EVM chain, and its feedback is cheap to game.
