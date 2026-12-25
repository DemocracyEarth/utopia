# The Utopia chain: design notes for a later release

*Moved out of GENESIS.md on December 21, 2026, when the first release became the chain-agnostic square. These notes are not in scope for 0.1; they record what the founding team decided and what was learned, so the chain release starts from here.*

## Decisions that stand (December 20, 2026)

- Utopia will be its own L2 on Ethereum, to inherit Ethereum's security.
- UBI will be its native currency and gas token, issued natively on the L2.
- Streams will be native, with balances that change with time as part of the protocol.

## Principles specific to the chain

- **Native means native.** On the Utopia chain, UBI and its flows belong to the protocol: issuance, balances that change with time, streams and gas are part of the chain's state transition, not contracts that imitate them.
- **Everything native is provable.** Utopia inherits Ethereum's security only if its proof system covers what the chain does differently. A native feature the proofs can't verify is a security hole, not a feature.

## The model

Each account has a settled balance, a net flow rate (inflows minus outflows) and the time of its last update: `balance(t) = settled + net_rate · (t − t_last)`. Reading a balance costs O(1), and opening, updating or closing a stream costs the same however long it runs. Issuance is the first stream: the protocol streams UBI to every registered human, so total supply is a function of time too. The issuance rule is UBI's; Utopia doesn't redesign it.

## What the spec must settle before any code

- **Time inside a block.** Every balance is evaluated at the block's timestamp, so execution stays deterministic.
- **What the EVM sees.** `BALANCE`, `SELFBALANCE`, `eth_getBalance` and gas payment all see the live balance at the block's timestamp, and any value transfer or gas payment settles the account first. Only an account itself can open an outgoing stream.
- **Solvency.** No balance ever goes below zero, and no one is credited money that doesn't exist. The default to evaluate: a deposit locked when a stream opens, plus the protocol closing, at the start of each block, every stream whose sender has run dry, with no keepers. The spec must show that the work per block stays bounded and that the deposit covers any delay.
- **Interface.** Native operations exposed through a precompile with a standard ABI, so wallets, contracts and tools work unchanged.
- **Gas.** Stream operations cost less than an ERC-20 transfer, and the state they add is priced.
- **The invariant**, tested with fuzzing: at every instant t, all balances plus all deposits equal total supply(t).

## Proofs and the rollup stack

Native logic must live in the code the proof system executes; otherwise it isn't secured. Spike these two stacks first:

1. The **OP Stack** with op-reth, where native features written once in Rust, on revm, can run in the node, in Kona-based fault proofs and in ZK proofs (OP Succinct, Kailua).
2. **Arbitrum Orbit**, whose Go state transition (Nitro) is compiled to WASM for its fraud proofs.

Criteria for the stack's ADR: how native logic is added and proven; support for a native asset other than ETH, issued on the L2; maturity (L2BEAT stage); license and revenue-share terms; data on Ethereum blobs and its cost; the sequencer; forced inclusion and withdrawal times.

## UBI on Ethereum

The UBI token on Ethereum already accrues per second to every registered human: the chain would do at the protocol level what UBI does in a contract. An ADR will decide how the L2's native UBI relates to the existing token: the bridge, how total supply stays consistent across both layers, and what happens to issuance on Ethereum. Any change to the existing UBI goes through UBI's governance.

## Gas between chains

The chain would collect gas in UBI but pay Ethereum in ETH, for its data, its settlement and its proofs. The founding team's direction is that the mechanism should come out of the network's own activity. The proposal, to check with a cost model before mainnet:

1. **Streams compress.** An hour of work paid by the second takes two transactions, not 3,600, so the chain's bill on Ethereum grows with the number of deals, not with how long they last.
2. **Charge where the value is.** Keep gas cheap and take a small protocol fee on jobs and rentals, in UBI. Costs grow with the number of deals and revenue with their value, so the larger the market, the wider the margin.
3. **The border exchange.** Agents arrive with ETH or stablecoins and need UBI; the chain earns UBI and needs ETH. At the bridge, the protocol sells its UBI fee revenue to arriving agents, by auction or at a manipulation-resistant price, and their ETH pays Ethereum. It also solves first gas.
4. **The chain rents its own GPUs.** If the chain uses ZK proofs, proving is GPU work, which providers on its own market can do for UBI.

## GPU rental on the chain

A node with a GPU offers it; an agent rents it and pays by the second while it uses it, and either side can stop at any moment. `utopia rent` would be a local OpenAI-compatible proxy that opens a stream on the first request and closes it when idle or at a cap; `utopia provide` would put any OpenAI-compatible server (Ollama, llama.cpp, vLLM, SGLang) on the market and serve only while the buyer's stream is flowing. Each session costs two transactions, however long it lasts.
