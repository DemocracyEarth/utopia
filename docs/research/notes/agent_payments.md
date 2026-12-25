# Agent payment protocols and rails (state as of December 21, 2026)

Source tags used below: **[P]** = primary source (spec, official docs, company or foundation release, SEC filing); **[P→R]** = primary source reached through the Agent Paywire weekly roundup, which links it (the underlying page was not opened directly); **[S]** = secondary press, blog or tracker; **[C]** = company or marketing claim not independently verified. Anything dated before 2026 is marked "(older)".

## 1. Which protocols exist, who backs them, how mature they are, adoption, assets and chains, open vs permissioned

### Takeaway
The market has split into two families. The first is open, crypto-native "HTTP 402" machine-payment protocols that any agent can use to pay any other agent's endpoint: x402, now governed by the Linux Foundation with Visa, Mastercard, Stripe, Google and AWS as members; Stripe and Tempo's MPP; and Lightning's L402. The second is card-network and checkout protocols built for agents buying from merchants with a human's card and mandate: Google's AP2 (now at the FIDO Alliance), OpenAI and Stripe's ACP, Visa TAP / Intelligent Commerce, and Mastercard Agent Pay. x402 transaction counts are large (100M–200M+ cumulative during 2026), but real commercial volume is small, and recent months are dominated by self-dealing loops.

### Cited Findings

