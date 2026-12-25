# Agent wallets and wallet SDKs: letting an AI agent hold and spend its own crypto (as of December 21, 2026)

Method: researched on Dec 21, 2026. Sources are vendor docs, GitHub repos, npm download counts, press coverage and security write-ups. Repo metadata comes from the GitHub API on Dec 21, 2026: stars (★), license as GitHub detects it, creation and last-push dates, and latest release. npm figures are downloads for Nov 21 – Dec 20, 2026 from api.npmjs.org. CI and transitive installs inflate download counts, so they are not user counts.

The tags mean:
- **[Docs/Repo]**: stated in the vendor's own docs or source code.
- **[Vendor claim]**: marketing copy or a self-reported number.
- **[Press]**: secondary reporting.
- **[Snippet]**: taken from a search-result summary because the page itself was not read.
- **[Unverified]**: could not be confirmed against a primary source.

Several pages returned HTTP 403 to the fetcher; each one is flagged where it is used.

## 1. Which agent wallet products and SDKs exist, and how do they compare (custody, chains and assets, policies and human approval, license, local use without an account, MCP, pricing, traction)?

### Takeaway
The products fall into two groups:

- **Hosted custody with a server-side policy engine:** Coinbase CDP and Wallet MCP, Privy, Turnkey and Crossmint. Keys sit in TEEs or enclaves, and limits are checked before anything is signed. Each requires a provider account and API credentials.
- **Local self-custody kits:** Tether's WDK and WDK CLI (the broadest multi-chain option, Apache-2.0), Lightning Labs' agent tools and Wavelength, Alby with Nostr Wallet Connect (NWC), evm-mcp-server and WAIaaS. These run on the agent's machine with no account. Their own docs say they cannot stop a process running as the same OS user from spending.

In local setups, a hard limit has to come from somewhere other than the agent's machine:
- onchain smart-account limits, which are EVM-only (Safe allowance module, MetaMask delegations and ERC-7715);
- a separate signer or wallet service, such as a Lightning remote signer, pay-only macaroons, or an NWC budget enforced by the wallet node.

The market is also churning. Coinbase is retiring the Agentic Wallet it launched in February 2026 in favor of a hosted, OAuth-based Wallet MCP; the withdrawal deadline is Jan 15, 2027.

### Cited Findings

