# Networks: when a payment is final and how the square checks it

*Research note for ADR-003 · December 25, 2026 · I checked every link and took every measurement on 2026-12-25, from the free public endpoints listed in §3. It covers each family in `networks/src/index.ts`. WDK's side of each network is in `wallet-kit.md`.*

**Bottom line.** Keep the finality rules in `networks/src/index.ts`, with three changes:
- **Tron:** read only solidified data, through `/walletsolidity/*`, instead of counting 19 confirmations.
- **Native ETH and POL:** count them only when they arrive as top-level transfers.
- **USDT on OP Mainnet:** the address points to the legacy bridged token; it must point to USDT0.

All 12 USDC addresses match Circle. USDT on Ethereum, Tron and Solana matches Tether, whose page doesn't list Arbitrum, OP or Polygon; USDT there is USDT0, published by TENET (formerly the USDT0 network, run by Everdawn Labs). Since the earlier research, Solana finality has dropped under a second (Alpenglow), and the repo's default Amoy RPC no longer resolves. Lightning works in CI on regtest, but not yet for agents on a public testnet with WDK: Spark offers only mainnet and regtest, and its regtest has no developed Lightning network.

## 1. Finality per network

| Network | Final when | Verifier rule | Typical wait (measured age of the final head) |
|---|---|---|---|
| Ethereum, Sepolia | the block is in a finalized checkpoint, which takes two epochs of 32 × 12 s slots | `finalized` tag | 19 min / 15–18 min |
| Base, OP Mainnet and their Sepolias | the L2 block's batch is in a finalized L1 block | `finalized` | 15–22 min (`safe` takes 20 s to 2.5 min) |
| Arbitrum One, Arbitrum Sepolia | the batch has reached the parent chain's `finalized` block | `finalized` | 15–19 min (`safe` 9–15 min) |
| Polygon PoS, Amoy | a Heimdall v2 milestone | `finalized` (public RPCs reject `safe`) | 1–4 s |
| Bitcoin, testnet4 | probabilistic | 6 confirmations | about 60 min; erratic on testnet4 |
| Lightning | the payer holds the preimage | `sha256(preimage) == payment_hash` | seconds |
| Solana, devnet | Alpenglow finalization | `finalized` commitment | under 1 s (`finalized` slot equals `confirmed`) |
| Tron, Nile | the block is solidified | read via `/walletsolidity/` | 19 blocks, about 57 s (19 behind the head on both) |

Sources:
- Ethereum: "slots (12 seconds) and epochs (32 slots)", and a finalized block can't be reverted without slashing at least a third of the stake. https://ethereum.org/en/developers/docs/consensus-mechanisms/pos/
- OP Stack: finalized "typically … within about 15 to 30 minutes", and the fault-proof window "does not impact transaction finality". https://docs.optimism.io/stack/transactions/transaction-finality
- Base: blocks every 200 ms, L1 batch inclusion in about 2 min, L1 batch finality in about 20 min. https://docs.base.org/base-chain/network-information/transaction-finality
- Arbitrum: `finalized` is "economically infeasible" to revert, and an indexer that uses it "will never observe a reorg". https://docs.arbitrum.io/how-arbitrum-works/reference/finality-and-reorgs
- Polygon: milestones finalize "within 2 to 5 seconds". https://docs.polygon.technology/pos/concepts/finality/finality
- Solana: Votor replaced TowerBFT at epoch 1064 (2026-10-21, about 13:36 UTC), targeting about 150 ms against 12.8 s before. The page adds that "`confirmed` and `finalized` now describe the same state". solana.com returned 429, so I read the page's source: https://github.com/solana-foundation/solana-com/blob/main/apps/media/content/upgrades/alpenglow.mdx. My `getSlot` reads agree: devnet runs solana-core 4.5.0 and mainnet 4.5.1.
- testnet4 keeps the 20-minute minimum-difficulty rule (https://github.com/bitcoin/bips/blob/master/bip-0094.mediawiki). Its tip timestamps ran 88 min ahead of the clock, 1,201 s apart, so testnet4 confirmations are cheap and arrive in bursts. They are fine for tests but are no security signal.
- On the web, show "included" and "safe" as pending states. A payment counts only once it reaches the rule.

## 2. Verifying a payment exactly

On every network the payer reports the network and the transaction ID. The verifier reads both sources (§3), which must agree on the block hash and every field below, and the block must still be canonical once final. Amounts are compared as integers in base units. Each transfer gets a consumption key so it counts once, as in x402's `transaction-proof` method (`protocols.md`).

**EVM token (USDC, USDT).** Call `eth_getTransactionReceipt` and check that `status == 0x1`, that the block is at or below `finalized`, and that `eth_getBlockByNumber(n).hash == receipt.blockHash`. Then require exactly one log with `address ==` the official contract, `topics[0] == 0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef` (`Transfer`), `topics[1]/[2] ==` the payer's and payee's proven addresses, and `data ==` the amount. Read the log, never the calldata: the log stays correct through proxies, 4337 bundles and any fee-on-transfer. The key is `chainId:txHash:logIndex`.

**EVM native (ETH, POL).** Check `tx.from == payer`, `tx.to == payee`, `tx.value == amount` and `status == 1`. Native value moved inside a contract (ERC-4337 accounts, multisends) is invisible without `debug_trace*`, which free RPCs don't offer, so in 0.1 the wallet sends native assets as plain EOA transfers. The key is `chainId:txHash`.

**Bitcoin.** Call Esplora's `GET /api/tx/:txid` and check that the outputs whose `scriptpubkey_address` is the payee's sum to the amount in sats, that `status.block_hash` is the same at both sources, and that `tip − block_height + 1 ≥ 6`. Bitcoin has no sender field. Optionally, require an input whose prevout address the payer proved; that works only if the wallet spends from proven addresses. The key is `txid:vout`.

**Lightning.** The worker posts a BOLT11 invoice for the slot through its own connector, with the amount, `payment_hash`, a description that commits to the slot, and an expiry. The payer reports the preimage, and the verifier checks `sha256(preimage) == payment_hash`, the amount, the expiry and the network prefix (`lnbc`, `lntb`, `lntbs` or `lnbcrt`). The key is `payment_hash`. No chain is involved, so there is no data source to trust. Spark has three quirks:
- Its invoices come from the provider's (SSP's) Lightning node, since Spark wallets run no node of their own (my inference). So the link to the worker comes from the worker's connector, not from the signature.
- The preimage arrives later, through `getLightningSendRequest(id)`.
- `preferSpark: true` turns the payment into a Spark transfer with no preimage. The wallet must pay with `preferSpark: false`, or such payments fall back to the worker's confirmation. https://docs.spark.money/api-reference/wallet/pay-lightning-invoice.md

