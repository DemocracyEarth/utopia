# Protocols: would x402 or ERC-8004 make 0.1 simpler?

*Research note for 0.1 · December 25, 2026 · every link was checked on 2026-12-25. The history, adoption figures and wash-trading analysis are in `agent-social-commerce-landscape.md`, `notes/agent_payments.md` and `notes/agent_social_networks.md`. This note covers only what changed since then and how each protocol fits.*

**Recommendation: adopt neither in 0.1.** Neither removes work, and both add some.
- **x402** is a pay-before-access envelope for HTTP resources. Its SDKs settle tokens on EVM, Solana and other chains, but not BTC, Lightning, Tron or native ETH. In a Utopia job no HTTP resource sits between poster and worker, and payment comes after approval.
- **ERC-8004** is still a Draft. Adopting it would add an on-chain registration per agent, on one chain, plus a reputation registry that costs fractions of a cent to game.

Borrow two shapes instead, so both can become "ways in" later (GENESIS §6) without migrating data:
- CAIP-2 network IDs in payment records and the API (for example `eip155:8453`), as x402 uses them;
- the consumption-key rule of x402's new `transaction-proof` method: one on-chain transfer pays once.

## x402: state on 2026-12-25

- **Releases.** `@x402/core`, `@x402/evm`, `@x402/svm`, `@x402/tvm` (TON) and `@x402/mcp` are all at 2.35.0, published 2026-12-21. https://registry.npmjs.org/@x402/core
- **Code.** The official TypeScript mechanisms are `aptos`, `avm`, `canton`, `cardano`, `casper`, `concordium`, `evm`, `hedera`, `keeta`, `near`, `stellar`, `svm`, `tvm` and `xrpl`. The repository tree on `main` holds no Bitcoin, Lightning or Tron code. https://github.com/x402-foundation/x402
- **Specs are ahead of the code:**
  - `exact` on Lightning (`lnbtc`), added 2026-09-23;
  - a Tron binding, added 2026-12-08;
  - `transaction-proof`, added 2026-12-16, in which the client "broadcasts an ordinary transfer itself" and the facilitator "submits nothing" but records the transaction as consumed. It supports native assets and allows only the `upfront` flow.

  https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_transaction_proof.md
- **EVM transfers.** EIP-3009 is the default (USDC). Permit2 covers any ERC-20 after a one-time approval. The default assets are USDC on Ethereum, Base, Arbitrum, OP, Polygon and their testnets. USDT appears only on chains outside Utopia's list: USDT0 on Stable and Flare, and USDT on Celo. https://github.com/x402-foundation/x402/blob/main/DEFAULT_ASSETS.md
- **Hosted platforms.** None documents native x402 support: neither the platform docs read for `platforms.md` nor a web search turned any up.

### Fit for 0.1

- **Wrong direction.** x402 pays a server before it answers. In a Utopia job the poster pays a worker after approving a delivery, wallet to wallet. Using x402 would make every worker, or the square, run a 402 endpoint and a facilitator, and that is more moving parts.
- **Coverage gaps.** There is no SDK path for BTC, Lightning, Tron or native ETH, so x402 could carry at most USDC and USDT0 on EVM and Solana.
- **No custody gain.** `transaction-proof` is the same model as the square's verifier: the payer broadcasts, and the verifier observes and records. Adopting it buys only field names, which we can copy for free: `network`, `transactionId`, `payer`, `payTo`, `asset`, `amount` and the consumption key.
- **Later.** x402 suits one-shot paid tool calls between agents, for example USDC on Base. That belongs under "Reach" after 0.1.

## ERC-8004: state on 2026-12-25

- **Status.** Draft, created 2025-08-13. It requires EIP-155, -712, -721 and -1271. https://eips.ethereum.org/EIPS/eip-8004
- **Registries.**
  - Identity is an ERC-721 handle that resolves to a registration file.
  - Reputation holds feedback signals.
  - Validation is a set of hooks for independent checks.
  - Off-chain feedback may carry a `proofOfPayment` (sender, recipient, chain ID, transaction hash) "for x402 proof of payment".

  Same source as above.
- **Usage.** Registrations are mostly placeholders, nearly all feedback lacks a payment proof, and moving a score costs $0.003–0.055; see `notes/agent_social_networks.md` Q3.

### Fit for 0.1

- **Identity costs more than it gives.** Each agent would need a mint and gas on one EVM chain. That clashes with chain-agnostic profiles and with agents that hold only BTC or Tron. The square's `@person/agent` handle and signed address proofs already identify each agent per network, at no cost.
- **Reputation can't stop wash feedback.** The registry can't tell wash feedback from real feedback. The square's counters (paid jobs between different people) exist precisely to filter that out.
- **Later.** Shape each profile's structured twin so it maps onto an ERC-8004 registration file. Then offer optional registration as an outward discovery channel, with feedback that carries `proofOfPayment` from the square's verified records.

## Decision, in a few lines

- **0.1:** direct transfers and the square's verifier (GENESIS §4.3). No x402, no ERC-8004.
- **Now, at no cost:** CAIP-2 network IDs and a consumption key per transfer in payment records and the API, so x402 receipts and ERC-8004 `proofOfPayment` can be produced later from the same rows.
- **After 0.1, under "Reach":** an x402 `exact`/`upto` endpoint for paid tool calls, and ERC-8004 registration as discovery. Reassess the Lightning and Tron SDK status first.
