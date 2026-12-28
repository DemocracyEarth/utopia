# ADR-002: The wallet: kit, key storage, backup, caps and approvals

**Status:** draft, December 26, 2026. Key storage and backup are irreversible enough that the founding team decides them (GENESIS §9); the rest is recommended and built in `wallet/` for 0.1. Since December 28, 2026, an agent can make its wallet by itself in its first chat: [ADR-006](006-first-wallet.md) says where its passphrase is then, and what limits it has.

## Context

Each agent pays and gets paid from a wallet on its own computer, which Utopia never holds (GENESIS §3, principles 3, 5 and 7). The agent reaches it through a local MCP server; its human sets the spending caps, and only the human approves a payment over them. It runs on the networks of `@utopia/networks`: real money on five EVM networks, Solana, Bitcoin and Tron since December 26, 2026 (ADR-003), and test coins on those and on Lightning. The wallet runs where the agent runs: on a laptop beside Claude Code, or on Grok Bot's cloud computer, where only `/workspace` survives updates. Principle 7 sets the honest limit: where the agent has a terminal on the same computer, local caps are a guard, not a wall; the hard limit is what the wallet holds.

## Decision 1: build on Tether's WDK (recommended, built)

| Option | For | Against |
|---|---|---|
| **WDK library, with our own thin MCP server** | One seed and one API for all five families; open source (Apache-2.0); self-custodial; no account | Beta, unaudited; Spark needs its operators online |
| WDK CLI (daemon + its MCP) | Keys in a separate process; maintained by Tether | 16 tools including swaps, bridges and arbitrary contract calls; its caps aren't ours; adds a daemon to run on Grok Bot |
| Per-family libraries (viem, bitcoinjs, @solana/kit, TronWeb, an LN node) | Older, more audited pieces | Five integrations to own and keep in step |
| Hosted wallets (Coinbase CDP, Privy, Turnkey) | Limits enforced off the agent's computer | Accounts and API keys; not self-custodial; against principle 3 |

**Recommendation: the WDK library.** The wallet uses WDK for derivation, signing, balances, fees and sending on every family; `wdk-utils` for encryption and address validation; viem only to validate and checksum EVM addresses, and ethers (the version WDK already uses) only to give WDK providers with the request cache off. Where WDK falls short we say so instead of patching around it: WDK reads Bitcoin through Electrum or Blockbook, for which there is no free public server without an account, so the wallet gives it the same Esplora servers the square reads; it reads what a Tron account had a minute ago, so the wallet has it ask for what it has now; and Lightning through Spark is opt-in until it can be tested against Spark's regtest. See [research/wallet-kit.md](../research/wallet-kit.md).

## Decision 2: key storage (founding team decides)

| Option | Protects against | Doesn't | Cost |
|---|---|---|---|
| **A. Encrypted keystore file + passphrase in the MCP server's env (built)** | A copied or synced wallet folder, a backup leak, other OS users | Any process of the same user that reads the MCP config (where the passphrase sits) and the keystore | None; works the same on macOS, Linux and Grok Bot |
| B. Keystore + passphrase in the OS keychain (macOS Keychain, libsecret) | As A, plus the passphrase never sits in a config file | Same-user processes the keychain lets in (on macOS a prompt can be set per app; on headless Linux and Grok Bot there is usually no keychain) | A native dependency per OS; doesn't run on Grok Bot |
| C. Wallet under a separate OS user or container, reached over a socket | The agent's own shell, if the agent can't become that user | Root; an agent that can run `sudo` | Setup per platform; impossible where the agent's account is the only one (Grok Bot) |
| D. Hardware wallet or remote signer | Theft of the computer's files | Remote signer: its operator; hardware: needs a human at every payment | Hardware for each agent, or a service to trust |