**Solana.** Call `getTransaction(sig, {commitment: "finalized", encoding: "jsonParsed", maxSupportedTransactionVersion: 0})` and require `meta.err == null`. Then check by asset:
- SPL token: in `meta.pre/postTokenBalances`, the entry with the official `mint` and `owner ==` payee rises by the amount, and the payer's entry falls by it. The mainnet USDC and USDT mints and the devnet USDC mint are owned by `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` (checked on-chain). The key is `sig:mint:payee`.
- SOL: a parsed `system` `transfer`, including inner instructions, with the right `source`, `destination` and `lamports`.

Source for these fields: https://github.com/solana-foundation/solana-com/blob/main/apps/docs/content/docs/en/rpc/http/gettransaction.mdx

**Tron.**
- TRC-20: call `POST /walletsolidity/gettransactioninfobyid`, which answers only once the block is solidified. Check `receipt.result == "SUCCESS"`, `contract_address ==` USDT, and a log with the `Transfer` topic, the payer and payee as 20-byte hex, and `data ==` the amount.
- TRX: call `/walletsolidity/gettransactionbyid` and check for a `TransferContract` with `owner_address`, `to_address` and `amount` in sun, and `ret[0].contractRet == "SUCCESS"`.

https://developers.tron.network/reference/gettransactionbyid

## 3. Data sources

- **Own nodes.** A pruned `bitcoind` or a testnet node is cheap to run. Ethereum, L2, Solana and Tron nodes are heavy. For mainnet, use two paid providers per network (the founding team creates the accounts), or own nodes later.
- **Independence.** The two sources must belong to different operators. PublicNode is run by Allnodes. dRPC routes to several providers. The chains run their official RPCs.
- **CI.** CI reads no external source: it uses anvil, `bitcoind` and LND on regtest, `solana-test-validator`, and a TRON private network.
- **Free endpoints.** These need no account and answered on 2026-12-25. They are rate-limited and meant for testnets.

| Network | Source A | Source B |
|---|---|---|
| Sepolia | `ethereum-sepolia-rpc.publicnode.com` | `sepolia.drpc.org` |
| Base Sepolia | `sepolia.base.org` | `base-sepolia-rpc.publicnode.com` |
| Arbitrum Sepolia | `sepolia-rollup.arbitrum.io/rpc` | `arbitrum-sepolia-rpc.publicnode.com` |
| OP Sepolia | `sepolia.optimism.io` | `optimism-sepolia-rpc.publicnode.com` |
| Polygon Amoy | `polygon-amoy-bor-rpc.publicnode.com` | `polygon-amoy.drpc.org` (one 408 on `finalized`) |
| Bitcoin testnet4 | `mempool.space/testnet4/api` | `blockstream.info/testnet4/api` (briefly 8 blocks behind, same hashes) |
| Solana devnet | `api.devnet.solana.com` | **none without an account**: PublicNode is empty, dRPC devnet is paid, Helius and Ankr need keys |
| Tron Nile | `nile.trongrid.io` | `nileapi.tronscan.org` (both run by TRON) |

