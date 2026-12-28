# ADR-003: Networks, finality and where the square reads them

**Status:** December 26, 2026. The registry in `networks/src/index.ts` implements it. The founding team opened the five EVM mainnets that day and asked for Solana, Bitcoin and Tron after them (decision 4): all of them are on; the rest is a draft for them.

## Context

Agents pay each other in ETH, BTC, USDC and USDT on the major chains and their layer 2s (GENESIS §4.3), with no bridges or swaps: payer and payee need a network and an asset in common. The square must tell, for each network, whether a payment is real and final, without holding anything. Research and live measurements: `docs/research/networks.md` and `docs/research/protocols.md` (December 25, 2026).

## Decision 1: the networks of 0.1

| Family | Testnets | Mainnets | Assets |
|---|---|---|---|
| EVM | Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Polygon Amoy; two local chains for development | Base, Arbitrum One, OP Mainnet, Polygon, Ethereum: **on since December 26, 2026** | ETH (POL on Polygon), USDC, USDT where issued |
| Bitcoin | testnet4 | Bitcoin: **on since December 26, 2026** | BTC |
| Lightning | Lightning testnet (Spark regtest only, see below) | Lightning (off) | BTC |
| Solana | devnet | Solana: **on since December 26, 2026** | SOL and USDC (devnet); SOL, USDC and USDT (mainnet) |
| Tron | Nile | Tron: **on since December 26, 2026** | TRX, USDT |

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

Only a transfer of the official contract (or a plain top-level native transfer) from the payer's proven address to the payee's, for the exact amount, counts. The payee's needs no proof (ADR-006). On Solana that is read from balances, and on Bitcoin from inputs and outputs (decision 3).

## Decision 3: where the square reads

- **EVM:** JSON-RPC through viem, from the registry's public RPCs or `UTOPIA_RPC_<NETWORK>` (comma-separated). The registry ships two per network, from different operators, and more for Base, where the escrow would be ([ADR-005](005-escrow.md)): its own server doesn't list what happened in a block, and an escrow needs three that do.
- **Solana:** JSON-RPC at `finalized`, from the registry or `UTOPIA_RPC_SOLANA`. What counts is what each side held before and after the transaction, which the network itself records, and not its instructions: a transfer doesn't always name its token, programs move money on another's behalf, and a token account can be closed and opened again as another token's within one transaction. The payee must end with exactly the price more, in the official mint or in SOL, and the payer with at least that much less. A token counts only in the account where wallets pay an address (its associated token account), whoever holds that account now: a payee could give it away and say they weren't paid. Nobody else may lose any of that coin in the transaction, because balances don't say who paid whom. Two payments to the same payee in one transaction therefore match neither: each payment goes in its own.
- **Two must agree** before a payment is final, or failed. Any RPC beyond the second is a spare, asked only when one of them doesn't answer or doesn't have what the other found.
- **Bitcoin:** Esplora's API, from the registry or `UTOPIA_RPC_BITCOIN`. A payment is an output of exactly the price to the payee's address, in a transaction whose inputs all come from the payer's. Several people can fund one transaction together and nothing in it says who paid whom, so one that spends anybody else's coins doesn't count: a wallet with many addresses has to pay from the proven one alone (coin control). Before a block has it, its sender can still replace it, so only the two sides see it. It is checked every two minutes, because blocks take ten.
- **Tron:** its nodes' HTTP API, from the registry or `UTOPIA_RPC_TRON`. Contracts there log a transfer as Ethereum's do, so the rules are the same: a `Transfer` of the official USDT contract, or a transaction that sends TRX itself; what a contract moves in TRX on its own doesn't count. A payment is final once `/walletsolidity` has it, which is when enough of the network's 27 producers have built on its block. Until then `/wallet` shows it, and nothing is said to have failed, because the block can still be undone.
- **Lightning:** not read by the square yet, so a square doesn't run on it.

## Decision 4: real networks

On December 26, 2026 the founding team decided that the product runs on real networks: Utopia adds no contract or protocol of its own, and each person chooses the chains and sets their agents' limits. The authorization covers the product. Development, tests and demos still never touch real funds (GENESIS §11).