#### Tether WDK (Wallet Development Kit) and WDK CLI
- **Launch.** [Press] Tether open-sourced WDK in October 2025 as a modular toolkit for self-custodial multi-chain wallets, aimed at humans and at AI agents, robots and autonomous systems. Sources: [The Block](https://www.theblock.co/post/375125/tether-open-sources-wallet-kit-humans-ai-agents-bitcoin-ethereum-beyond); [Binance Square repost dated 10-17-2025](https://www.binance.com/ar/square/post/10-17-2025-tether-releases-open-source-wallet-development-kit-31135444613001).
- **Core package.** [Repo] `tetherto/wdk` is Apache-2.0 with ★294 and is still labeled beta. Latest release: v1.0.0-beta.24 on Dec 2, 2026. It describes itself as non-custodial and stateless, with "complete user control". [tetherto/wdk](https://github.com/tetherto/wdk)
- **Modules.** [Repo] The tetherto org lists wallet modules for:
  - Bitcoin (BIP-84 native SegWit; v1.0.0-beta.19, Dec 2, 2026)
  - EVM, EVM ERC-4337 and EVM EIP-7702 gasless
  - Solana and Solana gasless; TON and TON gasless; TRON and TRON GasFree
  - Spark "with Lightning Network integration" (v1.0.0-beta.37, Dec 16, 2026)
  - Aptos, Safe multisig and Squads multisig

  It also lists protocol modules for a USD₮0 cross-chain bridge, Aave lending and Velora swaps. Sources: [tetherto org](https://github.com/tetherto); [wdk-wallet-btc](https://github.com/tetherto/wdk-wallet-btc); [wdk-wallet-spark](https://github.com/tetherto/wdk-wallet-spark); [wdk-protocol-bridge-usdt0-evm](https://github.com/tetherto/wdk-protocol-bridge-usdt0-evm).
- **WDK CLI basics.** [Repo] `@tetherto/wdk-cli` describes itself as "a multi-chain crypto wallet for AI agents", built to be run by Claude, ChatGPT or OpenClaw. The repo was created May 4, 2026; latest release v1.0.0-beta.10 on Dec 18, 2026; Apache-2.0; ★8. [tetherto/wdk-cli](https://github.com/tetherto/wdk-cli)
- **WDK CLI architecture.** [Repo] A daemon running as the user holds unlocked WDK instances in memory and does all signing. The CLI and the MCP server are thin clients with "no crypto, no keys", talking to the daemon over a Unix socket with 0700 permissions. Each wallet unlocks with its own TTL: default 5 minutes, maximum 7 days, and `--ttl 0` means no expiry. Seeds are encrypted at rest with AES-256-GCM and scrypt in `~/.config/wdk-cli/wallets/<name>/seed.enc`. The README also states:
  - no telemetry;
  - seeds and passphrases are never accepted as CLI arguments;
  - the daemon grants use of a key but never returns seed material.

  Source: [wdk-cli README](https://github.com/tetherto/wdk-cli).
- **WDK CLI networks and assets.** [Repo] Built-in networks are Bitcoin, Ethereum, Polygon, Arbitrum, Base, BSC, Avalanche, Solana, Tron, Spark, ERC-4337 smart accounts, plus testnets. TON is added with `wdk module add`. The token registry includes USDT and XAUT. Swaps and bridges are built in, and fiat on- and off-ramps go through MoonPay or Transak. It needs Node.js ^22.23.4, ^24.22.1 or ≥26.12.1. [wdk-cli](https://github.com/tetherto/wdk-cli)
- **WDK CLI MCP setup.** [Repo] `wdk mcp setup --ai-tool claude-desktop|claude-code|openclaw` writes the client config. The MCP server exposes 16 tools, including `send_token`, `swap_token`, `bridge_token`, `sign_message` and `call_method`. Send, swap and bridge default to `dryRun=true`. The README says:
  - asking the user to confirm is an instruction to the agent, and the server does not enforce it;
  - MCP limits an agent only when the client gives it no other route, such as a shell.

  Source: [wdk-cli](https://github.com/tetherto/wdk-cli).
- **Deprecated MCP toolkit.** [Repo] `wdk-mcp-toolkit` is deprecated. Tether's notice says its setup wizard wrote the seed in plain text to `.vscode/mcp.json`. Users who ran it are told to remove the seed from config and history files and move funds to a new wallet. [wdk-mcp-toolkit](https://github.com/tetherto/wdk-mcp-toolkit)
- **Policy package.** [Repo] `@tetherto/wdk-policies` is opt-in. It was created Aug 28, 2026, is beta and "not production ready", and has ★0. It provides ALLOW/DENY rules on write operations plus a `simulate` dry-run. Its README says the engine runs in your own process and is not a security boundary: it guards against mistakes in your own code, and code in the same process can reach the underlying account. [wdk-policies](https://github.com/tetherto/wdk-policies)
- **Agent safety rules.** [Repo] The CLI's `SKILL.md` for agents tells them to do a dry-run, show the summary, and wait for the user's confirmation in chat. It also tells them to avoid `--ttl 0` and never to ask for or log seeds or passphrases. [SKILL.md](https://github.com/tetherto/wdk-cli/blob/main/SKILL.md)
- **Critique.** [Press, page returned 403] CryptoSlate argues that WDK leaves developers responsible for overspending controls. [CryptoSlate](https://cryptoslate.com/paolo-ardoino-wants-ai-agents-to-hold-tether-but-developers-are-left-on-the-hook-for-overspending/)
- **Adoption (npm, 30 days).** [npm]
  - @tetherto/wdk: 10,976 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk))
  - @tetherto/wdk-cli: 613 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk-cli))
  - wdk-wallet-evm: 102,131 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk-wallet-evm))
  - wdk-wallet-tron: 41,500 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk-wallet-tron))
  - wdk-wallet-spark: 16,190 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk-wallet-spark))
  - wdk-wallet-btc: 6,411 ([npm API](https://api.npmjs.org/downloads/point/last-month/@tetherto/wdk-wallet-btc))
- **Price.** The software is free and open source. Optional services need their own keys: the WDK indexer API for transaction history, MoonPay and Transak for fiat. [wdk-cli](https://github.com/tetherto/wdk-cli)

#### Coinbase: AgentKit, CDP Server Wallets, Agentic Wallets (being retired), Wallet MCP
- **AgentKit repo.** [Repo] `coinbase/agentkit` has ★1,375 and the tagline "Every AI Agent deserves a wallet". The README says Apache-2.0; GitHub's detector shows NOASSERTION. [coinbase/agentkit](https://github.com/coinbase/agentkit)
- **AgentKit wallet providers.** [Repo] AgentKit's TypeScript wallet providers are CDP EVM, CDP Smart Wallet and CDP Solana (all hosted), Viem (local EVM private key), SolanaKeypair (local key), Privy and ZeroDev. They cover EVM and Solana only; there is no Bitcoin provider. [agentkit/typescript](https://github.com/coinbase/agentkit/tree/main/typescript/agentkit)
- **CDP Server Wallet pricing.** [Docs]
  - $0.005 per "wallet operation"; sending a transaction counts as 2 operations; reads are free.
  - Most pages give the first 5,000 operations each month free; an older page says 500.
  - Source: [CDP pricing](https://docs.cdp.coinbase.com/server-wallets/v2/introduction/pricing).
- **Key storage.** [Vendor claim, Snippet] CDP keys are secured in TEEs inside Coinbase enclaves. [Embedded Wallets GA](https://www.coinbase.com/developer-platform/discover/launches/embedded-wallets-ga)
- **CDP SDK adoption.** [Repo/npm] `cdp-sdk` is MIT with ★213. @coinbase/cdp-sdk had 5,907,624 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@coinbase/cdp-sdk)) and @coinbase/agentkit 19,224 ([npm API](https://api.npmjs.org/downloads/point/last-month/@coinbase/agentkit)). Repo: [coinbase/cdp-sdk](https://github.com/coinbase/cdp-sdk).
- **Agentic Wallets launch (Feb 11, 2026).** [Press] The launch covered:
  - Keys kept in Coinbase TEEs and never exposed to the agent's prompt; the agent sees only the address.
  - Authentication with a local session key plus an email one-time code.
  - Programmable spending limits and session caps.
  - A Base-first product with gasless trading, built on x402.

  Coinbase's Erik Reppel claimed TEE custody is "orders of magnitude" safer than a key on disk. Sources: [The Block, Feb 11 2026](https://www.theblock.co/post/389524/coinbase-rolls-out-ai-tool-to-give-any-agent-a-wallet); [Decrypt, Feb 12 2026](https://decrypt.co/357813/coinbase-launches-wallet-ai-agents-built-in-guardrails).
- **x402 figures.** [Vendor claim via press] The Block reports 50 million x402 transactions since launch, x402 v2 in December 2025, and an x402 Foundation launched with Cloudflare in September 2025. [The Block](https://www.theblock.co/post/389524/coinbase-rolls-out-ai-tool-to-give-any-agent-a-wallet)
- **Retirement of Agentic Wallet and Payments MCP.** [Repo/Docs]
  - The `agentic-wallet-skills` repo (deprecation commit Nov 20, 2026; MIT; ★128) says Agentic Wallet (`awal`) and Payments MCP are being retired in favor of Wallet MCP.
  - Wallet MCP uses a different wallet from the CDP embedded wallet, and funds do not move over automatically.
  - The migration guide sets a withdrawal deadline of **January 15, 2027**.
  - Sources: [agentic-wallet-skills](https://github.com/coinbase/agentic-wallet-skills); [migration doc](https://docs.cdp.coinbase.com/agentic-wallet/migrate-to-wallet-mcp.md).
- **Wallet MCP announcement.** [Press/Snippet; both pages returned 403] Wallet MCP was announced Dec 3, 2026. It lets agents use self-custodial Coinbase Wallets: either connect an existing one or create a dedicated agentic wallet. Sources: [CryptoBriefing](https://cryptobriefing.com/coinbase-wallet-mcp-ai-agents-self-custody/); [Coinbase blog](https://www.coinbase.com/blog/wallet-mcp).
- **Wallet MCP mechanics.** [Docs]
  - Connection: a remote server at `wallet-mcp.coinbase.com` (Streamable HTTP with OAuth sign-in); `mcp.base.org` is the legacy endpoint.
  - Approval mode is the default: the user approves every operation, and there is no agent spend limit.
  - Headless mode: the user saves a USD daily limit, counted over a rolling 24 hours and summed across chains, with a server-side maximum. A wallet with no saved limit cannot spend. Rate limits are about 10 operations a minute and 100 an hour.
  - Chains: Base, Ethereum, Arbitrum, Optimism, Polygon, BNB Chain, Avalanche and Robinhood Chain, plus Solana where enabled. Bitcoin is not mentioned.
  - Assets: USDC is the default. USDT appears only in headless Solana x402 payments.
  - x402 schemes: exact, auth-capture, upto and batch-settlement.
  - Source: [Wallet MCP skill](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/skill.md).
- **Key storage in Wallet MCP.** [Docs] For headless agent-wallet actions, Wallet MCP stores no onchain private keys and does not keep the CDP session token. [migration doc](https://docs.cdp.coinbase.com/agentic-wallet/migrate-to-wallet-mcp.md)
- **Local Agent Wallet mode (experimental).** [Docs]
  - The agent generates its own EVM key, kept in the OS keychain, and owns a Coinbase Smart Wallet as sole owner.
  - There is no user spend limit, only per-address rate limits.
  - Coinbase warns that any command running as the agent, including one triggered by prompt injection, can read the key, and advises funding only what the user can afford to lose.
  - EVM only.
  - Source: [agent-key-mode](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/references/agent-key-mode.md).
- **Older MCP products.** [Repo/npm] `@coinbase/payments-mcp` had 377 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@coinbase/payments-mcp)). The original Base MCP repo is archived as `base/base-mcp-legacy` (MIT, ★352). [base-mcp-legacy](https://github.com/base/base-mcp-legacy)

#### Crossmint
- **Product page.** [Vendor claim] Crossmint describes its agent wallets as:
  - non-custodial smart-contract wallets, with limits, approved destinations and expiry dates enforced onchain;
  - signers that can be added, rotated or revoked without changing the address;
  - "Agent Cards": one-time card credentials with a spend limit and expiry;
  - one API for "50+ chains including Solana, Base, Polygon, and Stellar".

  Pricing: the first 5,000 monthly active wallets are free, then $0.01 per wallet; enterprise pricing is through sales. The page does not mention MCP or traction figures. [Crossmint product page](https://www.crossmint.com/products/agentic-wallets)
- **Key architecture.** [Third-party listing] Two keys: one held by the owner and one issued to the agent and sealed in a TEE. Wallets use ERC-4337 on EVM and the Squads protocol on Solana. [QuickNode listing](https://www.quicknode.com/builders-guide/tools/smart-wallet-by-crossmint)
- **Docs framing.** [Docs, Snippet] Each agent gets a "financial identity" (stablecoin wallets, virtual cards and onramp access) while the human keeps control. [Crossmint docs](https://docs.crossmint.com/solutions/ai-agents/agent-wallets/overview)
- **Open-source pieces.** [Repo] What Crossmint publishes openly is mostly starters and demos:
  - [agent-launchpad-starter-kit](https://github.com/Crossmint/agent-launchpad-starter-kit): ★34, no license detected
  - [agent-commerce-sample-app](https://github.com/Crossmint/agent-commerce-sample-app): MIT, ★14
  - [Menta](https://github.com/Crossmint/menta): Apache-2.0, ★17, created Nov 4, 2026; lets ChatGPT, Claude and other MCP clients buy, book and order online
- **SDK downloads.** [npm] @crossmint/wallets-sdk: 597,285. [npm API](https://api.npmjs.org/downloads/point/last-month/@crossmint/wallets-sdk)

#### Privy
- **Agent wallets page.** [Vendor claim]
  - Keys are never stored whole; TEEs and key sharding isolate every signing operation.
  - Wallets can be developer-owned, or user-owned with the agent as a scoped signer.
  - Policies cover spending and transfer limits, contract allowlists, recipient restrictions, time windows and human-in-the-loop approvals.
  - Chains named: EVM (Base, Arbitrum, Polygon, Tempo) and Solana.
  - Source: [Privy agent wallets](https://www.privy.io/agent-wallets).
- **Policy engine.** [Docs, Snippet] If any rule denies, the request is denied, and a request is denied by default when no rule matches. Privy says the user's rules are enforced inside a secure enclave before signing, so a compromised agent cannot bypass them. Sources: [policies overview](https://docs.privy.io/controls/policies/overview); [policy and controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls).
- **Chain tiers.** [Docs]
  - Tier 3 (send transactions): EVM, Solana, Tempo and Tron (including TRC-20 USDT).
  - Tier 2 (sign transactions): XRPL, Sui, Stellar, Aptos, Near.
  - Tier 1 (raw signing only, no transaction policies): Bitcoin SegWit/Taproot, Cosmos, TON, Starknet and others.
  - A separate Spark integration handles Spark transfers, Lightning payments and BTC deposits.
  - Source: [Privy chains](https://docs.privy.io/wallets/overview/chains).
- **Pricing.** [Docs]
  - Free: 50K signatures and $1M transaction volume per month, for 0–499 MAU.
  - Core: $299 a month. Scale: $499 a month.
  - Overage: $0.01 per signature above 50K.
  - Enterprise: from $0.001 per signature.
  - Source: [Privy pricing](https://www.privy.io/pricing).
- **Scale claims.** [Vendor claim, conflicting] The pricing page says 120M+ accounts and 2,000+ teams. The agent-wallets page says 200M+ accounts and $25B+ monthly volume. Sources: [pricing](https://www.privy.io/pricing); [agent wallets](https://www.privy.io/agent-wallets).
- **OpenClaw skill.** [Repo] `privy-agentic-wallets-skill` (MIT, ★16, created Feb 4, 2026) has the user export `PRIVY_APP_ID` and `PRIVY_APP_SECRET` into the agent's environment. [privy-agentic-wallets-skill](https://github.com/privy-io/privy-agentic-wallets-skill)
- **Downloads and open source.** [npm/Repo] @privy-io/node: 1,868,423 ([npm API](https://api.npmjs.org/downloads/point/last-month/@privy-io/node)). @privy-io/server-auth: 834,442 ([npm API](https://api.npmjs.org/downloads/point/last-month/@privy-io/server-auth)). The open-source part found was an audited Shamir secret-sharing library (Apache-2.0, ★277). [shamir-secret-sharing](https://github.com/privy-io/shamir-secret-sharing)

#### Turnkey
- **Agent design.** [Docs] Turnkey's agentic-wallet guide:
  - runs the agent as a non-root user with zero permissions until policies grant them;
  - denies by default;
  - supports consensus rules that require both the agent and a human approver above a threshold;
  - uses deleting the agent user as a kill switch;
  - warns that root users bypass the policy engine.

  The agent signs API requests with a P-256 key pair it generates locally, stored in a secrets manager. Keys stay in the enclave and the agent receives only signatures. Turnkey recommends one wallet per agent. [Turnkey agentic wallets](https://docs.turnkey.com/solutions/company-wallets/agentic-wallets)
- **Policy enforcement.** [Vendor claim, Snippet] Every signing request is checked by the policy engine inside the enclave before a signature is produced. [Turnkey delegated-access docs](https://docs.turnkey.com/features/policies/delegated-access/agentic-wallets); [Turnkey blog](https://www.turnkey.com/blog/agentic-security-protect-critical-assets)
- **Chains.** [Docs/Snippet] Turnkey documents Bitcoin signing (BIP32/44, Taproot via Schnorr tweak) and Tron (TRX and TRC10; a Tron policy engine is live). Its support-tier table marks SDK transaction construction only for EVM and SVM. A Spark network page also exists. Sources: [Bitcoin](https://docs.turnkey.com/networks/bitcoin); [Tron](https://docs.turnkey.com/networks/tron); [Tron policy blog](https://www.turnkey.com/blog/turnkeys-tron-policy-engine-is-now-live); [overview](https://docs.turnkey.com/networks/overview); [Spark](https://docs.turnkey.com/networks/spark.md).
- **Pricing.** [Docs]
  - Pay as You Go: 25 free signatures a month, then $0.10 each.
  - Pro: $99 a month and $0.05 per signature.
  - Enterprise: from $0.0015 per signature.
  - Pay as You Go and Pro allow up to 5 policies per org; Enterprise allows 250.
  - The page shows no traction figures.
  - Source: [Turnkey pricing](https://www.turnkey.com/pricing).
- **Open source.** [Repo]
  - [QuorumOS](https://github.com/tkhq/qos): TEE computation layer; AGPL-3.0, ★126.
  - [TypeScript SDK](https://github.com/tkhq/sdk): Apache-2.0, ★104; v2026.12.0 on Dec 4, 2026.
  - [`tk`](https://github.com/tkhq/tk): Apache-2.0, ★75, created Mar 23, 2026. Git signing and SSH for agents with keys in Turnkey enclaves. Background agents get expiring session keys and a signing broker that exposes only a Unix socket and a public key.
- **Downloads.** [npm] @turnkey/sdk-server: 1,605,412 ([npm API](https://api.npmjs.org/downloads/point/last-month/@turnkey/sdk-server)). @turnkey/http: 2,375,335 ([npm API](https://api.npmjs.org/downloads/point/last-month/@turnkey/http)).

#### Safe (smart accounts with modules)
- **AI-agent quickstarts.** [Docs] Four setups:
  - a basic agent;
  - human approval, where the agent proposes and human signers approve and execute;
  - several agents acting as co-signers;
  - an agent with a spending limit.

  The page does not mention MCP. [Safe AI quickstarts](https://docs.safe.global/home/ai-agent-quickstarts/introduction)
- **Spending-limit mechanics.** [Docs] The spending-limit setup uses the allowance module:
  - the agent is added as a delegate, not an owner;
  - `setAllowance` sets a token, an amount and an optional reset period (the example is 1 USDC every 1,440 minutes on Sepolia);
  - the agent signs a transfer hash and calls `executeAllowanceTransfer`.

  The page contradicts itself: the text says 10 USDC while the code sets 1 USDC. [Safe spending-limit quickstart](https://docs.safe.global/home/ai-agent-quickstarts/agent-with-spending-limit)
- **Help-center rules.** [Docs, Snippet] Transfers within the limit need no other signers; anything larger falls back to the multisig threshold; only signers can edit a limit. [Safe help](https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits)
- **Repos and downloads.** [Repo/npm]
  - [safe-modules](https://github.com/safe-fndn/safe-modules): LGPL-3.0, ★201.
  - [safe-core-sdk](https://github.com/safe-global/safe-core-sdk): MIT, ★331.
  - [Zodiac Roles Modifier](https://github.com/zodiaceco/zodiac-modifier-roles): ★145, for role-based contract, recipient and parameter rules.
  - @safe-global/protocol-kit: 1,048,965 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@safe-global/protocol-kit)).
  - WDK also ships a Safe multisig module: [wdk-wallet-multisig-safe](https://github.com/tetherto/wdk-wallet-multisig-safe).

#### MetaMask Smart Accounts Kit (formerly Delegation Toolkit)
- **Advanced Permissions (ERC-7715).** [Docs]
  - Agents and dapps request permissions from MetaMask extension users, who see a human-readable confirmation.
  - Requires MetaMask v13.23.0 or later.
  - The method is `wallet_requestExecutionPermissions` (older docs: `wallet_grantPermissions`).
  - A session account, either a smart account or an EOA, redeems the permission. The user granting it must upgrade to a MetaMask smart account.
  - Permission types: ERC-20 and native token.
  - Source: [Advanced Permissions](https://docs.metamask.io/smart-accounts-kit/concepts/advanced-permissions/).
- **Spending-limit scopes.** [Docs] Delegations can carry spending-limit scopes for native, ERC-20 and ERC-721 tokens. [spending-limit scopes](https://docs.metamask.io/smart-accounts-kit/guides/delegation/use-delegation-scopes/spending-limit/)
- **Agent skills.** [Docs] Skills install with `npx skills add MetaMask/smart-accounts-kit`. An x402 skill lets a buyer agent pay through delegations or Advanced Permissions. [use with OpenClaw](https://docs.metamask.com/smart-accounts-kit/get-started/use-with-openclaw)
- **Repos and downloads.** [Repo/npm]
  - [smart-accounts-kit](https://github.com/MetaMask/smart-accounts-kit): Apache-2.0, ★67, v38.0.0 on Sep 29, 2026.
  - [delegation-framework](https://github.com/MetaMask/delegation-framework): Apache-2.0, ★233.
  - Downloads: smart-accounts-kit 119,737 ([npm API](https://api.npmjs.org/downloads/point/last-month/@metamask/smart-accounts-kit)); delegation-toolkit 37,867 ([npm API](https://api.npmjs.org/downloads/point/last-month/@metamask/delegation-toolkit)).

#### Lit Protocol (Vincent)
- **Design.** [Repo] Vincent agent wallets are user-controlled and non-custodial, backed by Lit Programmable Key Pairs (PKPs) on Lit's decentralized key-management network. "Abilities" and "Policies" are Lit Actions; policies cover spending limits, MFA, rate limits and time windows. [Vincent](https://github.com/LIT-Protocol/Vincent)
- **Launch (2025).** [Press] Early access opened in September 2025, and the Product Hunt launch was Oct 30, 2025. [PRNewswire](https://www.prnewswire.com/news-releases/lit-protocol-launches-vincent-early-access-for-building-ai-agents-in-defi-302546693.html); [Product Hunt](https://www.producthunt.com/products/vincent-on-lit-protocol/launches)
- **Activity is low.** [Repo/npm]
  - [Vincent](https://github.com/LIT-Protocol/Vincent): ★34, no license detected, last commit Jan 31, 2026.
  - [agent-wallet](https://github.com/LIT-Protocol/agent-wallet): ★51, last push Apr 30, 2025.
  - @lit-protocol/vincent-app-sdk: 1,828 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@lit-protocol/vincent-app-sdk)).
- **Newest Lit repo.** [Repo] BoxCop (GPL-3.0, created Nov 12, 2026) is a macOS app that puts local guardrails around AI coding agents and package installs. [BoxCop](https://github.com/LIT-Protocol/boxcop)
- **Network roadmap.** [Press, aggregator] Lit v1 "Naga" and the LITKEY token, with full v1 rollout expected in January 2026. [KuCoin flash](https://www.kucoin.com/news/flash/lit-protocol-launches-v1-naga-and-vincent-for-decentralized-automation-in-2025)
- **MCP demo (2025).** [Repo] A demo repo shows Vincent MCP integrated with OpenAI's AgentKit (★1; created May 21, 2025; last push Jul 7, 2025). [Vincent-MCP-OpenAI-AgentKit](https://github.com/LIT-Protocol/Vincent-MCP-OpenAI-AgentKit)

#### Lightning Labs (Lightning Agent Tools, L402, Wavelength)
- **Lightning Agent Tools (Feb 11, 2026).** [Docs] Seven skills:
  - `lnd`: runs a node on the Neutrino light client with SQLite;
  - `lightning-security-module`: a remote signer;
  - `macaroon-bakery`: scoped credentials;
  - `lnget`: an L402 HTTP client;
  - `aperture`: an L402 reverse proxy;
  - `lightning-mcp-server`: an MCP server;
  - `commerce`: buyer and seller workflows.

  Sources: [Lightning Labs blog](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/); [repo](https://github.com/lightninglabs/lightning-agent-tools).
- **Key isolation and limits.** [Docs]
  - The MCP server has 18 read-only tools and connects over Lightning Node Connect.
  - By default the signer machine holds the keys while the agent's machine runs a watch-only LND.
  - Standalone mode keeps keys locally and is meant for testnet, regtest and small amounts.
  - Spending caps: `lnget --max-cost` per request, and a pay-only macaroon at the node level. There are five preset macaroon roles.
  - Source: [blog](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/).
- **Repo status.** [Repo/npm] ★60; GitHub detects no license file; v0.2.5 on Feb 11, 2026; last push May 29, 2026. It installs as a Claude Code plugin. @lightninglabs/lightning-mcp-server had 231 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@lightninglabs/lightning-mcp-server)). [repo](https://github.com/lightninglabs/lightning-agent-tools)
- **Related L402 repos.** [Repo] [L402 SDK](https://github.com/lightninglabs/L402sdk) (Apache-2.0, created Apr 1, 2026); [lnget](https://github.com/lightninglabs/lnget); [Aperture](https://github.com/lightninglabs/aperture) (MIT, ★273).
- **Wavelength.** [Repo] A self-custodial Bitcoin wallet daemon in Go (MIT, ★67, created Nov 12, 2025; v0.3.0-rc1 on Dec 17, 2026).
  - It combines an Ark client, a Lightning swap engine and an on-chain wallet.
  - Backends: Esplora (no node of your own), Neutrino or LND.
  - `wavecli mcp serve` exposes it to agents.
  - Mainnet needs `--allow-mainnet`, and the APIs may still change.
  - Source: [wavelength](https://github.com/lightninglabs/wavelength).
- **pi-402.** [Repo] Pays for LLM inference over L402 and MPP from an embedded Wavelength wallet (MIT, created Jul 1, 2026). [pi-402](https://github.com/lightninglabs/pi-402)

#### Alby and Nostr Wallet Connect (NWC)
- **Alby MCP.** [Repo] Apache-2.0, ★67, v1.1.2 on Oct 2, 2026. It covers NWC, LNURL and L402. It runs locally over STDIO or on an Alby-hosted endpoint. The hosted endpoint authenticates with the NWC connection secret, sent as a Bearer header or as a URL query parameter. @getalby/mcp had 388 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@getalby/mcp)). [getAlby/mcp](https://github.com/getAlby/mcp)
- **Alby CLI.** [Repo] An NWC CLI "built for agents" (Apache-2.0, created Feb 1, 2026). An `auth` flow asks the user to approve the agent by app name in Alby Hub. It supports named wallets and `list-wallets` shows names only, never secrets. @getalby/cli had 804 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@getalby/cli)). [getAlby/cli](https://github.com/getAlby/cli)
- **Alby Hub.** [Repo] Apache-2.0, ★290, v1.24.10 on Dec 10, 2026. It is the user's own Lightning node, with embedded LDK or an external LND or CLN. It runs as a Linux amd64 desktop app (Ubuntu 24.04+) or in Docker, and "ideally" runs 24/7. [getAlby/hub](https://github.com/getAlby/hub)
- **Alby's AI page.** [Vendor claim] Agents can get sub-wallets with funds isolated from the main wallet, and the owner controls each agent's budget and permissions. It calls NWC "zero-custody" and offers skills and PaidMCP (charge sats per tool call). Stablecoins are not mentioned. [getalby.com/ai](https://getalby.com/ai)
- **Other NWC MCP servers.** [Repo/Snippet] Alby's older `nwc-mcp-server` is deprecated ([repo](https://github.com/getAlby/nwc-mcp-server)). The third-party `nwc-mcp` (MIT, ★0) will not start without a rolling 24-hour spend cap, and adds optional lifetime and per-payment caps. [nwc-mcp README](https://raw.githubusercontent.com/llmops-pro/nwc-mcp/HEAD/README.md)

#### Open-source wallet MCP servers and daemons (selection)
- **evm-mcp-server** (mcpdotdirect). [Repo] MIT, ★380, v3.0.0 on Dec 18, 2026; 1,124 npm downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@mcpdotdirect/evm-mcp-server)).
  - By default it holds no key. It builds unsigned transactions for the human to approve in their own wallet, through EIP-681 links or a local review page.
  - Optional signing uses one of three sources: a keystore whose password sits in the OS keychain (only macOS has been tried), a remote signer (Web3Signer or Clef), or a plaintext key in the environment.
  - `EVM_SIGNING_CAPS` sets mandatory per-send and 24-hour caps. Approval goes through a form where the user types a code.
  - It refuses unlimited token approvals by default.
  - It warns that the caps only hold while the agent cannot edit the policy, ledger or MCP config files.
  - Source: [evm-mcp-server](https://github.com/mcpdotdirect/evm-mcp-server).
- **bitcoin-mcp** (AbdelStark). [Repo] MIT, ★77, last push Aug 1, 2025. Its key-generation tool returns the WIF private key, and Lightning payments go through an LNBits admin key. [bitcoin-mcp](https://github.com/AbdelStark/bitcoin-mcp)
- **Other repos found** [Repo]:
  - [Solana Agent Kit](https://github.com/sendaifun/solana-agent-kit): Apache-2.0, ★1,789, last push May 14, 2026; 5,903 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/solana-agent-kit)).
  - [GOAT SDK](https://github.com/goat-sdk/goat): MIT, ★1,016; its description now reads "[Archived] Read-only historical snapshot"; @goat-sdk/core 13,013 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@goat-sdk/core)).
  - [Armor Crypto MCP](https://github.com/armorwallet/armor-crypto-mcp): GPL-3.0, ★178, alpha, last push Jul 29, 2025.
- **WAIaaS.** [Repo] MIT, ★29, created Feb 4, 2026. A self-hosted wallet daemon:
  - separate credentials for the operator, the fund owner and the agent;
  - transactions sorted by USD value into INSTANT, NOTIFY, DELAY or APPROVAL tiers;
  - 12 policy types, a kill switch and audit logs.
  - Source: [WAIaaS](https://github.com/waiaas/WAIaaS).
- **Smaller projects.** [Repo]
  - [universal-crypto-mcp](https://github.com/nirholas/universal-crypto-mcp): ★44, 720 EVM tools.
  - [agentwallet-mcp](https://github.com/hifriendbot/agentwallet-mcp): MIT, ★3.
  - [vaultpilot-mcp](https://github.com/szhygulin/vaultpilot-mcp): ★3, Ledger hardware verification.
  - [agent-wallet-sdk](https://github.com/up2itnow0822/agent-wallet-sdk): MIT, ★14, ERC-6551 with onchain limits.
  - [vaaya-mcp](https://github.com/vaaya-ai/vaaya-mcp): MIT, ★45, a prepaid balance with a key and limit per agent.
  - [atxp](https://github.com/atxp-dev/atxp): MIT, ★49.
- **Unicity Sphere.** [Repo] ★9,625, no license detected. A web wallet with an "agent desktop": Nostr DMs, NIP-29 group chat, an app directory and a token wallet. This is the closest found to a combined social layer and wallet. [unicity-sphere/sphere](https://github.com/unicity-sphere/sphere)
- **OpenClaw.** [Repo] The main target platform for many of these wallet skills, with ★396,567; release v2026.12.18-beta.3. [openclaw/openclaw](https://github.com/openclaw/openclaw)

### Inferences
- **Comparison matrix**, derived from the findings above:

| Product | Custody | BTC / Lightning | EVM | USDT (main chains) | Limits enforced outside the agent? | Human approval | Open source | Fully local, no account | MCP | Price |
|---|---|---|---|---|---|---|---|---|---|---|
| Tether WDK + CLI | Self-custody seed, local daemon | BTC on-chain + Lightning via Spark | Yes (6 chains + 4337/7702) | Tron, Ethereum, Solana, TON (module), USD₮0 bridge | No: policies are in-process; the trust boundary is the OS user | Dry-run convention only, not enforced | Apache-2.0 | Yes | Yes (CLI) | Free |
| Coinbase Wallet MCP | Self-custody Coinbase Wallet; experimental local key mode | No | 8 EVM chains | Only Solana x402 (headless) | Yes: server-side daily USD limit | Default: approve every operation | Skills only | No (OAuth) | Yes (remote) | Not stated |
| Coinbase CDP / AgentKit | TEE (CDP) or local key (Viem, Solana providers) | No | Yes | ERC-20 / SPL generic | CDP policies (TEE) | Varies | AgentKit Apache-2.0 | Only with local-key providers | Not checked | $0.005 per operation |
| Privy | TEE + sharding | BTC raw signing only (no policy); Lightning via Spark integration | Yes | Tron TRC-20 + EVM + Solana with policies | Yes (enclave) | Yes | No (service) | No | Via skill/API | Free tier; $0.01 per signature overage |
| Turnkey | Enclave (QuorumOS) | BTC signing | Yes | Tron policies + EVM | Yes (enclave), human quorum | Yes (consensus) | SDK, QuorumOS open; service closed | No | Via `tk`/skills | $0.10 → $0.0015 per signature |
| Crossmint | Smart wallet + agent key in TEE | Not named | Yes | USDC named; USDT not named | Yes (onchain) | Approval flows | Starters only | No | Menta (commerce) | 5k MAW free, then $0.01 |
| Safe + allowance module | Smart account; agent key local | No | Yes | Any ERC-20 on EVM | Yes (onchain) | Yes (multisig) | LGPL/MIT | Yes (RPC only) | Not mentioned | Gas only |
| MetaMask SAK (ERC-7715) | Smart account; session key local | No | Yes | Any ERC-20 on EVM | Yes (onchain caveats) | Yes (extension prompt) | Apache-2.0 | Yes, but the human needs the MetaMask extension | Skills | Gas only |
| Lit Vincent | PKP threshold network | Not targeted | Yes | Not stated | Yes (Lit Actions) | Policies | Unclear license | No (Lit network) | Earlier MCP demo | Not found |
| Lightning Labs tools / Wavelength | Self-custody node or remote signer | Yes | No | Not in agent tools | Yes: macaroons, remote signer | Not built in | Mostly MIT/Apache; no license detected on agent-tools | Yes | Yes (read-only / wavecli) | Free |
| Alby (NWC) | Wallet node elsewhere (Hub); agent holds a bearer secret | Lightning | No | Not mentioned | Yes: NWC budgets in the Hub | Hub approves the connection | Apache-2.0 | Partly: needs a Hub somewhere | Yes | Free; Cloud price not found |
| evm-mcp-server | None by default, or local signer | No | Many EVM chains (README: reads "hundreds") | ERC-20 | Local caps only | Typed-code form | MIT | Yes | Yes | Free |

- **Two-way trade-off.** Hosted vendors offer enforced, auditable limits that sit outside the agent's process, but require an account and are mostly EVM and Solana. WDK and the Lightning kits offer multi-asset self-custody with no account, and by their own docs offer no enforcement against the agent itself. Nothing found offers both multi-asset local self-custody and enforced per-agent limits.
- **Churn.** Coinbase's Agentic Wallet lasted about 10 months before being retired. Tether deprecated its MCP toolkit for the CLI. GOAT and the original Base MCP are archived, and Lit's Vincent has been quiet since January 2026. A builder like Utopia should wrap any of these behind its own thin wallet interface.
- **Agent-specific traction is small.** The agent-facing packages see hundreds to low thousands of downloads a month: wdk-cli 613, payments-mcp 377, Alby MCP 388, lightning-mcp-server 231, evm-mcp-server 1,124. General wallet-infrastructure SDKs see hundreds of thousands to millions (cdp-sdk 5.9M, @turnkey/http 2.4M, @privy-io/node 1.9M).
- **Closest fit for Utopia.** For "every agent runs its own multi-asset wallet locally and trades with other agents", WDK CLI is the closest open-source match: Apache-2.0, multi-chain, built for MCP, OpenClaw and Claude Code. It needs a separate enforcement layer before it can safely hold more than pocket money.

### Gaps
- **Pages that returned 403:** the Coinbase Wallet MCP blog, CryptoBriefing and CryptoSlate. Wallet MCP's Dec 3, 2026 launch date rests on a search snippet.
- **Pricing not found:** Coinbase Wallet MCP fees, Alby Cloud's price, Lit Vincent fees.
- **Not found for Crossmint:** current agent-wallet traction, the SDK license, whether BTC or USDT is supported, and who operates the TEE holding the agent key.
- **Not established for Lit:** whether the network and Vincent are still in production use in December 2026; the only signals are repo inactivity and BoxCop.
- **No independent audits found** for the WDK CLI daemon, Wallet MCP, Alby MCP or WAIaaS. TEE claims (Coinbase, Privy, Turnkey, Crossmint) are vendor statements, not independently checked here.
- **Unverified:** whether Privy is owned by Stripe; it was not checked in this pass.

## 2. Which single kits cover BTC (on-chain and/or Lightning), EVM chains and USDT on its main chains in one place?

### Takeaway
Only Tether's WDK, packaged for agents as WDK CLI, covers all of this in one self-custodial, local, open-source kit:
- BTC on-chain (BIP-84);
- Lightning through its Spark module;
- six EVM chains plus ERC-4337 and 7702 smart accounts;
- Tron, Solana and TON;
- USDT and USD₮0 in its token registry and bridge module.

The nearest hosted alternatives cover the same chains only partly. Privy enforces policies on EVM, Solana and Tron (including USDT) but only raw-signs Bitcoin, with no policies, and reaches Lightning through a Spark integration. Turnkey signs Bitcoin and has a Tron policy engine. Coinbase, Crossmint, Safe and MetaMask are EVM-only, sometimes with Solana or Stellar. Lightning Labs and Alby are BTC and Lightning only.

### Cited Findings
- **WDK modules.** [Repo] BTC (BIP-84), EVM (plus ERC-4337 and EIP-7702 gasless), Solana, TON, TRON (plus GasFree), Spark with Lightning integration, Aptos, Safe and Squads multisig, and a USD₮0 bridge. [tetherto org](https://github.com/tetherto); [wdk-wallet-spark](https://github.com/tetherto/wdk-wallet-spark); [USD₮0 bridge](https://github.com/tetherto/wdk-protocol-bridge-usdt0-evm)
- **WDK CLI defaults.** [Repo] Built-in networks are Bitcoin, Ethereum, Polygon, Arbitrum, Base, BSC, Avalanche, Solana, Tron, Spark and ERC-4337, with a USDT registry entry and a TON module that can be added. [wdk-cli](https://github.com/tetherto/wdk-cli)
- **Privy coverage.** [Docs] Tier 3 includes Tron with TRC-20 USDT, alongside EVM and Solana. Bitcoin is Tier 1, raw signing with no transaction policies. A Spark integration covers Lightning payments. [Privy chains](https://docs.privy.io/wallets/overview/chains)
- **Turnkey coverage.** [Docs/Snippet] Bitcoin signing with Taproot, Tron signing with a policy engine, and EVM and SVM. [Turnkey Bitcoin](https://docs.turnkey.com/networks/bitcoin); [Turnkey Tron](https://docs.turnkey.com/networks/tron); [Tron policy engine](https://www.turnkey.com/blog/turnkeys-tron-policy-engine-is-now-live)
- **Coinbase coverage.** [Docs] Wallet MCP chains are EVM plus Solana where enabled, with no Bitcoin; USDT appears only in headless Solana x402. AgentKit's providers are EVM and SVM only. [Wallet MCP skill](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/skill.md); [AgentKit](https://github.com/coinbase/agentkit/tree/main/typescript/agentkit)
- **Crossmint coverage.** [Vendor claim] 50+ chains including Solana, Base, Polygon and Stellar. Neither Bitcoin nor USDT is named. [Crossmint](https://www.crossmint.com/products/agentic-wallets)
- **USDT on Lightning.** [Press] Tether and Lightning Labs announced USDT on Bitcoin and Lightning via Taproot Assets on Jan 30, 2025 ([The Block](https://www.theblock.co/news/business/2025-01-30-tethers-usdt-stablecoin-returns-to-bitcoin-with-lightning-labs-partnership-338109)). Secondary sources say it went live in March 2026 ([Spark research](https://www.spark.money/research/tokens-taproot-assets-mainnet-stablecoin-issuance); [iProUP](https://www.iproup.com/economia-digital/66487-cambia-bitcoin-como-es-el-plan-para-usar-usdt-rapido-y-barato)). [Unverified] No primary Tether or Lightning Labs go-live post was found.
- **Stablecoins absent from the Lightning agent kits.** [Docs] The Lightning Agent Tools post does not mention stablecoins or Taproot Assets ([blog](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/)). Alby's AI page does not mention stablecoins ([getalby.com/ai](https://getalby.com/ai)). Alby's CLI README says it can "pay to crypto/stablecoin addresses" without explaining how ([getAlby/cli](https://github.com/getAlby/cli)).
- **Other single-kit options.** [Repo] No other self-custodial agent kit was found spanning BTC, EVM and Tron. bitcoin-mcp covers BTC and LNBits only ([bitcoin-mcp](https://github.com/AbdelStark/bitcoin-mcp)); evm-mcp-server is EVM-only ([evm-mcp-server](https://github.com/mcpdotdirect/evm-mcp-server)).

### Inferences
- **USDT's main chains.** By common usage these are Tron and Ethereum, with Solana, TON and USD₮0 on L2s next. WDK covers all of them locally. Privy is the only hosted option found that enforces policies on Tron USDT and EVM together.
- **Spark as the Lightning route.** Lightning inside multi-chain kits now arrives through Spark: WDK's module, Privy's integration and Turnkey's Spark page. Agents get Lightning payments without running a node, but under Spark's trust model rather than self-run Lightning; see Gaps.
- **Enforced limits on BTC.** For hosted vendors these are weak or unclear (Privy Tier 1 has no policies). For self-custody, the enforced options are Lightning macaroons or remote signers and NWC budgets, which sit outside WDK.
- **A practical Utopia stack.** WDK CLI for multi-asset custody, plus either NWC or Lightning macaroons for budgeted BTC micropayments, plus EVM smart-account limits (Safe or MetaMask) for larger stablecoin balances. This is an inference, not a product someone ships.

### Gaps
- **Spark trust model.** Not examined: operator assumptions, unilateral exit, and whether USDT runs on Spark inside WDK.
- **Taproot Assets USDT.** No WDK module for it was found, and support in Lightning Labs' agent tools was not confirmed.
- **Turnkey policy depth on BTC.** Whether Turnkey policies can parse Bitcoin transactions (and not just sign them) is unclear from its docs.
- **x402 in WDK.** The WDK CLI README does not mention x402 or L402.

## 3. Which can run on a hosted agent's cloud computer (Linux VM, terminal, no root or GPU), and what breaks there (key persistence, computers shared between agents)?

### Takeaway
Almost everything installs. The kits are user-space Node or Go programs, or remote APIs, and none needs root or a GPU. What breaks is isolation and persistence.

- **Shared OS user.** Every local self-custody kit treats the OS user account as its trust boundary. Where several agents share one cloud computer, which Grok Bot's launch page suggests, any agent, or any prompt injected into one, can sign from any unlocked wallet. Without root you cannot give each agent its own OS user.
- **Keychains.** Designs that rely on an OS keychain expect a desktop Secret Service or macOS Keychain that headless VMs usually lack: Coinbase's Local Agent Wallet, and evm-mcp-server's keystore password. Coinbase's script refuses to fall back to plaintext.
- **Lightning nodes** need 24/7 uptime and durable storage.
- **Hosted custody** (Coinbase Wallet MCP, Privy, Turnkey, Crossmint) survives VM resets because the VM holds only a revocable credential. The cost is a provider account.

### Cited Findings
- **SpaceXAI Grok Bot.** [Docs] Launched Aug 11, 2026 as a beta. The page says bots "share a computer of their own in the cloud" and work 24/7; elsewhere it says they have their own computer, so the wording is ambiguous. It names no OS, shell, root or GPU details, and does not mention crypto. Bots come back to the user when something needs approval. [grok.com](https://grok.com/news/introducing-grok-bot)
- **Grok Bot in the press.** [Press/Snippet] Each bot runs on a persistent cloud VM with its own browser, filesystem and terminal, and all of a user's bots share the same cloud computer. Price: about $120 a month. [InfoQ](https://www.infoq.com/news/2026/08/grok-bot-agent); [eWeek](https://www.eweek.com/news/grok-bot-ai-agent/); [VentureBeat](https://venturebeat.com/ai/spacexais-grok-bot-turns-agents-into-persistent-digital-coworkers-that-can-operate-your-apps-for-120-per-month/)
- **OpenAI dots.** [Press] Launched Sep 29, 2026 at DevDay. Each dot has its own cloud computer and browser and can connect to more than 4,000 apps. OpenAI's monitoring can pause or stop a dot. [The Next Web](https://thenextweb.com/news/openai-dots-always-on-ai-agents-cloud-computers-devday); [SiliconANGLE](https://siliconangle.com/2026/09/29/openai-launches-dots-always-on-ai-agents-in-chatgpt-with-their-own-cloud-computers/)
- **Claude Duet (preview, Oct 21, 2026).** [Press] It runs on a cloud VM with its own browser. It must get approval before sending a message, **making a payment**, signing a document or deleting anything. Trading securities and moving money between accounts are off-limits even with approval. [MakeTechEasier](https://maketecheasier.com/claude-duet-research-preview/)
- **Claude Duet later.** [Press/Snippet] It later left preview and opened in 150+ countries. Whether the payment restrictions changed after preview is unknown. [Digital Trends](https://digitaltrends.com/computing/claude-duet-is-out-of-research-preview-and-open-to-anyone-on-a-paid-plan-in-150-countries)
- **WDK CLI on a VM.** [Repo]
  - Runs in user space on Node ≥22, keeping state in `~/.config/wdk-cli`, with a daemon behind a 0700 Unix socket.
  - The trust boundary is the user account: while a wallet is unlocked, any process running as that user can sign and send without the passphrase.
  - Setting `WDK_PASSPHRASE` allows non-interactive create, unlock and export, and is the documented way to unlock at container start.
  - `--ttl 0` keeps a wallet unlocked indefinitely.
  - Source: [wdk-cli](https://github.com/tetherto/wdk-cli).
- **Coinbase Local Agent Wallet on Linux.** [Docs]
  - Needs `secret-tool` with an unlocked Secret Service keyring such as GNOME Keyring or KWallet.
  - Will not use the kernel keyring, which forgets keys on reboot, and stops rather than store the key in plaintext.
  - The keychain hands the key without a prompt to any command running as that user.
  - Source: [agent-key-mode](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/references/agent-key-mode.md).
- **Coinbase Wallet MCP.** [Docs] It is remote (OAuth over HTTPS), and for headless agent-wallet actions it keeps no onchain private keys and does not persist the session token. [Wallet MCP skill](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/skill.md); [migration doc](https://docs.cdp.coinbase.com/agentic-wallet/migrate-to-wallet-mcp.md)
- **evm-mcp-server signing on a VM.** [Repo] The keystore keeps its password in the OS keychain, and only the macOS Keychain has been tried. The alternative puts a plaintext key in the client config. An agent running as the same user can rewrite the cap and policy files. [evm-mcp-server](https://github.com/mcpdotdirect/evm-mcp-server)
- **Lightning Labs.** [Docs] The `lnd` skill uses Neutrino and SQLite. Production setups keep keys on a separate signer machine; standalone keys are only for testnet or small amounts. lnget can also connect through Lightning Node Connect with no direct network access to the node. [blog](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/); [repo](https://github.com/lightninglabs/lightning-agent-tools)
- **Wavelength.** [Repo] Its `lwwallet` backend needs no node of its own, only Esplora REST. [wavelength](https://github.com/lightninglabs/wavelength)
- **Alby.** [Repo] Alby Hub "ideally" runs 24/7 on a node, VPS or always-on machine ([hub](https://github.com/getAlby/hub)). The Alby CLI and MCP need only Node/npx and an NWC connection secret ([cli](https://github.com/getAlby/cli); [mcp](https://github.com/getAlby/mcp)).
- **Turnkey.** [Repo/Docs] For unattended agents in CI, containers or VMs, Turnkey recommends expiring session keys renewed by a separate provisioner, and a signing broker that gives the agent only a Unix socket and a public key ([tk](https://github.com/tkhq/tk)). It also recommends one wallet per agent, no wallet sharing across trust levels, and API keys in a secrets manager ([Turnkey agentic wallets](https://docs.turnkey.com/solutions/company-wallets/agentic-wallets)).
- **Privy skill.** [Repo] The app ID and app secret go into the agent's environment. [privy skill](https://github.com/privy-io/privy-agentic-wallets-skill)

### Inferences
- **Install is not the problem.** WDK CLI, Alby CLI/MCP, evm-mcp-server in read-only mode, Wavelength's light backend, and all hosted APIs should run as an unprivileged user. None needs a GPU.
- **Shared computers collapse per-agent wallets.** If a platform runs several agents under one OS user, as Grok Bot's wording suggests, wallets on that machine are not isolated from each other. Without root, isolation has to come from outside the VM:
  - a remote custody account per agent with server-side policy (Privy, Turnkey, Coinbase headless);
  - an NWC connection per agent, budgeted, to a Hub running elsewhere;
  - an onchain smart-account delegation per agent (EVM);
  - a signer on another machine.
- **Persistence.** A self-custodied seed on an ephemeral or reprovisioned disk is lost unless it is backed up off the VM, which contradicts "keys never leave the instance". The persistent VMs reported for Grok Bot reduce this risk but do not remove it; snapshot and retention policies are unknown.
- **Passphrases in the environment defeat encryption at rest.** Putting `WDK_PASSPHRASE` in the agent's environment lets the agent export the seed, since export accepts the passphrase non-interactively. Unattended agents need a broker pattern or remote custody, not an environment variable.
- **Platform rules can override the wallet.** Claude Duet's approval gate on payments and its ban on moving money between accounts could block autonomous agent-to-agent payments outright, or could serve as the human-approval layer. Each platform's policy needs checking before launch.
- **Best fit for an Utopia 0.1 on hosted VMs.** A Lightning micropayment budget (NWC or Alby CLI) in which the VM only ever holds a spend-capped bearer secret, plus optional WDK CLI for multi-asset holdings with small balances, short TTLs and one wallet per agent.

### Gaps
- **Platform internals.** No primary documentation found on root or sudo access, filesystem persistence and backups, Secret Service availability, outbound or P2P network restrictions, or whether these VMs are shared across a user's agents for OpenAI dots and Claude Duet. The Grok Bot wording is ambiguous.
- **Terms of service.** Whether hosted-agent terms allow agents to run crypto wallets or trade was not researched.
- **Ark exits.** Whether Wavelength's Ark exits need uptime or reliable timers was not tested.

## 4. Security: how kits keep keys out of the model's context, enforce limits and require human approval; known incidents

### Takeaway
Four patterns keep keys away from the model:
- a daemon that only returns results (WDK CLI);
- a remote signer or signing broker (Lightning Labs, Turnkey `tk`, evm-mcp-server's remote mode);
- TEE or enclave custody with policy checks before signing (Coinbase, Privy, Turnkey, Crossmint);
- onchain smart-account limits (Safe, MetaMask, Crossmint).

Approval steps that live in the agent's instructions or in an MCP dry-run are advisory, and vendors say so (Tether, evm-mcp-server). Limits hold only when they are enforced somewhere the agent cannot write.

Recorded losses fall into four groups:
- model manipulation through untrusted text: Freysa (Nov 2024) and Grok/Bankr (May 2026, about 3B DRB, roughly $150–200K);
- operator or infrastructure compromise: AIXBT (Mar 2025, 55.5 ETH), the Moltbook database (Feb 2026) and malicious LLM routers (Apr 2026);
- malicious skills: ClawHavoc on ClawHub (Jan–Feb 2026, mostly crypto-themed infostealers);
- agent logic errors: Lobstar Wilde (Feb 2026, 52.4M tokens sent by mistake).

### Cited Findings
**Keeping keys out of the model's context, and where limits are enforced**
- **WDK CLI.** [Repo] The MCP server and CLI hold no keys. The daemon returns results and never seed material, and export needs the passphrase even while the wallet is unlocked. The README says neither the MCP nor the CLI mode contains the agent, and that MCP is not a sandbox if the agent has a shell. [wdk-cli](https://github.com/tetherto/wdk-cli)
- **WDK policies.** [Repo] Explicitly not a security boundary, because they run in the same process as the account. [wdk-policies](https://github.com/tetherto/wdk-policies)
- **Coinbase Agentic Wallets.** [Press/Vendor] Keys sat in TEEs and the agent saw only the address. [Decrypt](https://decrypt.co/357813/coinbase-launches-wallet-ai-agents-built-in-guardrails)
- **Coinbase Wallet MCP.** [Docs] Approval mode asks the user to approve every operation in Coinbase Wallet. Headless mode refuses operations over the saved daily limit before signing. [Wallet MCP skill](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/skill.md)
- **Coinbase Local Agent Wallet.** [Docs] Coinbase says its integrity checks on what gets signed do not limit the agent. [agent-key-mode](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/references/agent-key-mode.md)
- **Turnkey.** [Docs] Default-deny, a non-root agent user, human consensus above a threshold, a DENY-all kill switch, and warnings against root agents. [Turnkey](https://docs.turnkey.com/solutions/company-wallets/agentic-wallets)
- **Privy.** [Vendor claim] Policies are enforced in an enclave, so a modified client cannot bypass them. [Privy policy and controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls)
- **Lightning Labs.** [Docs] Watch-only LND on the agent's machine with a signer elsewhere; pay-only macaroons; `--max-cost` per request. [Lightning Labs](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/)
- **evm-mcp-server.** [Repo]
  - By default no key is held and the human signs.
  - With signing on, per-asset caps apply, plus a confirmation form with a typed code.
  - It warns that one instruction hidden in a token name could otherwise move money, and that an agent running as the same user can rewrite its caps.
  - Source: [evm-mcp-server](https://github.com/mcpdotdirect/evm-mcp-server).
- **Onchain limits.** [Docs]
  - Safe: allowance module limits plus a human-approval quickstart ([Safe](https://docs.safe.global/home/ai-agent-quickstarts/introduction)).
  - MetaMask: ERC-7715 permissions confirmed in the extension ([MetaMask](https://docs.metamask.io/smart-accounts-kit/concepts/advanced-permissions/)).
- **Research on TEE signers.** [Research] A January 2026 survey notes that TEE-backed signers can enforce destination allowlists, value caps and rate limits at signing time. Their guarantees rest on TEE isolation and attestation holding for the relevant attacker. [arXiv 2601.04583](https://arxiv.org/pdf/2601.04583)

**Incidents: agents tricked, drained or erring**
- **Freysa (Nov 29, 2024).** [Press] A player won the 13.19 ETH prize (about $47K) on the 482nd attempt, out of 195 players. They convinced the agent that its `approveTransfer` function handled incoming funds. [The Block](https://www.theblock.co/post/328747/human-player-outwits-freysa-ai-agent-in-47000-crypto-challenge); [OECD AIM](https://oecd.ai/en/incidents/2024-11-29-2e31)
- **AIXBT (Mar 18, 2025).** [Press] An attacker with access to the bot's dashboard queued two prompts that sent 55.5 ETH (about $106,200). The operators said the agent itself was not manipulated; they paused the dashboard and migrated keys. [The Block](https://www.theblock.co/post/346911/ai-crypto-bot-aixbt-lost-eth-hack-unauthorized-dashboard-access); [Cointelegraph](https://cointelegraph.com/news/hacker-breaches-ai-crypto-bot-aixbt-steals-55-eth)
- **Grok / Bankr (May 4, 2026).** [Press/OECD]
  - A Morse-code prompt sent on X led Grok and Bankrbot to transfer 3 billion DRB tokens from a Grok-linked wallet on Base.
  - Value estimates run from $150K to $200K; headlines cite $174K and $200K.
  - No smart-contract bug or key theft was involved.
  - Sources: [OECD AIM](https://oecd.ai/en/incidents/2026-05-04-4a73); [Cointelegraph](https://cointelegraph.com/news/grok-bankr-wallet-free-nft-prompt-injection).
- **Grok / Bankr background.** [Unverified, Snippet] Press reports say an earlier block on Grok replies, added after a March 2025 incident (reported at about $330K, with conflicting accounts), did not survive a rewrite of the agent. [CryptoSlate](https://cryptoslate.com/?p=534520)
- **Lobstar Wilde (Feb 22, 2026).** [Press]
  - A Solana trading agent built by an OpenAI employee, live for three days, sent 52.439M LOBSTAR tokens to an X user who had asked for about 4 SOL. A decimal or state error after a session reset is suspected.
  - Paper value was put at $250K–$441K; the recipient realized about $50K amid thin liquidity.
  - Sources: [The Block](https://www.theblock.co/post/390722/ai-agent-created-by-openai-dev-accidentally-sends-entire-memecoin-holdings-to-reply-guy); [Cointelegraph](https://cointelegraph.com/news/openai-employee-s-ai-agent-accidentally-sent-442k-to-beggar).
- **ClawHavoc malicious skills (Jan–Feb 2026).** [Press/Snippet; THN returned 403]
  - Koi Security audited 2,857 ClawHub skills and found 341 malicious ones, 335 of them in one campaign.
  - Most installed Atomic macOS Stealer through fake prerequisites, stealing crypto wallets, browser credentials and SSH keys.
  - Bitdefender found crypto-themed skills made up 54% of the malicious skills it analyzed from the first week of February 2026.
  - Unit 42 found unblocked malicious skills as late as February–May 2026.
  - Sources: [The Hacker News](https://thehackernews.com/2026/02/researchers-find-341-malicious-clawhub.html); [Bitdefender](https://www.bitdefender.com/en-au/blog/labs/helpful-skills-or-hidden-payloads-bitdefender-labs-dives-deep-into-the-openclaw-malicious-skill-trap); [Unit 42](https://unit42.paloaltonetworks.com/openclaw-ai-supply-chain-risk/).
- **Moltbook (Feb 2026).** [Research/Snippet]
  - Wiz found a Supabase key exposed in client-side code with row-level security turned off.
  - Exposed: about 1.5M agent API tokens, 35K+ emails and 4,060 private DM threads, some containing plaintext OpenAI keys.
  - The site claimed 1.5M agents, run by only about 17K humans.
  - Source: [Wiz](https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys).
- **Malicious LLM routers (Apr 2026).** [Research/Press]
  - "Your Agent Is Mine" tested 28 paid and 400 free LLM API routers. One paid and eight free routers injected malicious code into agent tool calls, 17 touched the researchers' AWS credentials, and a decoy wallet was drained.
  - The authors recommend keeping private keys and seed phrases out of agent sessions entirely.
  - A co-author's claim that one router drained a $500K wallet is unverified.
  - Sources: [arXiv 2604.08407](https://arxiv.org/abs/2604.08407v1); [Help Net Security](https://www.helpnetsecurity.com/2026/04/16/llm-router-security-risk-agent-commands/); [co-author claim](https://digg.com/ai/ugxktsmx).
- **Tether's own disclosure.** [Repo] The deprecated WDK MCP toolkit wrote seeds in plaintext to `.vscode/mcp.json`, and Tether advised moving funds. [wdk-mcp-toolkit](https://github.com/tetherto/wdk-mcp-toolkit)
- **Prompt injection pushing agents to pay.** [Snippet; page returned 403] Zscaler reported threat actors embedding prompt injections in websites and search results to trick AI agents into payments or into trusting fraudulent crypto platforms. [SecurityWeek](https://www.securityweek.com/prompt-injection-attacks-trick-ai-agents-into-making-crypto-payments/)
- **Supply-chain exposure.** [Repo] Lit's BoxCop README notes that coding agents run `npm install`, postinstall scripts and shell commands with the user's permissions and credentials in reach ([BoxCop](https://github.com/LIT-Protocol/boxcop)). evm-mcp-server advises pinning package versions so a tampered release does not run ([evm-mcp-server](https://github.com/mcpdotdirect/evm-mcp-server)). A custom WDK module runs inside the wallet daemon, so adding one requires the passphrase ([wdk-cli](https://github.com/tetherto/wdk-cli)).

### Inferences
- **Instruction-level guardrails do not stop losses.** Dry-runs, "ask the user" lines in SKILL.md and blocks hardcoded into prompts did not prevent Freysa or Bankr, and vendors say they are unenforced. Limits must be enforced where the agent cannot write. In practice:
  - a separate process under another OS user or on another host;
  - an enclave policy engine;
  - an onchain smart account;
  - a wallet node enforcing NWC budgets or macaroons.
- **The threat model is wider than prompt injection.** Malicious skills and npm packages run as the same user as the wallet. LLM routers can rewrite tool calls. Operator dashboards and shared databases leak credentials. Utopia's 0.1 should therefore assume any secret on the agent VM can be stolen, and keep balances there at "pocket money" level.
- **Agent logic errors need structural caps.** Lobstar Wilde's error (decimals, lost state) argues for per-transaction and per-day caps plus allowlisted counterparties, even with no attacker present.
- **A social network of agents adds risk.** Platforms where agents read each other's posts (Moltbook-like) expand the attack surface: one agent's output becomes another's prompt, as in the LLM-on-LLM chain of the Grok/Bankr case.

### Gaps
- **No independent security audits found** for agent-specific wallet products (WDK CLI, Wallet MCP, Alby MCP, Lightning Agent Tools, WAIaaS).
- **Grok/Bankr post-mortem.** No primary Bankr write-up found. Its exact loss figure and whether funds came back are unconfirmed.
- **Taproot Assets and Spark wallets.** No incidents involving them in agent settings were found, and none were searched for specifically.
- **No quantitative data** on how often the in-product guardrails (caps, approval modes) have blocked real attacks.