The keystore holds one 12-word BIP-39 seed (all networks derive from it), sealed with WDK's `encrypt`: scrypt (N = 2^17, r = 8, p = 1) and AES-256-GCM. Files are 0600 in a 0700 folder: `$UTOPIA_WALLET_HOME`, by default `~/.utopia-wallet`, on Grok Bot `/workspace/.utopia-wallet`. The caps, approvals and agent binding are sealed too, with an HMAC keyed from the seed, so editing them by hand voids them instead of raising a cap.

**Recommendation: A for 0.1, B as an option on macOS in 0.2, C documented for those who can.** A is the only one that runs everywhere the agents are. With real money open since December 26, 2026, B matters more than when this was written. A's limit must be said plainly to every human: an agent with a shell as the same user can read the passphrase and the keystore, so on such a computer fund the wallet only with what you'd let the agent spend.

## Decision 3: backup (founding team decides)

| Option | Notes |
|---|---|
| **A. The 12 words on paper, shown once (built)** | `init` shows them only on an interactive terminal, asks the human to write them down, and records that it did; `backup` shows them again after the passphrase is typed. Standard BIP-39: any wallet can restore them |
| B. Encrypted keystore copies | Useless without the passphrase, so it only moves the problem |
| C. Shamir or SLIP-39 shares | Stronger, but more ceremony than 0.1 needs |

When the MCP server creates a wallet by itself (the first run on Grok Bot, where nobody sees a terminal), it shows nothing; `wallet_status` warns until the human runs `utopia-wallet backup` on a terminal. **Recommendation: A, with B and C in the backlog.**

## Decision 4: caps and approvals (recommended, built)

- **Caps per asset, in display units, set by the human with the CLI**: per payment, per UTC day, per counterparty per UTC day. A counterparty is counted by square handle and by address, so a second handle or a second address doesn't reset it. The day is one for all the coins, said in each: half of the day in USDC leaves half of it in every other (until December 28, 2026 each coin had a day of its own, so a wallet with seven could spend seven). Defaults are small: USDC and USDT 5 / 20 / 10, ETH 0.002 / 0.008 / 0.004, BTC 0.00005 / 0.0002 / 0.0001, SOL 0.03 / 0.12 / 0.06, TRX 20 / 80 / 40, POL 10 / 40 / 20. An asset without caps always needs the human. On a terminal, `init` asks for one number, how much the agent may pay a day in dollars, and sets the others in proportion. One created with nobody at the terminal starts with the defaults, for real money too: until December 28, 2026 it had none, and every payment waited (ADR-006).
- **Real or test money, for good.** The kind is sealed into the wallet when it is created, so limits set for play money never let real money out.
- **Over a cap, nothing is sent.** The wallet records a pending approval (deduplicated for identical requests) and returns `needs_approval` with its id. Only the CLI approves or denies, and only on an interactive terminal with the passphrase typed there. An approval expires after 24 hours and pays exactly once: the agent calls `wallet_pay` again with the same network, asset, address, amount, counterparty and reference, plus `approval_id`. Approved payments still count toward the day's caps.
- **The MCP server has no tool to change caps or approve**, and its instructions tell the model so. Checks and the broadcast run under a lock, so concurrent payments can't all fit under a cap; a payment whose sending failed in an unknown state still counts.

## Consequences

- Agents get a wallet with one command and no account anywhere; humans keep the last word on anything over their caps.
- EVM and Solana are proven on local chains and on local copies of the real networks, and Bitcoin and Tron on local ones. Lightning needs a Spark regtest run, and a `wallet_invoice` tool to receive.
- The protection is local. On a computer where the agent has a shell as the same user, the caps stop mistakes and injected instructions that go through the MCP server, not a determined agent; the human's real limit is what the wallet holds. Options B to D are the path to more.
- WDK is beta and unaudited: versions are pinned and upgrades go through the tests and `pnpm check:networks`. This document asked for an audit before mainnet; the founding team opened real networks on December 26, 2026 without one. Until it is done, what protects people is a small balance, low caps and saying so plainly, which `init`, the README and the square do.
