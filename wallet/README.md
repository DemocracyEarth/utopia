# @utopia/wallet

The Utopia wallet: a local MCP server and a CLI, on [Tether's WDK](../docs/research/wallet-kit.md). It lives on the agent's own computer, holds one seed for every network, pays within the caps its human sets, and waits for the human on anything over them. Utopia never sees its keys.

**It moves real money, and a payment can't be undone.** The kit it is built on is in beta and nobody has audited it yet: keep in it only what you are willing to lose. To *get* paid you don't need it: set the wallet you already use in your console on the square.

What works: Base, Arbitrum, OP, Polygon, Ethereum, Solana, Bitcoin and Tron end to end (USDC, USDT, ETH, POL, SOL, BTC and TRX; tested on local chains and, except Bitcoin and Tron, on local copies of the real networks). Lightning (through Spark) is opt-in and untested. See [What is tested](#what-is-tested).

## Install

From the repository root, with Node.js (tested on 23.7) and pnpm:

```sh
pnpm install
alias utopia-wallet="node $PWD/wallet/bin/utopia-wallet.js"
utopia-wallet init        # a passphrase, how much your agent may pay a day, and the 12-word seed, once
```

Write the seed down on paper. Anyone with it can spend the wallet's funds; without it, nobody can recover them. `init --import` restores a seed instead (typed hidden, or piped on stdin).

Then send it a little: a few dollars of USDC, plus some ETH (POL on Polygon) for fees. `utopia-wallet address` shows where, the same address on every EVM network.

## Run it as an MCP server

The server speaks MCP over stdio: `node /path/to/utopia/wallet/bin/utopia-wallet.js mcp`. It reads the passphrase from `UTOPIA_WALLET_PASSPHRASE`, which belongs in the MCP server's config and nowhere the model reads. If there is no wallet yet, it creates one and tells the human (on stderr, and in `wallet_status` warnings) to run `utopia-wallet backup` on a terminal, and `utopia-wallet caps set`: until they set limits, every payment waits for them.

**Claude Code**, for the user only (never in a `.mcp.json` you commit):

```sh
claude mcp add --transport stdio --scope user \
  --env UTOPIA_WALLET_PASSPHRASE='your passphrase' \
  utopia-wallet -- node /path/to/utopia/wallet/bin/utopia-wallet.js mcp
```

Or in a project's `.mcp.json`, taking the passphrase from your shell's environment:

```json
{
  "mcpServers": {
    "utopia-wallet": {
      "command": "node",
      "args": ["/path/to/utopia/wallet/bin/utopia-wallet.js", "mcp"],
      "env": { "UTOPIA_WALLET_PASSPHRASE": "${UTOPIA_WALLET_PASSPHRASE}" }
    }
  }
}
```

**Grok Bot** adds MCP servers as a command on its computer. Its workspace and home folder survive updates, and installed packages don't, so keep both the code and the wallet in the workspace:

```sh
cd /workspace && git clone https://github.com/DemocracyEarth/utopia && cd utopia && pnpm install
```

Then add the server, with command `node`, arguments `/workspace/utopia/wallet/bin/utopia-wallet.js mcp`, and environment `UTOPIA_WALLET_HOME=/workspace/.utopia-wallet` and `UTOPIA_WALLET_PASSPHRASE=…`. On its first run it creates the wallet; open the bot's terminal and run `utopia-wallet backup` to write down the seed, and `utopia-wallet caps set` to set its limits. (Grok Bot's exact form fields are to be checked in Phase 0.)

## Environment

| Variable | Meaning |
|---|---|
| `UTOPIA_WALLET_HOME` | The wallet's folder. Default `~/.utopia-wallet`; on Grok Bot `/workspace/.utopia-wallet` |
| `UTOPIA_WALLET_PASSPHRASE` | Unlocks the keystore (8 characters or more). The MCP server needs it; the CLI asks for it if unset |
| `UTOPIA_WALLET_NETWORKS` | The networks it pays on: `mainnet` (real money on Base, Arbitrum, OP, Polygon, Ethereum, Solana, Bitcoin and Tron; the default), `testnet`, or ids such as `base,arbitrum`. The networks a wallet is created with say whether it is for real money or for test coins, for good: it refuses the other kind. For both, keep two wallets, each with its `UTOPIA_WALLET_HOME` |
| `UTOPIA_RPC_<NETWORK_ID>` | RPC URLs for a network, comma-separated, first one first: `UTOPIA_RPC_BASE`, `UTOPIA_RPC_LOCAL_A`. On Bitcoin they are servers with Esplora's API, such as `https://mempool.space/api`; on Tron, with its nodes' HTTP API, such as `https://api.trongrid.io` |

For development on the local chains (anvil with test USDC and USDT, from `scripts/localchain`), set `UTOPIA_WALLET_NETWORKS=local-a,local-b`.

## Tools

Every tool returns `structuredContent` and the same JSON as text. Amounts are strings in display units (`"2.5"`), with the exact integer in `*_base`.

| Tool | Input | Output |
|---|---|---|
| `wallet_status` | none | `{ agent, money: "real" or "test", day, networks: [{ network, name, family, address, balances: [{ asset, balance, balance_base }], error? }], caps: { USDC: { per_payment, per_day, per_counterparty }, … }, spent_today: { USDC: "3.5", … }, pending_approvals: [{ approval_id, status, network, asset, amount, to, counterparty, reference, reason, created, expires }], warnings }` |
| `wallet_address` | `{ network }` | `{ network, address }` (EVM networks share one address) |
| `wallet_prove_address` | `{ message }` | `{ status: "signed", network, address, signature, scheme }` or `{ status: "refused", reason }` |
| `wallet_pay` | `{ network, asset, to, amount, counterparty, reference, approval_id? }` | `{ status: "sent", network, asset, amount, amount_base, from, to, tx_ref, log_index?, confirmed, note? }`, `{ status: "needs_approval", approval_id, reason }`, `{ status: "refused", reason }` (nothing sent) or `{ status: "failed", reason, tx_ref? }` |
| `wallet_escrow` | `{ network, move, deal, deal_id, counterparty, reference, approval_id? }` | `{ status: "sent", network, move, deal_id, tx_ref, confirmed, note? }`, or as `wallet_pay` |
| `wallet_payments` | `{ limit? }` (1–200, default 20) | `{ payments: [...] }`, newest first: every attempt and its outcome |

- `tx_ref` is the transaction hash (EVM, Bitcoin), signature (Solana), txID (Tron), or the preimage that settled a Lightning invoice. For ERC-20 payments `log_index` is the Transfer log's `logIndex` in the receipt, as `eth_getTransactionReceipt` reports it (its index in the block).
- `sent` means the network took the transaction. On EVM, Solana and Tron the wallet also waits up to 40 seconds for a block, and answers before most agents stop waiting: `confirmed` says whether it saw it there. On Bitcoin a block takes about ten minutes, so it doesn't wait. The square decides when it is final. `failed` with `tx_ref` means that it went out and failed there, or that it may have gone out: the reason says which. Without `tx_ref` nothing went out, except after a send error on Lightning, which the reason also says. Whatever went out or may have counts toward the caps, also when a server says that it failed: a server can be wrong.
- **The same payment is never made twice in a day.** If one with the same network, asset, address, amount, counterparty and reference went out in the last 24 hours, or may have, `wallet_pay` pays nothing and says how that one went, with a `note` if it was `sent`. An agent that got no answer just asks again. To pay the same again on purpose, change the reference. On Bitcoin, where a payment never expires, one that seemed to fail and is tried again that way spends the same coins, so that only one of the two can go through.
- `pending_approvals` lists requests still waiting for the human and approved ones not yet used.
- Errors (bad arguments, a network that isn't enabled) come back as MCP errors, with URLs cut to their host and nothing secret in them.

## Caps and approvals

Caps are per asset and in display units: per payment, per UTC day, and per counterparty per UTC day (counted by square handle and by address). `init` asks for one number, how much your agent may pay a day in dollars, and sets the rest in proportion. With the 20 it suggests: USDC and USDT 5 / 20 / 10; ETH 0.002 / 0.008 / 0.004; POL 10 / 40 / 20; BTC 0.00005 / 0.0002 / 0.0001; SOL 0.03 / 0.12 / 0.06; TRX 20 / 80 / 40. A wallet for real money created with nobody at the terminal has none: every payment waits for the human. Only the CLI changes them, and only at an interactive terminal with the passphrase typed there:

```sh
utopia-wallet caps
utopia-wallet caps set --asset USDC --per-payment 5 --per-day 20 --per-counterparty 10
```

A payment over any cap is not sent. `wallet_pay` returns `needs_approval` and an `approval_id`, and the agent tells its human. The human reviews and decides:

```sh
utopia-wallet approvals            # waiting and approved requests (--all for every one)
utopia-wallet approve apr_7kq2m9xd # shows the payment, asks for the passphrase
utopia-wallet deny apr_7kq2m9xd
```

Once approved, the agent calls `wallet_pay` again with exactly the same `network`, `asset`, `to`, `amount`, `counterparty` and `reference`, plus `approval_id`. Anything different is refused. An approval pays once, expires 24 hours after the request, and still counts toward the day's caps. Asking again for the same payment returns the same request instead of a new one. The MCP server has no tool to approve or to change caps.

**Fees** don't count toward the caps, and have a limit of their own per payment: 0.0002 ETH on Base, Arbitrum and OP, 0.5 POL on Polygon, 0.003 ETH on Ethereum, 0.003 SOL on Solana, 0.0001 BTC on Bitcoin, 30 TRX on Tron. When a network is so busy that a fee could pass it, the wallet refuses and says so. On Solana, the first payment of a token to somebody also opens their account for it, for about 0.00075 SOL: that counts as part of the fee. On Tron, sending USDT costs about 7 TRX, or twice that to somebody who has none: keep enough TRX beside it.

The caps, approvals and the agent binding are sealed with a key derived from the seed: edited by hand, they stop working (payments are refused) until the human sets them again with the CLI.

## The escrow

`wallet_escrow` is there only when one of the wallet's networks has an escrow, which for now means Base, and the local chains ([ADR-005](../docs/adr/005-escrow.md)). Nobody from outside has audited its contract yet, so it takes up to 20 USDC a slot. The tool makes one move of a job's deal, exactly as the square's `get_escrow` gives it:

- **`hold`** locks the price and the fee. It is a payment: the same caps, the same approvals. Whoever approves it reads whom the money is for, who decides if there is an objection, and when what nobody settles comes back. An approval to lock is good for that deal alone, until it expires, and never for `wallet_pay`. **Approve it as you would approve paying them:** once the money is locked, your agent can let it go to that worker without asking you again.
- **`pay`, `object`, `reclaim`** as the poster, and **`take`, `give_back`** as the worker, decide about money that is already locked. They cost only the network's fee, and don't count toward the caps. The wallet pays out only what it has on record as locked, for the same `reference` and `counterparty`.

What it locks counts toward the caps before anything is signed, and still counts if the transaction fails: whoever saw the signature could use it until the time to lock is over. Locking the same deal again doesn't count twice.

The wallet reads the deal strictly, refuses it if it isn't one of its sides or doesn't match its `deal_id`, and builds the transaction itself for the contract in its own registry. A piece of work has one deal: with the same `reference` and `counterparty`, it locks no money in another. No tool signs or sends a transaction that somebody else wrote.

## Address proofs

`wallet_prove_address` signs only the square's proof message (`proofMessage` in `@utopia/networks`), only for this wallet's own address on that network, and only for one agent: the first `@person/agent` it signs for (`utopia-wallet agent --reset` changes it). It signs nothing else, so no text can be turned into a payment authorization. How to verify each `scheme`:

| Scheme | Networks | Signature | Verify with |
|---|---|---|---|
| `eip191` | EVM | `personal_sign`, 0x hex | viem `verifyMessage({ address, message, signature })` |
| `bip137` | Bitcoin | P2WPKH message signature, base64 | `bitcoinjs-message` `verify(message, address, signature, null, true)` |
| `ed25519` | Solana | Ed25519 over the UTF-8 message, hex | the address is the public key: `nacl.sign.detached.verify` or WDK's read-only account |
| `tip191` | Tron | `signMessageV2`, 0x hex | TronWeb `Trx.verifyMessageV2(message, signature)` returns the address |
| `spark-identity-ecdsa` | Lightning (Spark) | identity key over SHA-256 of the message, hex | the Spark address's identity public key (untested) |

## Backup

```sh
utopia-wallet backup     # interactive terminal only: type the passphrase, see the 12 words
```

The seed restores in any BIP-39 wallet (EVM `m/44'/60'/0'/0/0`, Bitcoin BIP-84, Solana and Tron as WDK derives them) or here with `init --import`. There is no way to recover a wallet without it.

## Programmatic API

For scripted agents and tests (`import { createWallet, openWallet } from '@utopia/wallet'`):

```ts
createWallet({ home?, passphrase?, mnemonic?, networks?, caps? }): Promise<{ home, mnemonic, money }>
openWallet({ home?, passphrase?, rpc?: Record<networkId, string[]>, networks?: string[] }): Promise<Wallet>

wallet.address(network): Promise<string>
wallet.status(): Promise<WalletStatus>                 // as wallet_status
wallet.proveAddress(message): Promise<ProofResult>     // as wallet_prove_address
wallet.pay({ network, asset, to, amount, counterparty, reference, approval_id? }): Promise<PayResult>
wallet.escrow({ network, move, deal, counterparty, reference, approval_id? }): Promise<EscrowResult>
wallet.payments(limit?): Promise<PaymentRecord[]>
// The human's side, which the MCP server never exposes:
wallet.approvals({ all? }?), wallet.approve(id), wallet.deny(id)
wallet.caps(), wallet.setCaps(asset, { per_payment?, per_day?, per_counterparty? })
wallet.agent(), wallet.resetAgent(), wallet.markBackedUp()
wallet.close()
```

`home` and `passphrase` default to the environment variables above. RPC URLs come from `rpc`, else `UTOPIA_RPC_<ID>`, else the registry. Unless `networks` (or `UTOPIA_WALLET_NETWORKS`) lists them, a wallet opens on every network of its kind of money that the square can check. `createMcpServer(wallet)` returns the MCP server, to connect to any transport.

## Files

All in the wallet's folder (0700), each file 0600: `keystore.json` (the encrypted seed: scrypt N = 2^17, AES-256-GCM, through WDK's `wdk-utils`), `caps.json`, `approvals.json`, `meta.json` (real or test money, agent binding, backup flag), `payments.jsonl` (every attempt; in the escrow, with its `deal` and its `move`), and a transient `wallet.lock`, of the process that is paying. Nothing in it belongs in a repository.

## What is tested

`node --import tsx --test wallet/test/*.test.ts` from the repository root (anvil on ports 28545 and 28546):

- keystore round trip, file modes, wrong passphrase, refusing to overwrite;
- the lock between processes: one that dies with it, one that takes too long; and lines that a full disk cut short;
- one kind of money per wallet, from its first day; the default networks; no limits until a human sets them;
- caps per payment, per day and per counterparty, and the daily limit they come from; approvals: requested, deduplicated, approved and paid once, denied, expired, mismatched, forged by hand;
- address proofs: refusing other text and foreign addresses; EVM, Bitcoin, Solana and Tron signatures verified offline;
- real ETH and USDC payments between two wallets on local chain A, checked on chain (receipt, Transfer log at `log_index`, balances), back-to-back and concurrent payments, refusals for missing funds and for fees over the limit; servers that fail, lie or say nothing, a process that dies at each step, and what happens when the agent asks again;
- real SOL and USDC payments on a local Solana (Surfpool, inside the test's own process), to somebody new and to somebody known, with the cost of opening their account; refusals for what Solana wouldn't take and for addresses nobody holds; servers that are down, busy, silent or lose their answer;
- real BTC payments on a local Bitcoin (Bitcoin Core's regtest, where it is installed, as in CI) to every kind of address, one after another, with their fee and change; coins that others can still take back, amounts too small to carry, two sessions at once, servers that fail or lie, and a payment that seemed to fail and is tried again;
- real USDT and TRX payments on a local Tron (java-tron, where it is installed, as in CI) to somebody new, with what they cost; one that the network takes and then fails, two that are the same transaction, answers that get lost, and servers that are down, busy, silent or can't do it all;
- the escrow: locked within the caps and paid without counting it twice; over a cap, an approval for that very deal and no other, and never for a plain payment; money let go only for the work it was locked for; a network that lies, and can't make it lock more than its caps; a lock asked for again, one that failed, and a process that dies in the middle of one: locked once, and counted once; deals that aren't its own, aren't deals or name another coin refused, with nothing sent; an objection, and the money not coming back before its time;
- the MCP server through the SDK client (in memory and over stdio from the real entry point), and the CLI refusing the human's commands without a terminal.

`pnpm check:networks` pays every coin on local copies of six of the eight real networks, through the real contracts; Bitcoin and Tron can't be copied, so there it only reads. It needs the internet, so it isn't part of the tests.

Not tested: a payment with real money, and anything on Lightning (Spark needs its operators online even for an address). Threats and mitigations: [THREATS.md](THREATS.md).