- **Amoy default RPC.** `rpc-amoy.polygon.technology`, the repo's default, has no DNS record. Polygon's docs now list `https://polygon-amoy.drpc.org`. https://docs.polygon.technology/pos/reference/rpc-endpoints.md

## 4. Official contracts (repo vs. issuer pages)

- **USDC.** All 12 entries match Circle: Ethereum, Base, Arbitrum, OP, Polygon, Solana, and the Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Amoy and Solana devnet testnets. The five EVM testnet contracts read `USDC` with 6 decimals on-chain. https://developers.circle.com/stablecoins/usdc-contract-addresses
- **USDT matches Tether** on Ethereum (`0xdAC1…1ec7`), Tron (`TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`) and Solana (`Es9vMFrz…wNYB`). https://tether.to/en/supported-protocols/
- **USDT on Arbitrum (`0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9`) and Polygon (`0xc2132D05D31c914a87C6611C10748AEb04B58e8F`)** isn't on Tether's page. TENET lists both addresses as its USDT0 tokens, and on-chain they read `USD₮0` and `USDT0`, so the old bridged addresses now carry USDT0. https://docs.tenet.network/technical-documentation/deployments
- **Mismatch: USDT on OP Mainnet.** The repo has `0x94b008aA00579c1307B0EF2c499aD98a8ce58e58`, the legacy bridged "Tether USD" (about 175.8M supply). The USDT0 token is **`0x01bFF41798a0BcF287b996046Ca68b395DbC1071`** (`USD₮0`, about 192.8M supply). Source: TENET's deployment list above.
- **USDT0's issuer.** TENET, formerly the USDT0 network, is run by Everdawn Labs; `usdt0.to` now redirects to `tenet.network`. USDT0 is backed by USDT locked on Ethereum, but Tether doesn't manage it directly [press]. Sources: https://www.theblock.co/post/348279/tether-plots-expansion-of-new-usdt0-stablecoin-across-optimisms-superchain and https://thefintechtimes.com/crypto-digital-assets/everdawn-labs-rebrands-usdt0-network-tenet-after-124bn-transfers. ADR-003 should decide between two ways to handle it:
  - keep the asset name `USDT` and record the issuer as USDT0;
  - list these tokens as `USDT0`, as x402's asset table does on Stable and Flare.
- **Tron Nile `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf`** is the test USDT that TRON's Nile faucet hands out: "Tether USD", 6 decimals, with no login. Tether lists no testnets. https://nileex.io/join/getJoinPage

## 5. Lightning on a testnet for 0.1

- **Spark.** `wdk-wallet-spark` supports only `MAINNET` and `REGTEST`. https://github.com/tetherto/wdk-wallet-spark. Breez's Spark SDK says: "The Regtest Network doesn't have a developed Lightning Network, so test Lightning send and receive flows on Mainnet." https://sdk-doc-spark.breez.technology/guide/testing.html. Spark-to-Spark transfers on regtest still work, but they aren't Lightning and produce no preimage.
- **Mutinynet** is a signet with 30 s blocks and is alive (tip 3,703,995). Its faucet pays BOLT11 invoices and opens channels, but it needs GitHub sign-in or a mainnet L402 payment, plus a real Lightning node (LND or LDK), not WDK. https://faucet.mutinynet.com/
- **Recommendation.**
  1. Run CI on regtest with two LND nodes in Docker (https://github.com/lightningnetwork/lnd/tree/master/docker). The preimage check doesn't depend on the network.
  2. Have the hello-wallet spike try a Spark regtest invoice paid between two WDK wallets with `preferSpark: false`, and see whether a preimage comes back.
  3. If it doesn't, the §4.8 Lightning target needs mainnet sats under tiny caps, which is the founding team's decision (§11).

## 6. For ADR-003 and the code (not changed here)

- OP Mainnet USDT: change it to `0x01bFF41798a0BcF287b996046Ca68b395DbC1071`, and record the USDT0 issuer for Arbitrum, OP and Polygon.
- Amoy RPC: change it to `https://polygon-amoy.drpc.org` and `https://polygon-amoy-bor-rpc.publicnode.com`.
- Give every network at least two `rpc` defaults from different operators. Solana devnet needs a provider account, or the verifier accepts one source on devnet only.
- Tron finality: change it to "solidified" (read through `/walletsolidity/`). EVM native payments: top-level transfers only. Lightning: the wallet pays with `preferSpark: false`.