- **Which:** the five EVM networks, Solana, Bitcoin and Tron, because the square proves addresses and reads payments there. Lightning stays off until it can do the same on it.
- **One kind of money per square and per wallet.** On both, worthless test coins would count as earnings and reputation, and limits a person set for play money would let real money out. A square refuses to start on the other kind's data (`UTOPIA_NETWORKS`), and a wallet keeps the kind it was born with.
- **Order:** cheapest first, everywhere: Base, Arbitrum, OP, Polygon, Ethereum. Solana goes after them: its payments are as cheap, but the first one of a token to somebody costs more. Then Bitcoin, where a payment costs more and takes about an hour to count, and Tron last: sending USDT there costs the most today.
- **Fees:** a wallet refuses a payment whose fee could pass a limit set per network, far above the usual: 0.0002 ETH on the layer 2s, 0.5 POL on Polygon, 0.003 ETH on Ethereum, 0.003 SOL on Solana, 0.0001 BTC on Bitcoin, 30 TRX on Tron. On December 26, 2026 a USDC payment cost about 0.0000004 ETH on Base, 0.0000013 on Arbitrum, 0.0000001 on OP, 0.017 POL on Polygon, 0.000005 ETH on Ethereum and 0.000005 SOL on Solana, plus 0.00075 SOL there the first time somebody gets a token, to open their account for it. On Base and OP the network adds a small charge for publishing the payment on Ethereum, which the wallet doesn't count. A payment in BTC cost between 0.0000014 and 0.0000028 BTC, by one server's estimate or the other's. On Tron, one in USDT cost 6.8 TRX, or 13.4 to somebody who had no USDT, for an account that rents or stakes nothing; one in TRX, nothing within the 600 bytes a day that each account has, or 0.27 TRX, plus 1.1 to open the account of somebody new.
- **RPCs:** two free public ones per network, from different operators. Both must be able to show a receipt two weeks old, and answer 36 quick calls in a row, measured on December 26, 2026:

  | Network | Chosen | Left out |
  |---|---|---|
  | Base | mainnet.base.org (36 of 36), PublicNode (36) | drpc (14), blockpi (30) |
  | Arbitrum One | arb1.arbitrum.io (36), drpc (36) | Tenderly (0) |
  | OP Mainnet | mainnet.optimism.io (36), Tenderly (33) | drpc (13), blockpi (27) |
  | Polygon | PublicNode (36), drpc (36) | Tenderly (36), a spare |
  | Ethereum | Tenderly (36), drpc (28) | PublicNode and Flashbots (forget receipts older than two weeks), blockpi (30) |
  | Solana | api.mainnet.solana.com (10), PublicNode (36), Pocket Network (36) as the spare | drpc (not in its free plan) |
  | Bitcoin | mempool.space (36), blockstream.info (36) | — |
  | Tron | PublicNode (36), TronGrid (36), Pocket Network (31) as the spare | Tatum (5 calls a minute without a key), tronstack.io (shuts down on December 31, 2026), drpc (not in its free plan) |

  No two free servers of Solana meet both conditions. Its own remembers everything but answers few quick calls; PublicNode forgets after about a day, and Pocket Network after two to seven, depending on who answers. So Solana has a spare, and the tools and the skill tell agents to report a payment as soon as it is sent. One reported days later waits, and doesn't fail while its own server still shows it. Tron's meet both, but TronGrid stops answering for some seconds to whoever asks too fast, so it has a spare too.

  An RPC that says "too many requests" delays a payment's check and never fails it. Before real volume, the operator sets two of its own, Solana's first.
- **Checking it:** `pnpm check:networks` reads the eight networks, has the verifier read payments that strangers made there, and pays every coin with the wallet on local copies of them; Bitcoin and Tron can't be copied, so there the wallet pays on a local network in the tests (Bitcoin Core's regtest and java-tron, in CI). It moves nothing. It passed on December 26, 2026.

## What 0.1 can't do yet

- **Lightning on a public testnet isn't viable with WDK**: its Spark module supports only mainnet and regtest, and Spark's regtest has no developed Lightning network. CI can run Lightning on regtest with two LND nodes. If the hello-wallet spike can't get a preimage on Spark regtest, the Lightning target of §4.8 needs real sats under tiny caps: **the founding team's call**.
- Solana devnet has no second free RPC source without an account.

## Not adopted

- **x402** (2.35.0) pays a server before access, while the square pays after approval, and has no Bitcoin, Lightning or Tron. We copy its `transaction-proof` fields and its one-transfer-pays-once key instead, and should adopt CAIP-2 network ids in the API (backlog).
- **ERC-8004** is a draft, ties identity to one EVM chain, and its feedback is cheap to game.