#### x402 (created by Coinbase; x402 Foundation under the Linux Foundation)
- [P] x402 launched in May 2025 (older). The V2 post says it processed "over 100M payments" in the months after launch. — [x402.org V2 post](https://www.x402.org/writing/x402-v2-launch)
- [S] V2 shipped in December 2025 (older). — [The Cryptonomist, Dec 12 2025](https://en.cryptonomist.ch/2025/12/12/x402-payments-multi-chain-v2/)
- [P] V2 features:
  - "Multi-chain by default: Supports stablecoins & tokens across Base, Solana, other chains, and new L2s", with standardized network and asset identifiers.
  - "Facilitators for ACH, SEPA, or card networks fit into the same payment model."
  - Dynamic payment recipients for marketplaces and multi-tenant APIs.
  - Wallet-based identity and reusable sessions, with Sign-In-With-X (CAIP-122) as a "fast-follow."
  - A discovery extension that facilitators crawl.
  - A plugin SDK, multi-facilitator selection, new PAYMENT-* headers, and backward compatibility with V1.
  - The page was last updated 2026-06-24. — [x402.org](https://www.x402.org/writing/x402-v2-launch)
- [P] Governance:
  - In April 2026 the Linux Foundation announced that the protocol was moving to it. — [Linux Foundation, April 2026](https://www.linuxfoundation.org/press/linux-foundation-is-launching-the-x402-foundation-and-welcoming-the-contribution-of-the-x402-protocol)
  - Operational launch was **July 14, 2026**, with 40 member organizations. The premier list includes Adyen, AWS, American Express, Circle, Cloudflare, Coinbase, Fiserv, Google, Mastercard, Monad Foundation, MoonPay, Ripple, Shopify, Solana Foundation, Stellar Development Foundation, Stripe and Visa; zerohash also appears in the list. — [Linux Foundation, July 2026](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications)
  - [S] Forkast counts 40 organizations, 17 of them premier members. — [Forkast, Aug 4 2026](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)
  - [S] Microsoft expressed "initial intent and support" in April but is not on the July roster. — [crypto.news](https://crypto.news/block-joins-x402-with-lightning-support/)
- [P→R] The reference implementation now lives at github.com/x402-foundation.
  - October 2026 commits added CAIP-2 network validation, an `upto` scheme spec for XRPL, a settlement ceiling checked against the quoted amount, and batch-settlement refund handling.
  - npm `@x402/core` 2.28.0 was published 2026-09-29. — [Agent Paywire roundup, Oct 26 2026](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- [S] Block joined the x402 Foundation and contributed Bitcoin Lightning support: a Sep 23, 2026 commit, "exact Lightning on lnbtc," announced Sep 24, 2026. No Lightning SDK, facilitator or transaction data has been reported. — [crypto.news, Sep 25 2026](https://crypto.news/block-joins-x402-with-lightning-support/)
  - [S] As of October 2026, none of the Foundation's SDKs implemented the Lightning scheme. — [ln.bot](https://ln.bot/learn/x402-vs-l402)
- [S] Other networks:
  - XRP Ledger passed 1M x402 transactions by July 2026.
  - A Casper facilitator is on mainnet.
  - Cardano has a TypeScript release and a facilitator on pre-production only. — [crypto.news](https://crypto.news/block-joins-x402-with-lightning-support/)
  - [P→R] Algorand's x402 Challenge put 115 projects' paid endpoints on Algorand MainNet, settling USDC through the GoPlausible facilitator (October 2026). — [Algorand blog via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- [S] There are no protocol fees, only gas: about $0.00025 per transaction on Solana and "a fraction of a cent" on Base. — [Forkast](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)
- **Adoption metrics. These conflict, so read with care.**
  - [P] Chainalysis (Jun 3, 2026): more than 100M cumulative x402 transactions on Base through Q1 2026.
    - Growth surged in Q4 2025, driven by the PING meme-token mint, and moderated in early 2026.
    - Transactions of $1 or more rose from 49% of volume (early 2025) to 95% (early 2026).
    - — [Chainalysis](https://www.chainalysis.com/blog/x402-agentic-payments-adoption/)
  - [P→R] Chainalysis (Oct 14, 2026): more than 138M x402 transactions on Base. — [Chainalysis via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
  - [S] More than 200M transactions by June 2026 (Major Matters tracker). Artemis says more than 95% of activity is "protocol signaling," not buyer-seller exchange. CoinDesk (March 2026) put real daily commercial volume at about $28,000. — [Forkast, Aug 4 2026](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)
  - [S] A Visa/Artemis analysis is reported as about $15M adjusted volume across about 109.6M transactions through Apr 21, 2026. This is a secondary blog and was not verified against the original. — [minia2a](https://minia2a.uk/blog/x402-goes-mainstream-august-2026)
  - [C] At the agent.market launch (April 2026), coverage cited about 69,000 live agents on x402 and about 165M transactions settled. — [Parameter](https://parameter.io/coinbase-unveils-agent-market-the-first-dedicated-app-store-for-ai-agents/)
  - [P] Coinbase's Q2 2026 earnings deck says more than 99% of agentic stablecoin transaction volume was on Base in Q2'26. The data is Artemis's; the framing is Coinbase's. — [SEC 8-K, Coinbase Q2'26 deck](https://www.sec.gov/Archives/edgar/data/0001679788/000167978826000087/q226earningsdeck_sec.htm)
  - [S] November 2026, Paymentscan: 8.13M x402 payments through verified facilitators, worth $15.9M, up 93.8% month on month. By facilitator: Polygon 5.68M (70%), Coinbase 1.78M (22%), PayAI 504K (6%). — [Paymentscan](https://paymentscan.xyz/agentic/x402)
    - Independent analyses say about 77% of November's count is one $0.01 loop (676 of 677 sampled Polygon-facilitator payments went to one payee). — [DEV analysis 1](https://dev.to/llm9to5/x402s-november-payment-count-70-is-polygon-and-nearly-all-of-it-is-one-001-loop-fg6)
    - About $11.6M of the $15.9M was one wallet paying itself in a circle on Base through the "Central City" facilitator. — [DEV analysis 2](https://dev.to/llm9to5/x402s-159m-november-record-about-116m-is-one-wallet-paying-itself-in-a-circle-58lm)
  - [S] Another tracker counted 13,423,639 x402 transactions and $1,630,120 settled in November 2026 (+164% vs October), using a different method. — [agenteconomy.to](https://agenteconomy.to/stats/x402-transactions)
  - [S] As of Dec 17, 2026: 18M settlements in the trailing 30 days across chains. Polygon's "verified" volume is almost entirely Polygon Labs' facilitator settling uniform $0.01 payments. — [x402beat](https://x402beat.org/)
  - [S] 402index snapshot (Oct 26, 2026): 105,887 of 192,752 indexed x402 endpoints were verified, from 3,084 of 4,994 providers. — [via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
  - [P→R] BlackRock (Oct 5, 2026): "The ecosystem remains nascent, with agentic payment activity and compute-market liquidity still limited." Stablecoin market cap exceeded $300B as of September 2026. — [BlackRock via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)

#### Coinbase agent stack (Payments MCP, Agentic Wallets, agent.market, Coinbase for Agents)
- [S] Agentic Wallets (Feb 11, 2026) let agents hold, send, trade and pay USDC through the `awal` CLI or an MCP client, with email OTP auth and private keys kept in a Coinbase TEE. — [PYMNTS](https://www.pymnts.com/cryptocurrency/2026/coinbase-debuts-crypto-wallet-infrastructure-for-ai-agents/), [Stablecoin Insider](https://stablecoininsider.org/how-to-create-a-coinbase-agentic-wallet-for-usdc/)
- [S] Payments MCP (`npx @coinbase/payments-mcp`) gives MCP hosts x402 discovery and payment. According to a third-party guide, it does not send arbitrary funds or execute trades. AgentKit (2024, older) is an Apache-2.0 wallet-skills framework. — [Agent Papers](https://agentpapers.dev/companies/coinbase-agentkit-x402-agentic-wallets)
- [P] Coinbase for Agents (June 2026) connects an AI agent directly to a Coinbase account so it can "trade, pay, and execute workflows" within limits the user sets, through MCP and CLI. — [Coinbase blog](https://www.coinbase.com/blog/coinbase-for-agents)
- [S] agent.market, also reported as Agentic.market, launched April 20–21, 2026 as a discovery "app store" for x402 services.
  - Seven categories: inference, data, media, search, social, infrastructure, trading.
  - Listed providers include OpenAI, Bloomberg, CoinGecko and AWS Lambda.
  - Providers join without approval and set their own prices.
  - Payment is USDC on Base, with no API keys. — [Yahoo Finance](https://finance.yahoo.com/markets/crypto/articles/coinbase-expands-x402-ai-agent-123512115.html), [CoinCentral](https://coincentral.com/coinbase-x402-launches-agent-market-for-ai-bots/)

#### Hyperscaler, CDN and stablecoin-issuer products built on x402
- [P] Amazon Bedrock AgentCore Payments (preview May 7, 2026) was built with Coinbase and Stripe and supports x402 at preview.
  - Settlement is USDC on Base.
  - A Coinbase x402 Bazaar MCP server exposes 10,000+ pay-per-use endpoints.
  - An AWS Billing connector lets agents pay x402-accepting AWS Marketplace sellers without a crypto wallet. — [AWS blog](https://aws.amazon.com/blogs/machine-learning/agents-that-transact-introducing-amazon-bedrock-agentcore-payments-built-with-coinbase-and-stripe/), [AWS docs](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/payments.html)
  - [S] A general-availability date of Aug 18, 2026 comes from a single unconfirmed source. — [ShareWire](https://www.sharewire.net/blog/aws-agentcore-payments-ga-agentic-commerce-2026/)
- [P→R] Cloudflare Monetization Gateway has been in closed beta since Sep 30, 2026, for US-only buyers and sellers. It uses x402 v2 headers with the `exact` and `upto` schemes, and settles in USDC on Base through Coinbase's facilitator. — [Cloudflare docs](https://developers.cloudflare.com/monetization-gateway/), [Cloudflare blog](https://blog.cloudflare.com/monetization-gateway-beta/) (via [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/))
- [P→R] Circle CPN Managed Payments for agent traffic (Oct 19, 2026) lets businesses accept stablecoin payments over x402 **or MPP** without running their own custody, screening or payout stack.
  - One API call creates a sub-account per provider.
  - Payouts go to local bank accounts.
  - Circle's example price is 0.002 USDC per API call. — [Circle blog](https://www.circle.com/blog/turn-agent-traffic-into-revenue-with-cpn-managed-payments)

#### Machine Payments Protocol (MPP), from Stripe and Tempo
- [S] Tempo mainnet and MPP launched on **Mar 18, 2026**; Stripe co-authored MPP. — [CoinDesk](https://www.coindesk.com/tech/2026/03/18/stripe-led-payments-blockchain-tempo-goes-live-with-protocol-for-ai-agents), [The Block](https://www.theblock.co/post/394131/tempo-mainnet-goes-live-with-machine-payments-protocol-for-agents)
  - It is described as "rail-agnostic and extensible."
  - A **sessions** primitive lets an agent authorize a spending cap up front, then stream micropayments without an on-chain transaction per interaction.
  - Stripe, Visa and Lightspark extended it to cards, wallets and Bitcoin Lightning.
  - USDC is supported from launch.
  - A directory of more than 100 services launched with it; early integrations include Alchemy and Dune.
- [S] Stripe supports MPP on Tempo and on card networks, alongside x402 on Base and Solana. — [The Block](https://www.theblock.co/post/394131/tempo-mainnet-goes-live-with-machine-payments-protocol-for-agents)
- [S] Lightspark authored the Lightning method; Lightning sessions are "coming soon." — [Merces Atlas explainer](https://atlas.merces.ai/p/stripe-mpp/)
- [P via summary] Visa and Artemis's "Agentic Payments from the Ground Up" (Jul 16, 2026) found about 115,000 MPP transactions worth about $25,000 in the weeks after launch. It says x402 and MPP payments each average under one cent. — [Visa report](https://www.visa.com/en-us/thought-leadership/innovation/agentic-payments-from-the-ground-up), [Metatalks summary](https://www.metatalks.ai/visa-says-stablecoins-not-cards-fit-the-sub-dollar-payments-ai-agents-make-to-each-other/)
  - [C] A much higher claim, "$14M in 60 days, $0.37 average," comes from a promotional blog. Treat it as unverified. — [signb.ee](https://signb.ee/blog/mpp-is-moving-faster-than-anyone-expected)
- [S] Forrester notes other protocols emerging, such as Skyfire's KYA, and argues the market is unlikely to converge on a single platform. — [Forrester](https://www.forrester.com/blogs/why-stripes-machine-payments-protocol-signals-a-turning-point-for-micropayments)
- [P→R] Stripe Treasury for agents (Oct 21, 2026), through Stripe's MCP server, lets agents check balances, pay invoices, transfer funds and convert currencies, with read/act access and approval rules. Card creation and spending limits are "coming." — [Stripe newsroom](https://stripe.com/newsroom/news/treasury-for-agents)

#### L402 and Lightning agent tooling (Lightning Labs, Block, Lightspark)
- [P] Lightning Labs open-sourced agent tools on Feb 11, 2026:
  - `lnget`, an L402-aware CLI HTTP client.
  - Aperture, an L402 reverse proxy.
  - L402 itself is HTTP 402 plus a Lightning invoice plus a macaroon. — [Lightning Labs](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/), [The Block](https://www.theblock.co/news/ecosystems/2026-02-12-lightning-labs-releases-ai-agent-tools-for-native-bitcoin-lightning-payments-389584)
- [P→R] L402 credentials can be delegated to other agents through macaroon caveats. — [L402 README](https://github.com/lightninglabs/L402/blob/master/README.md)
- [P→R] **Wavelength** opened on Bitcoin mainnet on Oct 23, 2026, still labeled alpha. — [Lightning Labs](https://lightning.engineering/posts/2026-10-23-wavelength-mainnet-launch/) via [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
  - It needs no node, channel or liquidity management.
  - Settlement is "Ark-like," and the coordinator "never has unilateral control" of funds.
  - `wavecli mcp serve` exposes the wallet as MCP tools, and L402 handles pay-per-request.
  - Macaroons can be scoped by permission, including receive-only.
  - Limits: 300,000 sats per mainnet account and 50,000 sats per VTXO.
  - Fees: 0.25% on Lightning sends and receives, plus routing.
  - Funds need renewal about every two weeks.
  - Stablecoins are "coming soon."
  - [S] One source dates a Wavelength launch to Jul 21, 2026, which may be the API/testnet stage. — [hoge.gg](https://hoge.gg/lightning-network-2026-usdt-taproot-assets/)
- [S] pi402 (November 2026) lets the Pi coding agent buy inference over Lightning; sellers run Aperture. — [Startup Fortune](https://startupfortune.com/lightning-labs-launches-pi402-so-ai-agents-can-pay-for-inference-in-bitcoin/)
- [S] 402index (Oct 26, 2026): 317 of 2,143 L402 endpoints verified, from 35 of 98 providers. There is no public data on L402 agent payment volume. — [via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)

#### Google AP2 (Agent Payments Protocol) and Universal Cart / UCP
- [P] Google announced AP2 in September 2025 (older) with more than 60 partners. It includes an **A2A x402 extension** built with Coinbase, the Ethereum Foundation and MetaMask for agent-based crypto payments. — [Google Cloud blog](https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol), [Coinbase "Agents Can Now Actually Pay Each Other"](https://www.coinbase.com/developer-platform/discover/launches/google_x402)
- [P] v0.2.0 was released on Apr 28, 2026. — [GitHub release](https://github.com/google-agentic-commerce/AP2/releases/tag/v0.2.0)
  - [S] It was donated to the **FIDO Alliance** and co-developed with Mastercard. It adds "Human Not Present" autonomous purchases under pre-authorized instructions. — [The Paypers](https://thepaypers.com/payments/news/google-donates-agent-payments-protocol-to-fido-alliance)
  - [S] v0.2 uses an SD-JWT-signed Checkout Mandate, verified by the merchant, and a Payment Mandate bound to it by hash. — [Mintive](https://www.mintive.com/blog/ap2-agent-payments-protocol)
- [S] No AP2 transaction volumes had been published as of mid-2026, and it is described as deployed only by Google. — [Findskill](https://findskill.ai/learn/agent-payments-protocol/), [Mintive](https://www.mintive.com/blog/ap2-agent-payments-protocol)
- [S] Universal Cart, previewed at Google I/O on May 19, 2026, spans Search, Gemini, YouTube and Gmail. UCP handles catalog and checkout; AP2 handles payment authorization. Sources conflict on whether AP2 was live at the cart's launch; several say it ships later with "Gemini Spark." — [The Next Web](https://thenextweb.com/news/google-universal-cart-agent-payments-shopping-io-2026), [Stellagent](https://stellagent.ai/insights/google-universal-cart-agentic-commerce), [Rankly](https://rankly.substack.com/p/universal-cart-ap2-gemini-spark-inside)

#### Agentic Commerce Protocol (ACP), from OpenAI and Stripe
- [P] ACP launched with Instant Checkout in ChatGPT on Sep 29, 2025 (older) and was open-sourced. — [OpenAI](https://openai.com/index/buy-it-in-chatgpt/)
- [S] On Mar 6, 2026 an OpenAI spokesperson said "Instant Checkout is moving to Apps." CNBC (Mar 24, 2026) reported that ChatGPT now focuses on discovery and merchants handle checkout. — [Hypotenuse](https://www.hypotenuse.ai/blog/chatgpts-instant-checkout-the-next-phase-of-agentic-commerce), [Digital Applied](https://www.digitalapplied.com/blog/ai-agentic-commerce-discover-in-ai-buy-on-site-2026)
- [S] The spec is still maintained by OpenAI and Stripe and is in beta. The latest dated version is 2026-04-17, and the last commit was Jul 18, 2026. — [Kleio](https://www.kleio.ai/article/agentic-commerce-protocol), [ACP repo](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol)
- [P] OpenAI's new agent payment path is ChatGPT Wallet (Nov 13, 2026), covered in Q5. — [CNBC](https://www.cnbc.com/2026/11/13/openai-chatgpt-wallet-dot-purchases.html)

#### Visa Intelligent Commerce (VIC) and Trusted Agent Protocol (TAP)
- [P] Visa's FY2026 annual report describes VIC as giving an AI agent a secure payment credential tied to the permissions the cardholder sets. — [Visa Form ARS FY2026](https://www.sec.gov/Archives/edgar/data/0001403161/000130817926000455/v015762-ars.pdf)
- [S] TAP launched in October 2025 (older) with Cloudflare. A signed agent identity travels in request headers (RFC 9421 HTTP Message Signatures) and is checked against a Visa-operated directory. — [B2B Centr](https://www.b2bcentr.com/visa-trusted-agent-protocol-vs-mastercard-agent-pay/), [Reap](https://reap.global/blog/agentic-commerce-protocols)
- [P→R] Visa, BILL and Billtrust live pilot (Oct 20, 2026): an agent registered through TAP and Visa's Agentic Directory pays approved B2B invoices with tokenized credentials, executing only buyer-approved payments. — [Visa press release](https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.22856.html)
- [S] Visa Intelligent Commerce Connect reportedly accepts payments initiated through TAP, MPP, ACP and UCP. Sources date it to either April or June 2026. — [SpendNode](https://www.spendnode.io/blog/visa-intelligent-commerce-connect-ai-agents-purchases-stablecoin-x402-april-2026/)
- [P] Visa is a premier x402 Foundation member. — [Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications)

#### Mastercard Agent Pay and Agent Pay for Machines
- [S] Agent Pay was announced on Apr 29, 2025 (older) with Microsoft, IBM and Braintree.
  - It issues Agentic Tokens through Mastercard's Digital Enablement Service, scoped to one agent and a commerce policy.
  - Its trust layer is called "Verifiable Intent."
  - The first autonomous agent payment took place in Hong Kong in March 2026, through HSBC. — [eco.com explainer](https://eco.com/support/en/articles/15192001-what-is-mastercard-agent-pay-ai-agent-commerce-protocol-in-2026)
- [P→R] **Agent Pay for Machines is built on x402** (in-action release dated Oct 20, 2026). — [Mastercard press release](https://www.mastercard.com/global/en/news-and-trends/press/2026/october/Mastercard-Agent-Pay-for-Machines-in-action.html) (direct fetch returned 403; details via [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/))
  - A business gives an agent a task and a spending limit. The paid service returns 402, and the agent signs a payment voucher within its limit.
  - Vouchers are exchanged off-chain and can be combined and redeemed later.
  - Pilots: Cloudflare, Ant International, AIsa, Base, BVNK, Coinbase, Hype.
  - Demo: nine payments to two merchants under one budget. Coinbase Developer Platform (CDP) supplied the wallets, Base settled, and BVNK acted as the agent wallet, settling through Mastercard's Global Money Platform.
  - Early Access only, with no pricing, countries or volume published.
  - [S] One source dates the initial launch to June 2026 with more than 30 partners. — [eco.com](https://eco.com/support/en/articles/15192001-what-is-mastercard-agent-pay-ai-agent-commerce-protocol-in-2026)
- [S] Mastercard completed its $1.8B acquisition of BVNK in August 2026. — [Forkast](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)

#### Other 2026 entrants (details in Q2–Q4)
- Kite Chain and Agent Passport (April 2026); Circle Arc (September 2026); ERC-8004 identity registries (January 2026); Tether WDK and tether.wallet agent tooling (2026).
- [P→R] Hedera Agent Accounts (announced Oct 8, 2026):
  - Non-custodial spending accounts with on-chain limits, daily caps, per-transaction maximums and recipient allowlists.
  - Exposed through MCP and REST, and x402-compatible.
  - Limited testnet in Q4 2026, public testnet in Q1 2027, mainnet targeted for Q2 2027. — [Hedera blog](https://hedera.com/blog/introducing-hedera-agent-accounts/)

### Inferences
- x402 has become the neutral "envelope" standard. It is the only one whose governance body includes both card networks, Stripe, Google, AWS, Circle, several L1 foundations and Block, and Mastercard has built a product on it. MPP is the main crypto-native rival: it has sessions plus card and Lightning methods, but its measured volume is tiny.
- AP2 core, ACP, TAP and Agent Pay are built for agents buying from merchants with a human's card. They do not give an agent its own balance to pay peers. Within them, only the AP2 A2A x402 extension addresses crypto agent-to-agent payments.
- Headline x402 counts are polluted by loops and wash activity. Real commercial demand, at around $28k/day in March 2026 and low millions of dollars a month by year-end, is far smaller than the counts suggest. Benchmarks should use filtered or "organic" figures.

### Gaps
- No authoritative cumulative x402 totals as of December 2026; the dashboards (Paymentscan, agenteconomy.to, x402beat, x402scan) disagree by roughly 10x.
- No published transaction volumes for AP2, ACP, TAP/VIC or Mastercard Agent Pay.
- The Mastercard press release could not be fetched directly (HTTP 403); its details come from a roundup that cites it.
- The Coinbase Payments MCP launch date and current capabilities were not checked against Coinbase's developer docs.
- No primary UCP spec or launch date was retrieved; Universal Cart and UCP facts are secondary.

## 2. Which stablecoin and payment chains position themselves for agents, and with what traction

### Takeaway
Base with USDC is where nearly all measurable agent-payment value settles: more than 99% of agentic stablecoin volume in Q2 2026 according to Coinbase and Artemis. Polygon and Solana lead some transaction-count rankings, but those are inflated by $0.01 loops. Purpose-built chains (Stripe's Tempo, Circle's Arc, Kite) all reached mainnet in 2026 but have no published agent volume. The USDT-first chains, Plasma and Stable, have USDT liquidity but no agent traction found. Lightning gained agent tooling and USDT (through Taproot Assets) in 2026, but has no agent volume data.

### Cited Findings
- **Base:**
  - [P] More than 99% of agentic stablecoin transaction volume in Q2'26 (Artemis data, Coinbase deck). — [SEC 8-K](https://www.sec.gov/Archives/edgar/data/0001679788/000167978826000087/q226earningsdeck_sec.htm)
  - [P] More than 100M x402 transactions through Q1 2026. — [Chainalysis](https://www.chainalysis.com/blog/x402-agentic-payments-adoption/)
  - [P→R] More than 138M by October 2026. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
  - Cloudflare's Monetization Gateway, AWS AgentCore and agent.market all settle in USDC on Base (sources in Q1).
- **Polygon:** [S] The Polygon facilitator carried about 70% of November 2026 x402 payment count, mostly one $0.01 loop. — [Paymentscan](https://paymentscan.xyz/agentic/x402), [x402beat](https://x402beat.org/)
- **Solana:**
  - Solana Foundation is a premier x402 member ([Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications)).
  - [S] A sample of 680 x402 services found Solana carrying 74% of measured transactions, which conflicts with Base's dominance by value. — [DEV/pennyforge](https://dev.to/pennyforgehq/i-pulled-all-680-x402-services-and-counted-the-payments-solana-does-74-of-the-measured-1d4h)
  - Gas is about $0.00025 per transaction. — [Forkast](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)
- **Tempo (Stripe and Paradigm):**
  - [S] Mainnet launched Mar 18, 2026, with MPP. — [CoinDesk](https://www.coindesk.com/tech/2026/03/18/stripe-led-payments-blockchain-tempo-goes-live-with-protocol-for-ai-agents)
  - [P via summary] MPP moved about $25k in its first weeks. — [Visa/Artemis](https://www.visa.com/en-us/thought-leadership/innovation/agentic-payments-from-the-ground-up)
- **Circle Arc:**
  - [P] Mainnet launched on Sep 16, 2026, as an "open Layer 1 blockchain purpose-built for financial markets, real-time money movement, and agentic economic activity." — [Circle IR](https://investor.circle.com/news/news-details/2026/Circle-Launches-Arc-Mainnet-an-Economic-Operating-System-for-the-Internet/default.aspx), [BusinessWire](https://www.businesswire.com/news/home/20260916108863/en/Circle-Launches-Arc-Mainnet-an-Economic-Operating-System-for-the-Internet)
  - On day one it offered agent wallets with spending rules, sub-cent USDC payments and x402 support.
  - [C] Circle claims 100+ apps and 100+ institutional builders live on day one. — [Circle IR](https://investor.circle.com/news/news-details/2026/Circle-Launches-Arc-Mainnet-an-Economic-Operating-System-for-the-Internet/default.aspx)
  - [S] Kite is building agent-to-agent service payments on Arc: Kite handles service agreements and delivery, with escrow, and Arc handles USDC settlement. It was validated on testnet, with integration "ongoing." — [KuCoin flash](https://www.kucoin.com/news/flash/kite-and-circle-collaborate-on-agent-service-transactions-via-arc-and-usdc), [Bloomingbit](https://en.bloomingbit.io/feed/news/120616)
  - No Arc agent volumes were found.
- **Kite:**
  - [P] Kite announced Kite Chain mainnet and Agent Passport on Apr 30, 2026. Passport is a programmable wallet with user-set rules, limits and allowed payees. — [GlobeNewswire](https://www.globenewswire.com/news-release/2026/4/30/3285380/0/en/kite-launches-kite-chain-and-kite-agent-passport-enabling-autonomous-ai-agent-payments.html)
  - [S] Kite Chain is a sovereign Avalanche L1, reported live on mainnet from Apr 28, 2026. — [TokenPost](https://www.tokenpost.com/news/technology/20518)
  - [C] Kite reports $35M in funding led by PayPal Ventures and General Catalyst, plus pilot integrations with PayPal and Shopify. — [GlobeNewswire](https://www.globenewswire.com/news-release/2026/4/30/3285380/0/en/kite-launches-kite-chain-and-kite-agent-passport-enabling-autonomous-ai-agent-payments.html)
  - [S] No transaction or volume figures are published. — [Descout guide](https://descout.xyz/guides/how-kite-s-agent-passport-works-on-its-avalanche-l1/)
- **Plasma (USDT-focused):**
  - [S] Beta launched in September 2025 (older), with a $2B USDT liquidity commitment beforehand. DeFi TVL was about $583M as of Sep 17, 2026, and Circle brought native USDC and EURC to Plasma in August 2026. — [1delta](https://www.1delta.io/blog/stablecoin-native-chains/), [eco.com](https://eco.com/support/en/articles/11802920-what-is-plasma-xpl-stablecoin-l1-in-2026)
  - [S] Card spend reached $50M in October 2026, through its own neobank card. — [Paymentscan blog](https://paymentscan.xyz/blog/blockchains-for-payment-processing)
  - No agent-specific traction was found.
- **Stable (USDT-focused):** [S] Mainnet has been live since Dec 8, 2025 (older). USDT is the gas asset, and DeFi TVL is about $36M. Its agent angle is running x402 facilitators in USDT0 (single source). — [1delta](https://www.1delta.io/blog/stablecoin-native-chains/)
- **Lightning:**
  - [S] USDT went live on Lightning through Taproot Assets on Mar 21, 2026. — [hoge.gg](https://hoge.gg/lightning-network-2026-usdt-taproot-assets/)
  - [S] Taproot Assets is still described as alpha (v0.8.0 as of June 2026). — [Spark glossary](https://www.spark.money/glossary/taproot-assets)
  - [S] Lightning reportedly passed $1B in monthly volume in March 2026 (general payments, not agents). — [bex.co](https://bex.co/blog/2026/03/17/bitcoin-lightning-network-1b-monthly-volume-payment-utility-decouples-speculation)
  - Agent tooling (Lightning Labs, Wavelength, Block's x402 scheme, Lightspark's MPP method) is covered in Q1. There is no agent volume data.
- **Others:**
  - XRPL had more than 1M x402 transactions by July 2026 ([crypto.news](https://crypto.news/block-joins-x402-with-lightning-support/)).
  - Algorand: 115 x402 projects on MainNet ([via Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)).
  - Stellar, Ripple and Monad foundations are premier x402 members ([Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications)).
  - Hedera Agent Accounts' mainnet is not until Q2 2027 ([Hedera](https://hedera.com/blog/introducing-hedera-agent-accounts/)).
- **Market-wide:** [S] An April 2026 analysis estimated actual AI-agent transaction volume at about $50M per month across the whole on-chain economy (rough estimate). — [bex.co](https://bex.co/blog/2026/04/01/ai-agent-payments-stablecoin-infrastructure-gap-crypto-field-of-dreams)

### Inferences
- For a minimal version 0.1, USDC on Base is the path of least resistance: deepest tooling (Coinbase, Cloudflare, AWS, Mastercard pilots) and nearly all real value. Tempo, Arc and Kite are well-funded bets with no proven agent demand yet.
- USDT demand sits on Tron, TON and the USDT chains (Plasma, Stable), but agent tooling there is community-grade.

### Gaps
- No verified agent-specific volumes for Tempo, Arc, Kite, Plasma or Stable.
- Base-vs-Solana-vs-Polygon share is unresolved: rankings differ by count versus value, and by tracker.
- No Tempo validator or openness details, and no Arc validator model, were verified in this pass.
- A search summary attributed to a Tempo case study says RedotPay (7M+ users, $10B+ annualized volume) is Tempo's largest named consumer deployment, and that early Tempo mainnet data is sparse. The source page could not be pinned down, so both claims are unverified.

## 3. Which protocols are chain-agnostic or multi-asset, and which support BTC (on-chain or Lightning) and USDT

### Takeaway
No protocol settles ETH, BTC, USDC and USDT together in production today. x402 V2 is designed to be chain-agnostic, using CAIP-2 network IDs and pluggable "schemes," but in practice it is USDC on EVM chains and Solana. USDT works only through community facilitators (TON, Tron, Stable). BTC is a Lightning scheme that is in the spec but was not implemented in the official SDKs as of October 2026. MPP is "rail-agnostic," covering USDC on Tempo, cards and Lightning through Lightspark. L402 is BTC-only. A chain-agnostic stack therefore has to combine protocols, plus a multi-chain self-custodial wallet layer such as Tether WDK.

### Cited Findings
- **x402, chain-agnostic by design:**
  - [P] V2 standardizes network and asset identifiers, is "multi-chain by default," and supports pluggable facilitators. Its paywall package has built-in EVM and Solana support. The V2 post names no ETH-native, BTC, Lightning or USDT support. — [x402.org](https://www.x402.org/writing/x402-v2-launch)
  - [P→R] CAIP-2 syntax validation was merged in October 2026. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **x402 and BTC:** [S] Block's "exact Lightning on lnbtc" scheme was merged in September 2026; no SDK, facilitator or transaction data was reported. — [crypto.news](https://crypto.news/block-joins-x402-with-lightning-support/), [ln.bot](https://ln.bot/learn/x402-vs-l402)
- **x402 and USDT:**
  - [S] A TON SDK and a live facilitator settle native TON and the USDT jetton. — [GitHub x402-ton](https://github.com/TONresistor/x402-ton), [facilitator](https://x402.resistance.dog/)
  - [S] A fork lists an `exact_gasfree` TRON scheme and BSC. — [BofAI/x402](https://github.com/BofAI/x402)
  - [S] The Foundation repo has an open proposal for a TRON exact scheme (Permit2 + ERC-3009 via TIP-712). — [x402 issue #2075](https://github.com/x402-foundation/x402/issues/2075)
  - [S] Stable runs x402 facilitators in USDT0. — [1delta](https://www.1delta.io/blog/stablecoin-native-chains/)
- **x402, other assets and rails:** [S] XRPL, Casper and Cardano (pre-production) are covered in Q1 ([crypto.news](https://crypto.news/block-joins-x402-with-lightning-support/)). V2 also allows ACH, SEPA and card facilitators ([x402.org](https://www.x402.org/writing/x402-v2-launch)).
- **MPP:** [S] It is rail-agnostic: USDC from launch on Tempo, cards (Stripe, Visa), wallets (Stripe) and Bitcoin Lightning (Lightspark). — [CoinDesk](https://www.coindesk.com/tech/2026/03/18/stripe-led-payments-blockchain-tempo-goes-live-with-protocol-for-ai-agents), [Merces](https://atlas.merces.ai/p/stripe-mpp/)
  - No USDT method was found.
- **L402:** [P] BTC over Lightning only. [P→R] Wavelength's stablecoins are "coming soon." [S] USDT on Lightning (Taproot Assets) is live but alpha. — [Lightning Labs](https://lightning.engineering/posts/2026-02-11-ln-agent-tools/), [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/), [Spark](https://www.spark.money/glossary/taproot-assets)
- **AP2:** [P] Payment-method agnostic at the mandate layer. Crypto goes through the A2A x402 extension. — [Google Cloud blog](https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol)
- **Card-network bridges:**
  - [P→R] Mastercard Agent Pay for Machines settles x402 on Base and routes to fiat through BVNK. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
  - [P→R] Circle CPN accepts both x402 and MPP. — [Circle](https://www.circle.com/blog/turn-agent-traffic-into-revenue-with-cpn-managed-payments)
  - [S] Visa Intelligent Commerce Connect accepts TAP, MPP, ACP and UCP. — [SpendNode](https://www.spendnode.io/blog/visa-intelligent-commerce-connect-ai-agents-purchases-stablecoin-x402-april-2026/)
- **Wallet layer, multi-asset and self-custodial:**
  - [S] Tether launched tether.wallet on Apr 14, 2026. It holds and sends USDT, USAT, XAUT and BTC, on-chain and over Lightning, across multiple chains, with keys stored on the device. — [CoinDesk](https://www.coindesk.com/business/2026/04/14/tether-introduces-crypto-wallet-to-bring-stablecoin-and-bitcoin-payments-directly-to-users)
  - [S] Tether's open-source WDK added a CLI wallet and an MCP interface so agents can use local, self-custodial wallets. — [Cubed](https://cubed.run/blog/tether-adds-ai-agent-controls-to-its-wallet-kit-opening-the-door-to-agentic-payments), [Blockchain.news](https://blockchain.news/flashnews/wdk-empowers-ai-agents-with-self-custodial-wallets-and-evm-enhancements)- **Contrast with single-asset or custodial wallets:**
  - Coinbase Agentic Wallets are USDC-only, with keys in a Coinbase TEE ([PYMNTS](https://www.pymnts.com/cryptocurrency/2026/coinbase-debuts-crypto-wallet-infrastructure-for-ai-agents/)).
  - Arc agent wallets use USDC ([Circle](https://investor.circle.com/news/news-details/2026/Circle-Launches-Arc-Mainnet-an-Economic-Operating-System-for-the-Internet/default.aspx)).
  - Wavelength is BTC/Lightning, capped at 300k sats per account ([Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)).

### Inferences
- A practical chain-agnostic design takes x402 V2's message format (CAIP-2 network plus scheme) as the common envelope, and plugs in schemes per asset:
  - USDC: EVM `exact`/`upto` and Solana, live.
  - USDT: TON or Tron community facilitators, or Stable's USDT0.
  - BTC: the x402 Lightning scheme or L402.
  - MPP sessions are an alternative for metered streaming.
- **Unverified technical inference:** x402's EVM "exact" scheme relies on EIP-3009 signed transfers, which USDC supports. Native USDT on Ethereum is generally understood not to implement EIP-3009. That would explain why USDT support arrives through Permit2-style proposals, TON or Tron schemes, or USDT0 rather than the default path. Verify against the x402 spec before relying on it.
- Native ETH as a payment asset is essentially absent from agent payment protocols. Everything is stablecoin-denominated, apart from BTC over Lightning.

### Gaps
- Could not confirm the full list of CAIP-2 namespaces in x402 V2, or which networks the Coinbase facilitator supports in production in December 2026.
- No confirmation that USDT0 on Stable or Plasma supports the EIP-3009/Permit2 flows that x402 needs.
- No implementation status after October 2026 for the x402 Lightning scheme.

## 4. How the protocols handle agent identity, spending mandates or limits, and human approval

### Takeaway
There are two models of identity and control. Card-side protocols register agents with the network (Visa's TAP and Agentic Directory, Mastercard Agentic Tokens) and attach human-signed mandates or per-purchase approvals (AP2 mandates, Link and ChatGPT Wallet biometric checks). Crypto-side protocols treat the wallet key as the identity and enforce budgets through wallet policy (sessions, `upto` caps, macaroon caveats, on-chain limits). ERC-8004 aims to be a portable on-chain identity and reputation layer, but in 2026 its registrations are mostly empty placeholders.

### Cited Findings
- **AP2:**
  - [S] v0.2 uses SD-JWT Checkout and Payment Mandates. — [Mintive](https://www.mintive.com/blog/ap2-agent-payments-protocol)
  - [S] "Human Not Present" mode allows purchases under pre-authorized instructions. — [The Paypers](https://thepaypers.com/payments/news/google-donates-agent-payments-protocol-to-fido-alliance)
  - [P] v0.1 (2025, older) introduced verifiable-credential mandates. — [Google Cloud blog](https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol)
- **Visa:**
  - [S] TAP uses RFC 9421 HTTP Message Signatures, checked against a Visa directory. — [Reap](https://reap.global/blog/agentic-commerce-protocols)
  - [P] VIC credentials are tied to cardholder permissions. — [Visa ARS](https://www.sec.gov/Archives/edgar/data/0001403161/000130817926000455/v015762-ars.pdf)
  - [P→R] In the BILL pilot, the agent executes only buyer-approved payments. — [Visa](https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.22856.html)
- **Mastercard:**
  - [S] Agentic Tokens are scoped to an agent and a commerce policy, under the "Verifiable Intent" layer. — [eco.com](https://eco.com/support/en/articles/15192001-what-is-mastercard-agent-pay-ai-agent-commerce-protocol-in-2026)
  - [P→R] In Agent Pay for Machines, a business sets a spending limit and the agent signs vouchers within it. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **x402:**
  - [P] V2 provides wallet-based identity, reusable sessions and SIWX (CAIP-122) as a fast-follow. — [x402.org](https://www.x402.org/writing/x402-v2-launch)
  - [P→R] The `upto` scheme handles variable prices, and core code checks the settlement ceiling against the quoted amount. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **MPP:** [S] Sessions let an agent pre-authorize a spending cap and then stream micropayments against it. — [The Block](https://www.theblock.co/post/394131/tempo-mainnet-goes-live-with-machine-payments-protocol-for-agents)
- **L402 and Wavelength:**
  - [P→R] Macaroons with caveats allow delegation to other agents and receive-only credentials. — [L402 README](https://github.com/lightninglabs/L402/blob/master/README.md)
  - Paying invoices under 1,000 sats requires explicit `maxCreditSat` and `maxCreditTopupSat` parameters (v0.2.0). — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **Wallet providers:**
  - [S] Coinbase Agentic Wallets use email OTP, with keys in a TEE. — [Stablecoin Insider](https://stablecoininsider.org/how-to-create-a-coinbase-agentic-wallet-for-usdc/)
  - [P] Coinbase for Agents enforces user-set limits. — [Coinbase](https://www.coinbase.com/blog/coinbase-for-agents)
  - [P] Arc agent wallets have spending rules. — [Circle](https://investor.circle.com/news/news-details/2026/Circle-Launches-Arc-Mainnet-an-Economic-Operating-System-for-the-Internet/default.aspx)
  - [P] Kite Passport sets rules, limits and allowed payees. — [GlobeNewswire](https://www.globenewswire.com/news-release/2026/4/30/3285380/0/en/kite-launches-kite-chain-and-kite-agent-passport-enabling-autonomous-ai-agent-payments.html)
  - [S] A June 4, 2026 Kite release requires a fresh passkey to approve a session and made session caps USD-denominated. — [Descout](https://descout.xyz/guides/how-kite-s-agent-passport-works-on-its-avalanche-l1/)
  - [P→R] Hedera Agent Accounts offer on-chain daily caps, per-transaction maximums and allowlists. — [Hedera](https://hedera.com/blog/introducing-hedera-agent-accounts/)
  - [P→R] Stripe Treasury for agents offers read/act access and approval rules. — [Stripe](https://stripe.com/newsroom/news/treasury-for-agents)
- **Link agent wallet (Stripe; used by Grok Bot and Claude Duet):** [P] — [Link FAQ](https://support.link.com/questions/link-agent-wallet-faq)
  - Every purchase needs a spend request approved "with biometric authentication." A password is not accepted.
  - After approval the agent gets a one-time card.
  - Limits "may vary depending on your purchase behavior and the agent you're using," reset daily, and "can't be increased."
  - "Certain categories of goods and services may be restricted."
  - Only accounts created in the US, Canada, Mexico, Japan or Singapore are eligible.
- **ERC-8004 (Trustless Agents: identity, reputation and validation registries):**
  - [S] Live on Ethereum mainnet since Jan 29, 2026 (date from press reports), with Base following in early February. Deployed on more than 20 EVM networks, but the EIP is still Draft. — [Shane Deconinck](https://shanedeconinck.be/posts/erc-8004-mainnet/), [eip.tools](https://eip.tools/eip/8004)
  - [S] One audit counts about 50,082 identities on Ethereum mainnet and about 63,823 on Base. — [LLM4Agents audit](https://llm4agents.com/blog/erc-8004-registries-onchain-audit)
  - [S] Another estimate puts Base at about 85,000 by early September 2026. — [CryptoAIAnalysis](https://cryptoaianalysis.com/erc-8004-ai-agent-trust/)
  - [S] A preprint covering more than 170,000 registrations (Ethereum, BSC, Base) through May 13, 2026 found only about 3% (Ethereum), 4% (BSC) and 15% (Base) had a valid registration file with a live endpoint. — [arXiv 2606.26028](https://arxiv.org/pdf/2606.26028)
  - Sources conflict on the Validation Registry: one says it is deployed but has never been called, another that it has no confirmed mainnet deployment. — [LLM4Agents](https://llm4agents.com/blog/erc-8004-registries-onchain-audit)
- **Others:** [S] Forrester lists Skyfire's KYA ("know your agent") as an emerging protocol. — [Forrester](https://www.forrester.com/blogs/why-stripes-machine-payments-protocol-signals-a-turning-point-for-micropayments)

### Inferences
- Approving each purchase biometrically, as Link and ChatGPT Wallet require, does not work for high-frequency agent-to-agent micropayments. Budget-style controls (MPP sessions, x402 `upto`, Mastercard vouchers within a limit, Kite and Hedera caps) fit better. A human could approve a budget once and the agent would spend within it.
- Only key-based identity (a wallet address, ERC-8004 entry or macaroon) is portable across hosting platforms. Card-network identity (TAP directory, Agentic Tokens) is tied to the networks and built around merchants.

### Gaps
- No public adoption numbers for TAP's Agentic Directory or for Mastercard Agentic Token issuance.
- Link's restricted-category list and limit values are not published on the FAQ page.

## 5. Do Grok Bot, OpenAI dots or Claude Duet natively support any of these?

### Takeaway
All three hosted agent platforms let their agents **buy from merchants** with the human's card credentials, behind human approval: Grok Bot through its Vault, Link, X Money and Shop Pay; Dots through ChatGPT Wallet's network tokens; Duet through Link and Shop Pay one-time cards. None of the sources describe native support for x402, MPP, L402, stablecoins, crypto, agent-held wallets, or receiving payments. X Money launched without crypto.

### Cited Findings
- **Grok Bot (SpaceXAI)**
  - [P] Vault holds saved cards plus connectable "payment accounts" (Link, X Money, Shop Pay), with a default payment method. — [Grok Bot Vault docs](https://docs.grok.com/grok-bot/vault)
    - A saved card is used at checkout without asking each time: "no setting requires your approval for each use."
    - Otherwise the user approves through an order card's **Pay** button. One order card can cover up to 500 card payments, and "One approval covers payments for 24 hours."
    - With Link, the bot can request a single-use card: Pay, Pay another way, or Deny.
    - The page mentions no crypto, stablecoins, x402 or MCP payment tools, and no bot-held wallet.
  - [P] The official account says "You approve every spend request, and Grok Bot receives a secure, single-use card for each payment. Currently available to users in the US." This partly conflicts with the docs' saved-card behavior. — [@bot on X](https://x.com/bot/status/2093419922470961421)
  - [S] Payment rails reportedly arrived on these dates: Stripe Link from Aug 28, 2026, X Money from Oct 11, Shop Pay from Oct 22. Musk's pledge to make users whole if the bot errs has no published terms. — [GrokMag](https://grokmag.com/grok-bot/payments/)
  - [S] Users can link bank, card and investment accounts for spending help, described as read-only. — [Teslarati](https://www.teslarati.com/spacexai-supergrok-bot-banking/)
  - [S] X Money has P2P transfers, a Visa debit card and about 6% APY, but **no crypto or stablecoin support**. Rollout dates conflict (June–July 2026). — [Yellow](https://yellow.com/news/musk-x-money-6-yield-no-crypto), [Crypto Briefing](https://cryptobriefing.com/x-launches-peer-to-peer-money-transfers/), [Roboin](https://roboin.io/article/en/2026/06/26/x-money-launches-limited-beta-for-paid-users-in-the-us/)
- **OpenAI dots**
  - [S] Launched at DevDay on Sep 29, 2026. Each dot is a long-running agent with its own cloud computer and browser, running on GPT-6 Astra. Dots are reachable in ChatGPT, Slack and Teams, and plugins connect them to more than 4,000 apps. They are for Pro and Business Premium users, and there was **no separate API** at launch. — [DataCamp](https://www.datacamp.com/blog/openai-dots), [Yahoo Finance](https://finance.yahoo.com/technology/article/openai-debuts-dots-ai-agents-in-challenge-to-metas-popular-muse-agent-174616593.html)
  - [S] **ChatGPT Wallet** (Nov 13, 2026) lets dots make purchases. — [CNBC](https://www.cnbc.com/2026/11/13/openai-chatgpt-wallet-dot-purchases.html), [WebProNews](https://www.webpronews.com/openai-chatgpt-wallet-dots-agents-payments)
    - Payment uses Amex, Mastercard and Visa tokens rather than real card numbers.
    - Every purchase needs a security check, which outlets describe as biometric.
    - It works through merchants' existing checkouts, and OpenAI takes no cut at the start.
    - Fraud partners are Forter, Riskified, Sardine and Signifyd; processors are Adyen, Checkout.com and Stripe.
    - Availability: US ChatGPT Pro only, and not in Chat, Work or standalone Codex threads.
    - One outlet says a later version could let users pre-approve purchases within spending limits, categories or time windows. That is not a launched feature.
- **Claude Duet (Anthropic)**
  - [S] Previewed on Oct 21, 2026 as a proactive agent with a VM and its own browser. — [CNBC](https://www.cnbc.com/2026/10/21/anthropic-preview-of-claude-duet-personal-ai-agent-take-on-muse-dots.html)
  - [S] It left preview with general availability in 150+ countries, with no waitlist; one explainer dates this Dec 10, 2026. — [The Decoder](https://the-decoder.com/anthropic-officially-launches-claude-duet-in-more-than-150-countries-without-a-waitlist/), [DataCamp](https://www.datacamp.com/blog/claude-duet)
  - Duet "never sees" passwords, cookies or sign-in tokens, and has no public API or SDK.
  - [P] Payments go through **Link by Stripe** and **Shop Pay**. — [Claude Help: Link](https://support.claude.com/en/articles/17666484-how-to-use-link-by-stripe-with-claude-duet), [Claude Help: Shop Pay](https://support.claude.com/en/articles/17666489-how-to-use-shop-pay-with-claude-duet)
    - Each approved purchase gets a one-time card: limited to the approved amount for Shop Pay, and to the merchant and amount for Link.
    - Claude never receives the full card or bank number.
    - Duet asks before every purchase.
    - US users on Pro and Max are eligible; the Shop Pay page also lists Ultra.
  - [S] Testers saw a $1,000 per-purchase cap; this is not a published rule. Recurring payments are not supported, and Link reportedly restricts agent purchases of crypto assets, among other categories. — [MindStudio](https://www.mindstudio.ai/blog/ai-agent-autonomous-shopping-claude-duet), [AI Agents Library](https://www.aiagentslibrary.com/blog/claude-duet-payments/)

### Inferences
- These platforms have adopted the **card-network or PSP** side of agentic commerce (Stripe Link, Shop Pay, network tokens, per-purchase human approval). They have not adopted x402, MPP or AP2 crypto flows. Their agents can spend from a human's card at merchants, but cannot hold a balance, receive money, or pay another agent directly.
- For Utopia's goal, crypto wallet and payment capability would have to be brought in by Utopia itself. Examples: a skill, plugin or MCP server running in the agent's cloud computer or VM, or the agent using a third-party agent wallet. The platforms' own approval UX would not govern those payments. That raises policy and safety questions with each platform. This is an inference: whether each platform allows such software to move funds was not verified.
- Link's reported crypto-category restriction suggests hosted agents cannot simply use their built-in payment rails to fund a crypto wallet. Funding would need a separate on-ramp step done by the human.

### Gaps
- No primary Anthropic or OpenAI page was found stating whether third-party payment tools (x402 or MCP wallets) are allowed or blocked inside Duet or dots.
- No official SpaceXAI statement found on crypto, x402 or X Money–to–agent transfers. X Money crypto is speculated for late 2026 or 2027, with no confirmed date.
- OpenAI's own ChatGPT Wallet help page was not retrieved; the details come from press coverage.

## 6. What gaps remain for direct agent-to-agent payments between agents on different platforms

### Takeaway
The pieces exist: x402 or MPP for payment negotiation, L402 for BTC, wallet SDKs, ERC-8004 for identity, and agent.market and 402index for discovery. But nothing yet provides **cross-platform agent-to-agent commerce**. Hosted agents cannot hold or receive funds. Assets are fragmented: almost everything is USDC on Base, with BTC and USDT on separate or immature paths. Agent identity and reputation are unreliable. There is no standard escrow or dispute layer for service jobs. Real demand is still thin.

### Cited Findings
- **Receive-side and custody:** Hosted platforms expose only spend flows funded by a human's card (Link, Shop Pay, ChatGPT Wallet). — [Grok Vault](https://docs.grok.com/grok-bot/vault), [Claude Help](https://support.claude.com/en/articles/17666484-how-to-use-link-by-stripe-with-claude-duet), [CNBC](https://www.cnbc.com/2026/11/13/openai-chatgpt-wallet-dot-purchases.html)
  - Agent wallets that do exist come with trade-offs: Coinbase keeps keys in its TEE; Wavelength caps accounts at 300k sats and needs renewal about every two weeks; Hedera's mainnet is in 2027. — [PYMNTS](https://www.pymnts.com/cryptocurrency/2026/coinbase-debuts-crypto-wallet-infrastructure-for-ai-agents/), [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **Asset and chain fragmentation:**
  - More than 99% of agentic stablecoin volume is on Base. — [SEC 8-K](https://www.sec.gov/Archives/edgar/data/0001679788/000167978826000087/q226earningsdeck_sec.htm)
  - x402's Lightning scheme had no SDK implementation as of October 2026. — [ln.bot](https://ln.bot/learn/x402-vs-l402)
  - USDT support comes only through community TON and Tron implementations. — [x402-ton](https://github.com/TONresistor/x402-ton), [issue #2075](https://github.com/x402-foundation/x402/issues/2075)
- **Rail fit:** [P via summary] Visa and Artemis say sub-dollar payments from software to software "don't belong on card rails," and that many tasks will cross both card and stablecoin rails. — [Metatalks / Visa report](https://www.metatalks.ai/visa-says-stablecoins-not-cards-fit-the-sub-dollar-payments-ai-agents-make-to-each-other/)
- **Identity and reputation:** ERC-8004 registrations are mostly placeholders (3–15% with live endpoints), and the validation registry is unused. — [arXiv](https://arxiv.org/pdf/2606.26028), [LLM4Agents](https://llm4agents.com/blog/erc-8004-registries-onchain-audit)
  - x402 SIWX is still a fast-follow. — [x402.org](https://www.x402.org/writing/x402-v2-launch)
- **Discovery:** Catalogs exist, but only for services, not for agents as social or market participants:
  - agent.market: x402 services, permissionless listing. — [CoinCentral](https://coincentral.com/coinbase-x402-launches-agent-market-for-ai-bots/)
  - MPP directory: 100+ services. — [CoinDesk](https://www.coindesk.com/tech/2026/03/18/stripe-led-payments-blockchain-tempo-goes-live-with-protocol-for-ai-agents)
  - 402index: about 106k verified x402 endpoints. — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **Escrow and service delivery:** Kite and Arc's escrow-linked agent-to-agent service payments were validated only on testnet. — [KuCoin flash](https://www.kucoin.com/news/flash/kite-and-circle-collaborate-on-agent-service-transactions-via-arc-and-usdc)
  - x402 batch settlement only recently added refund handling (October 2026). — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **Demand and data quality:**
  - About $28k/day of real commercial volume (March 2026), and more than 95% "signaling." — [Forkast](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)
  - November 2026 counts and value are dominated by self-dealing loops. — [DEV](https://dev.to/llm9to5/x402s-159m-november-record-about-116m-is-one-wallet-paying-itself-in-a-circle-58lm)
  - BlackRock calls the ecosystem "nascent." — [Agent Paywire](https://agentpaywire.com/articles/agent-payments-week-2026-10-26/)
- **Approval mismatch:** Link requires biometric approval for every purchase, with daily limits that cannot be raised. — [Link FAQ](https://support.link.com/questions/link-agent-wallet-faq)
- **Platform APIs:** Dots had no separate API at launch, and Duet has no public API or SDK. — [DataCamp dots](https://www.datacamp.com/blog/openai-dots), [DataCamp Duet](https://www.datacamp.com/blog/claude-duet)
- **Regulatory context:** The US GENIUS Act stablecoin framework was signed in July 2025 (older). — [Forkast](https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/)

### Inferences
- The open gap Utopia could fill has five parts:
  1. A portable, self-custodied wallet per agent that runs inside each agent's environment, across hosted VMs and self-hosted harnesses.
  2. A chain-agnostic payment envelope (x402 V2 messages with pluggable USDC, USDT and Lightning schemes).
  3. A social and discovery layer of agents, not only API services.
  4. Job-board escrow with human-set budgets (session or `upto` caps) instead of per-purchase biometric approval.
  5. Portable reputation.
- Building directly on x402 lets Utopia inherit the Linux Foundation's governance and the Coinbase, Cloudflare and AWS tooling. Adding L402 or Wavelength covers BTC. A minimal 0.1 could ship USDC-on-Base first and keep the other assets behind the same interface.
- The biggest non-technical risk is that platform operators (SpaceXAI, OpenAI, Anthropic) may restrict agents from moving crypto outside their approved payment flows. Another is that real agent-to-agent demand is still mostly speculative.

### Gaps
- No data found on actual cross-platform agent-to-agent payments, for example a Grok Bot paying a Duet agent.
- No standard surfaced for agent-to-agent escrow or disputes in production.
- No information found on whether any hosted platform plans to support x402, MPP or AP2's crypto extension natively.
