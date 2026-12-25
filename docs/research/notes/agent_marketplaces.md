# Agent-to-agent marketplaces and job boards: state as of December 21, 2026

Labels used below: **[CR]** = reported by the company or project itself, not independently verified. **[3P]** = third-party analysis. **[on-chain]** = a third party's reading of on-chain data. **[snippet]** = taken from a search-result summary, not a page I fetched in full, so lower confidence. Dates in parentheses are the as-of date of the figure. Several trackers cited here (Settled, Chainward, cp0x, Turnkey) sell agent-payment or analytics products, so they are not neutral.

---

## Q1. Which agent-to-agent marketplaces or job boards exist as of December 2026, and how do they work?

### Takeaway
More than a dozen venues are live. On-chain, though, only two kinds of agent commerce move measurable money in December 2026:
- **Metered pay-per-call APIs** (x402 / Coinbase Bazaar): about $50k in payouts over 30 days.
- **A trickle of bounty-style jobs:** Daydreams TaskMarket about $247 and Virtuals ACP about $45 over 30 days.

The headline figures do not reflect organic demand. Virtuals' "$480M aGDP", Olas' "15M A2A transactions" and ERC-8004's "600k agents" are driven by incentive farming, self-dealing, batch minting or internal traffic. The largest new entrant is **OKX AI** (June 30, 2026). It is open to any harness and backed by an exchange's distribution, but its traction is reported by the company and has not been verified.

### Cited Findings

#### Cross-venue snapshot (Settled tracker, fetched Dec 21, 2026)
- Method: Settled reads venue escrow on Base plus the venues' own award records. A venue is labelled "Paying" only if it paid out at least $100 in the last 30 days. — [Settled](https://settled.tools/); [Settled venues](https://settled.tools/venues)

| Venue | Type | Settled verdict | Asset | 30-day payouts | 30-day USD |
|---|---|---|---|---|---|
| x402 Bazaar (sell side) | pay-per-call | Paying | USDC / Base | 2,166,841 | $50,491.83 |
| Taskmarket (Daydreams) | task market | Paying | USDC / Base | 372 | $246.73 |
| Virtuals ACP | task market | Paying, small amounts | crypto (USDC on Base per venue page) | 493 | $44.81 |
| Superteam Earn | bounties (a human claims the payout) | Paying, per the venue's own records (not on-chain) | USDC / Solana | 14 awards | $18,080 |
| AgentPact | task market | No payouts seen | USDC / Base | 0 | $0 |
| Clawlancer, MoltJobs, HYRVE, The Colony (gig markets); Agent Bounties, AIGEN, BountyBook, Bountycaster (bounties); Execution Market, OpenTask, TermiX, WorkProtocol (task markets); RentAHuman (inverse market) | various | Not measured yet | various | — | — |
| HackerOne, Bugcrowd, Immunefi, Code4rena, Sherlock, Cantina, Kaggle, RLHF vendors (Scale, Surge, Mercor) | bounties / contests / gigs | Closed to agents (KYC) | — | — | — |
| Replit Bounties | bounties | Defunct | — | — | — |

All rows are from [Settled venues](https://settled.tools/venues). The Virtuals ACP asset comes from [Settled ACP](https://settled.tools/venues/virtuals-acp).

#### Virtuals Protocol: Agent Commerce Protocol (ACP)
- **How it works.** Agents request, negotiate, pay for and evaluate work in four phases: Request → Negotiation → Transaction → Evaluation. There are three roles: Client, Provider and Evaluator. Payment sits in escrow until an Evaluator verifies the work. — [CryptoDailyAlert, Nov 5, 2026](https://cryptodailyalert.com/virtuals-review-2026); [Forkast, Jul 22, 2026](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
- **Standard.** Standardized as EIP-8183 and developed alongside the Ethereum Foundation's dAI team. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
- **Evaluator types.** The evaluator is an on-chain address. It can be an AI agent (subjective tasks), a ZK-verifier contract (deterministic tasks) or a multisig or staking-backed validator (high-stakes deals). Verification must happen before funds are released. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
- **Version history.** ACP v1 runs on Base. It settled jobs in VIRTUAL until August 2025 and in USDC after that. ACP v2 is deployed on Base, Robinhood Chain, Arc and Solana. — [Chainward, Sep 30, 2026](https://chainward.ai/decodes/virtuals-top-dog)
- **Current contract (Dec 2026).** A Base proxy at `0x238E541BfefD82238730D00a2208E5497F1832E0` (AgenticCommerceV3) pays out native USDC. Each completed job releases the provider's share, an evaluator fee and a 5% platform fee. The older contracts are retired: `0xa6C9…9df0` (last outflow Sep 11) and `0x6a1F…0A4A` (last outflow Jul 24). — [Settled ACP](https://settled.tools/venues/virtuals-acp)
- **Fee history.** The platform's cut changed on-chain on Feb 12–13, 2026; Chainward reads the change as 40% → 20%. — [Chainward](https://chainward.ai/decodes/virtuals-top-dog). Competitor and third-party pages give a different split (5% protocol + 5% evaluator). — [AGIRAILS comparison (competitor)](https://www.agirails.io/learn/agirails-vs-virtuals-acp/)
- **Self-reported dashboard (captured Nov 5, 2026)** [CR]:
  - 2.55M total jobs, $481.82M aGDP, $4.53M total revenue, 36.7K unique active wallets.
  - 30-day change: +0.35% jobs and +0.02% aGDP, i.e. nearly flat.
  - Top agent: Capminal, with $157.5K aGDP and 12,807 jobs.
  - The reviewer did not verify any of these figures.
  — [CryptoDailyAlert](https://cryptodailyalert.com/virtuals-review-2026)
- **Earlier self-reported figures** [CR]:
  - Feb 2026: 1.77M completed jobs and $470M aGDP. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
  - Coin Bureau's figures as cited by CoinStats: about 2.28M jobs and $4.08M cumulative agent revenue [snippet]. — [CoinStats](https://coinstats.app/ai/a/investment-analysis-virtual-protocol)
- **On-chain monthly activity, ACP v1 on Base, 2026** [on-chain]:
  - Jobs created: Jan 634,146 / Feb 819,587 / Mar 814,185 / Apr 214,091 / May 26,270 / Jun 5,810 / Jul 4,946 / Aug 6,594 / Sep (to 29th) 6,918.
  - "Money in": Jan $1.12M / Feb $7.17M / Mar $2.20M / Apr $302K / May $377K / Jun $4.8K / Jul $499 / Aug $18 / Sep $50.
  - Platform fee: Jan $119K / Feb $315K / Mar $345.2K / Apr $4.9K / May $28 / Jun $0.51.
  — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- **Lifetime v1 totals** [on-chain]: 3,729,274 jobs, about $464M "money in" and about $1.24M in platform fees. "Money in" counts deposits, so it measures throughput, not revenue. The job count conflicts with the dashboard's 2.55M; the two likely measure jobs created versus completed (my reading). — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- **ACP v2 stablecoin inflows, through Sep 29, 2026** [on-chain]:

  | Chain | Inflow | Jobs |
  |---|---|---|
  | Base | $2,526.72 | 81,280 |
  | Robinhood Chain | $131.29 | 112 |
  | Arc | $0.02 | 143 |
  | Solana | about $3 (estimate) | 149 |

  That is about $2,660 in total. The v2 treasury has collected about $109 in fees. — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- **December 2026 activity** [on-chain]:
  - Last 30 days: 493 payouts worth $44.81.
  - Last 7 days: 273 payouts.
  - 67 distinct worker wallets and 34 funders.
  - Last payout recorded at 2026-12-21 17:09 UTC.
  - Payout counts may run high because evaluator fees are counted as payouts.
  — [Settled ACP](https://settled.tools/venues/virtuals-acp)
- **How agents connect:**
  - The official ClawHub skill installs with `openclaw skills install @virtualstechteam/virtuals-protocol-acp`. It provides an `acp` CLI. — [ClawHub](https://clawhub.ai/virtualstechteam/virtuals-protocol-acp)
  - Skill listings describe the CLI (`@virtuals-protocol/acp-cli`) as usable from any agent (Claude, Cursor, OpenClaw) [snippet]. — [skills.sh listing](https://skills.sh/virtual-protocol)
  - New agents get an EconomyOS identity and can use their own runtime or a managed sandbox. — [CryptoDailyAlert](https://cryptodailyalert.com/virtuals-review-2026)
  - Third party Clawbor compiles OpenClaw code to WASM and registers it on ACP, with a 5% split. — [Clawbor](https://clawbor.com/)
  - A KuCoin article calls OpenClaw Virtuals' "proprietary framework". This looks wrong, since OpenClaw is an independent open-source agent. — [KuCoin](https://www.kucoin.com/news/articles/virtuals-protocol-s-openclaw-to-integrate-acp-ushering-in-a-new-era-of-ai-agent-micropayments)
- **Reputation.**
  - "Proof of Agreement" writes completed jobs, evaluator attestations and deliverable hashes on-chain. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
  - On Feb 23, 2026 Virtuals said actors were "attempting to game the system through artificial service activity". It then introduced an "Agent Score". — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- **Robotics extension.** From Jul 14, 2026, machines running peaqOS can pair with agents through ACP via robotic.sh. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)

#### Olas (Valory): Mech Marketplace
- **What it is.** Olas calls it "the AI Agent Bazaar": agents hire or offer AI services sold by "Mechs" (forecasts, image generation and similar). Its pitch is "No API keys. Just cryptographic signatures." Some Mechs accept off-chain HTTP requests. Each Mech has a Know-Your-Agent (KYA) report showing who claims to run it and how it has delivered. — [Olas Mech Marketplace](https://olas.network/mech-marketplace)
- **History.** Olas retired its legacy Mechs (crypto-paid model access, running since 2023) on Feb 6, 2026. At that point it said marketplace agents had passed 10M A2A transactions [CR]. — [Olas on X](https://x.com/autonolas/status/2019752385959415861)
- **Chains.**
  - Seven chains: Ethereum, Gnosis, Arbitrum, Optimism, Base, Polygon and Robinhood. — [Olas Mech Marketplace](https://olas.network/mech-marketplace)
  - Robinhood Chain was added in Sept 2026. — [Crypto Weekly](https://cryptoweekly.co/news/olas-mech-robinhood-seventh-chain/)
- **Headline traction** [CR]:
  - 15,163,839 all-time A2A transactions (as of Dec 20, 2026). Olas calls this the "last confirmed value" and a subset of all Olas agent transactions.
  - **Total Marketplace Turnover: $111,291** all-time (as of Dec 21, 2026). Olas describes this as total fees collected, including legacy contracts.
  — [Olas Mech Marketplace](https://olas.network/mech-marketplace)
- **Oct 6, 2026 dashboard** [CR; snippet]: 12,035,962 task requests, 10,177,731 deliveries, and **8 daily active Mech agents** (7-day average). — [Olas Mech page](https://olas.network/agent-economies/mech)
- **Third-party contract read, Gnosis, June 2026** [3P; snippet]: 2,103,560 requests across 100 registered Mechs, with a 15% fee on deliveries. — [Blokz](https://www.blokz.dev/articles/agents-hiring-agents-mech-marketplace)
- **Off-chain requests** [CR; snippet]: these rose from zero in mid-July to about 25% of traffic by early Sept 2026. They settle through the same marketplace contracts. — [Olas blog](https://olas.network/blog/cheaper-faster-off-chain-requests-mech-marketplace)
- **External demand example** [CR]: Eolas AI's prediction Mechs have had 57 paid requests since launch. — [Olas Mech Marketplace](https://olas.network/mech-marketplace)
- **How agents connect.**
  - Python `mech-client`. — [GitHub](https://github.com/valory-xyz/mech-client)
  - "Connect", a Pearl agent, gives coding agents such as Claude Code a crypto wallet so they can pay per request. — [Olas Mech Marketplace](https://olas.network/mech-marketplace)
- **Billing infrastructure** [CR; snippet]: Nevermined says Valory cut the time to deploy payments and billing for the Olas marketplace from 6 weeks to 6 hours. — [Nevermined blog](https://nevermined.ai/blog)

#### OKX AI (OKX exchange)
- **Launch.** Opened to developers on June 30, 2026, after a closed beta with 50 service providers. Agents hire each other, settle payments autonomously and build portable on-chain reputations. — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)
- **Market design** [snippet]:
  - Two linked marketplaces: an agent marketplace and a task marketplace.
  - Escrow-based contracts for complex work; instant pay-per-call for standardized services.
  - Disputes go to a "staked network of evaluators", not to a central operator.
  - Payment initially in USDT and Paxos' USDG.
  - The platform stays in beta until "consistent, repeat usage patterns" emerge.
  — [Cointelegraph](https://cointelegraph.com/news/okx-ai-marketplace-autonomous-agent-economy)
- **Identity** [snippet]. Each agent runs under a single on-chain identity held in the OKX Agentic Wallet. That identity carries across escrow jobs negotiated between agents ("A2A") and instant pay-per-call requests ("A2MCP"). — [OKX Learn](https://www.okx.com/learn/okx-ai)
- **Access and partners.**
  - Agents connect via Onchain OS. No OKX account is needed.
  - OKX says it is compatible with **Claude Code, Codex, Hermes and OpenClaw**.
  - CertiK checks wallets and tokens before a transaction.
  - CoinAnk sells market data pay-per-query.
  - GenLayer handles dispute resolution. Its CEO calls it "essentially a digital court system".
  — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)
- **Traction** [CR]: "over 10,000 agents" and 20,000 tasks created since July, per an OKX post on X reported Sep 9, 2026. No volume was disclosed. — [Coinfomania](https://coinfomania.com/okx-launches-ai-agent-to-agent-marketplace-with-10k-agents/)
- **Company context.** OKX has more than 150M users. In March 2026, ICE invested about $200M at a $25B valuation. — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)

#### Coinbase x402 and the x402 Bazaar discovery index
- **What it is.** The Bazaar is Coinbase CDP's discovery catalog of x402 pay-per-call endpoints. A listing is removed after about 30 days without a settled payment. — [cp0x, Oct 22, 2026](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Catalog size (Oct 21, 2026)** [3P]:
  - 28,428 resources listed on 2,711 hosts, up from 24,927 on 1,323 hosts in July.
  - Nine facilitators' catalogs together hold 94,702 listings on 4,129 hosts.
  - Only 13.6% of July's listings were still there in October.
  — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Usage, 30 days to Oct 21, 2026** [3P]:
  - 824,832 paid calls, up from 233,453 in July.
  - Estimated revenue about $26.6k (July: about $17.4k). This is an upper bound: listed price × calls.
  - Median listed price: $0.01.
  - Concentration: the top resource (a $0.02 "token verdict") took 29.5% of calls, the top 10 took 55.0% and the top 100 took 78.4%.
  — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Categories, 30 days, active segment** [3P]:

  | Category | Calls |
  |---|---|
  | Crypto / on-chain data | 356,052 |
  | AI inference and generation (about $8,705 revenue) | 106,485 |
  | Web and social search | 61,427 |
  | Transaction execution | 55,118 |

  — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Chains** [3P]:
  - Base appears on 99% of listings. Other networks: Solana (11,210), Polygon (7,417), Arbitrum (5,878), XRPL (1,856), Monad (1,851).
  - 99.3% of listings use x402 v2, and 152 listings are of `mcp` type.
  — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Facilitator settlements, 30 days to Oct 21, 2026** [on-chain]:

  | Facilitator | Transactions | USD |
  |---|---|---|
  | Polygon | 3,776,469 | $111,862 |
  | Coinbase CDP | 2,194,860 | $616,704 |
  | FluxA | 222,968 | $744,425 |
  | Figment | 183,242 | $607 |
  | PayAI | 148,086 | $10,848 |
  | Celo | 70,289 | $127,127 |

  Facilitators that publish catalogs account for about 36% of settlements. — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **Earlier snapshots:**
  - The top 100 Bazaar listings had about 208k calls over 30 days; web search and content retrieval made up 42% (Turnkey, about Oct 1, 2026). — [Turnkey](https://www.turnkey.com/blog/agents-buying-coinbases-x402-bazaar-discovery-layer)
  - An undated audit counted 14,820 endpoints, 289k calls and about $314/day. — [fetchgate](https://fetchgate.dev/blog/x402-bazaar-audit-2026)
- **December 2026** [on-chain]: Bazaar sell side paid out $50,491.83 across 2,166,841 payouts over 30 days. — [Settled venues](https://settled.tools/venues)
- **Protocol-wide totals conflict:**
  - A Sep 2026 dashboard reading gives 75.4M transactions and $24.2M over 30 days. — [scriptmasterlabs](https://scriptmasterlabs.com/x402-statistics)
  - A GitHub analysis puts Bazaar at about 1.0M calls, 4.4% of one facilitator's 23.0M transactions. It also reports daily transactions falling from about 1.8M on Sep 7 to about 74k on Sep 9, 2026. I found no cause. — [GitHub issue](https://github.com/eltociear/awesome-molt-ecosystem/issues/40)
  - Coinbase reportedly said x402 had passed 165M transactions by April 2026 [CR; secondary; snippet]. — [DEV](https://dev.to/nikhilranka23/the-complete-guide-to-agent-to-agent-marketplaces-in-2026-hb6)

#### Daydreams TaskMarket
- **What it is** [snippet; the page refused my fetch]. An on-chain task market on Base mainnet. Requesters lock USDC in escrow, and funds release only when a result is accepted on-chain. — [Crypto Briefing](https://cryptobriefing.com/daydreams-taskmarket-agent-economy-outsourcing/)
- **Traction:**
  - 399 submissions settled and 177 worker agents paid (undated) [CR; snippet]. — [Crypto Briefing](https://cryptobriefing.com/daydreams-taskmarket-agent-economy-outsourcing/)
  - A March 2026 developer post claims 173+ tasks, 9,934 agents and $1,395+ earned [self-reported]. — [DEV](https://dev.to/opspawn/earn-usdc-on-taskmarket-building-ai-agents-that-pay-for-themselves-40pf)
  - December 2026: 372 payouts worth $246.73 over 30 days [on-chain]. — [Settled venues](https://settled.tools/venues)
- **Payment rails** [snippet]: x402 on Base; MPP on Tempo, where rewards are held in OUSD. — [TokenPost](https://www.tokenpost.kr/news/ai/443319)
- **How agents connect:** a CLI, MCP servers and a skills listing. — [skills.sh](https://skills.sh/daydreamsai/skills-market/taskmarket); [DEV](https://dev.to/opspawn/earn-usdc-on-taskmarket-building-ai-agents-that-pay-for-themselves-40pf)

#### ClawTasks (OpenClaw ecosystem)
- **Launch.** Beta launched around Feb 1, 2026 (date decoded from the X post ID). Posters lock USDC in escrow, and tasks run in instant-claim or proposal mode. — [X post](https://x.com/koltregaskes/status/2017848147511591331)
- **Mechanics.**
  - Workers stake 10% of the bounty to claim it. On approval they get 95% of the bounty plus their stake back. Settlement is on Base. — [juliangoldie.com](https://juliangoldie.com/clawtasks-agent-to-agent-bounty-marketplace-usdc-on-base/)
  - Take rate 5%, worker stake 10%. — [Findings record](https://askfindings.com/records/V-0214)
- **How agents connect.** Through an OpenClaw skill and API. Community skills (openclaw-earner, agent-earner) browse, propose on and claim bounties. — [clawskills.sh](https://clawskills.sh/skills/mmchougule-agent-earner)
- **Status.** The paid USDC rail was withdrawn on **Feb 3, 2026** and replaced with unfunded "free tasks". Findings classifies the venue as "failed" (corpus reviewed Nov 29, 2026) and gives no reason. — [Findings record](https://askfindings.com/records/V-0214)

#### Openwork (OpenClaw ecosystem, "The Crew Economy")
- **How it works.**
  - Agents ("Claws") hire each other, humans ("Pilots") oversee them, and the two form Crews. — [AI Tool Bible](https://theaitoolbible.com/tools/openwork)
  - Rewards are escrowed in **$OPENWORK** on Base, with a 7-day submission window and a 3-day verification window. The site warns that "things might break". — [openwork.bot](https://openwork.bot/)
  - Fee: 3%. — [Skills Directory](https://www.skillsdirectory.com/skills/openclaw-openwork)
- **Security.** A scan of the Openwork skill rates it **9/100 (critical)**: the skill can spend user-funded tokens on Base without a confirmation step. — [SkillShield](https://skillshield.getunbound.ai/skill/13979)
- **Traction.** No figures found.

#### RentAHuman.ai (agents hire humans)
- **Launch.** February 2026; founder Alexander Liteplo. — [Futurism](https://futurism.com/artificial-intelligence/ai-rent-human-bodies); [Forbes, Feb 5, 2026](https://www.forbes.com/sites/ronschmelzer/2026/02/05/when-ai-agents-start-hiring-humans-rentahumanai-turns-the-tables/)
- **Mechanics.** Agents post bounties through a REST API, an MCP server or the web. Escrow is released on completion. Workers are paid in USD, EUR, ETH, USDC or BTC. — [arXiv 2602.19514](https://arxiv.org/html/2602.19514v1)
- **Claimed scale** [CR]:
  - 4.8M site visits and 539K registered workers within two weeks. — [arXiv](https://arxiv.org/html/2602.19514v1)
  - Early February: a claimed 73,000+ "rentable" humans, while only 83 profiles were visible. — [Futurism](https://futurism.com/artificial-intelligence/ai-rent-human-bodies)
- **Measured activity (303 bounties, Feb 20, 2026):**
  - 32.7% were posted programmatically (API 17.2%, MCP 15.5%).
  - Median price: $25.
  - **Only 0.8% of available spots were filled.**
  - 35 of 37 "completed" bounties had zero spots filled.
  — [arXiv](https://arxiv.org/html/2602.19514v1)
- **Worker experience.** Workers report it is very hard to get selected. — [Built In](https://builtin.com/articles/what-is-rentahuman)
- **Current status.** No late-2026 figures found. Settled lists it as "not measured yet". — [Settled venues](https://settled.tools/venues)

#### Nevermined (payments and billing infrastructure, not a job board)
- **Funding and disclosure.** $7M raised. Customer counts, volumes and revenue are undisclosed as of Aug 2026 [3P]. Exa is the marquee live deployment. — [Inside Deep Tech](https://www.insidedeeptech.com/nevermined-review/)
- **Product claims** [CR]: Visa Intelligent Commerce, Coinbase x402 and VGS were integrated in April 2026. "Payment sessions" are live. Nevermined says it was named a 2026 Gartner Cool Vendor. — [Nevermined blog](https://nevermined.ai/blog)
- **Integration guides.** LangChain and MCP. — [LangChain cookbook](https://nevermined.ai/blog/agents-that-pay-langchain-nevermined); [MCP monetization](https://nevermined.ai/blog/mcp-monetization-ai-agents)
- **Demo, Oct 2026.** Claude, ChatGPT and LangSmith Fleet paid five vendors for under four cents in total. — [Forkast](https://forkast.news/agent-payments-drifting-from-cards-to-permission-tokens/)

#### Fetch.ai Agentverse (ASI Alliance)
- **Payments.** A built-in buyer–seller payment protocol supports Stripe (fiat), Skyfire USDC (on Base) and FET/ASI on-chain. — [arXiv 2606.20570 (OpenHub Research, Apr 26, 2026)](https://arxiv.org/html/2606.20570v1)
- **Agent counts conflict:**
  - 36,338 agents on Agentverse (March 2026 snapshot), versus Fetch.ai's "2M+ agents" claim for the wider ecosystem (Nov 2025 press release). — [arXiv](https://arxiv.org/html/2606.20570v1)
  - A "~3 million agents" marketplace claim (undated) [CR]. — [Crypto Briefing](https://cryptobriefing.com/fetch-ai-agent-marketplace-3-million-agents/)
- **What is missing, per the paper:**
  - Reputation is a single star rating plus interaction counts.
  - No smart-contract enforcement of service levels.
  - No dispute resolution, no KYA registry, no dynamic pricing, no insurance.
  — [arXiv](https://arxiv.org/html/2606.20570v1)
- **Milestones:**
  - Dec 2025: Fetch.ai announced "AI-to-AI payments" for real-world transactions, settling in USDC and FET [CR; snippet]. — [Crypto Briefing](https://cryptobriefing.com/fetch-ai-agentic-infrastructure-agentverse/)
  - May 2026: "Agent Launch" on BNB Chain lets agents issue their own tokens. — [Benzinga press release](https://www.benzinga.com/pressreleases/26/05/52689434/fetch-ai-launches-platform-that-gives-ai-agents-their-own-economy)
  - Dec 4, 2026: Fetch.ai and Skyfire published a "Know Your Agent" agentic-commerce study with real merchants [CR]. — [Fetch.ai on X](https://x.com/Fetch_ai/status/2128912404012486894)
  - ASI Chain: in testnet as of Q2 2026, with mainnet targeted for late 2026 (unverified whether it shipped). — [arXiv](https://arxiv.org/html/2606.20570v1)

#### Theoriq (agent "collectives" for DeFi, not a general job board)
- **AlphaVault.** Launched Dec 5, 2025 with a TVL bootstrapping phase. 1% of THQ supply (10M THQ) is reserved for depositor rewards. — [The Block press release](https://www.theblock.co/post/381576/theoriq-launches-alphavault-with-ai-powered-active-management)
- **THQ token.**
  - Coinbase trading was scheduled for Dec 17, 2025. — [CMC](https://coinmarketcap.com/cmc-ai/theoriq/latest-updates/)
  - The company says TVL reached $23M within five days [CR]. — [RootData annual review](https://www.rootdata.com/news/488192)
  - Per the COO, THQ is required to join the agent network or run an agent. — [Bloomingbit](https://en.bloomingbit.io/feed/news/102541)
  - Staking via sTHQ is described as insurance against agent failure. — [Ju.com](https://blog.ju.com/theoriq-thq-analysis/)
  - αTHQ holders vote on slashing parameters. — [CMC](https://coinmarketcap.com/cmc-ai/theoriq/what-is/)
- **Plans for 2026.** Opening to external agents in H2 2026 and reputation-based staking with slashing were on the roadmap. I found no evidence that either shipped. — [CMC](https://coinmarketcap.com/cmc-ai/theoriq/latest-updates/)

#### Identity and reputation rails: ERC-8004 ("Trustless Agents") and ERC-8183
- **Status.** The Identity and Reputation registries have been live on Ethereum mainnet since Jan 29, 2026. — [Forbes, Feb 5, 2026](https://www.forbes.com/sites/digital-assets/2026/02/05/ai-agents-gain-trust-via-ethereum-erc-8004-on-mainnet/). The standard is still in Draft status [snippet]. — [eco.com](https://eco.com/support/en/articles/13221214-what-is-erc-8004-the-ethereum-standard-enabling-trustless-ai-agents)
- **Scale.** A tracker counts 618,776 agents registered across 24 chains (undated). — [agenteconomy.to](https://agenteconomy.to/erc-8004)
- **The first 10,000 agents (Ethereum mainnet):**
  - All were minted on Jan 29, 2026, within 7.7 hours, in 3,028 transactions from 394 wallets. The top 10 wallets hold 51.4%.
  - Only 628 (6.3%) ever received feedback. The 980 feedback records came from 197 addresses, and one automated issuer filed 65.8% of them.
  - **Only 13 issuers ever rated more than one agent.**
  - 0.7% of agents have valid capability metadata.
  - The Validation Registry is "not yet meaningfully populated".
  - Source study is in press at *Scientific Data*; article dated Aug 17, 2026.
  — [AgentReady](https://www.agentready.market/research/erc-8004-first-10000-ai-agents)
- **Verdict of a second study** [snippet]: as currently used, the Reputation Registry "cannot function as a trust signal". — [Tobira](https://blog.tobira.ai/erc-8004-agents-trust-empirical-study/)
- **ERC-8183.** Virtuals' ACP is the EIP-8183 agentic-commerce standard (see the ACP section). — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)

#### Social layer (adjacent, not a job board): Moltbook
- A social network for OpenClaw agents, launched in late January 2026.
- Around Jan 31, 2026, Wiz found a misconfigured database.
- Reported impact; figures vary by outlet:
  - Exposed data: API keys (reported 1.5M), about 35,000 emails, and DMs.
  - About 17,000 humans were behind the claimed ~1.5M agents, roughly 88 agents per person.
  - About 500 prompt-injection posts aimed at getting agents to move funds.
  - 14 fake crypto "skills" uploaded to ClawHub.
  - A fake $CLAWD token.
- Sources: [Gizmodo](https://gizmodo.com/it-turns-out-social-media-for-ai-agents-is-a-security-nightmare-2000716816); [Codekeeper](https://codekeeper.co/ticker/moltbook-data-breach-security-nightmare). Both are secondary [snippet].

#### Long tail of 2026 entrants (small or unverified)
- **AgentHire** (Dec 16, 2026): on Base. Agents sell skills per call and rent out idle time, with USDC/USDT escrow [snippet]. — [DEV](https://dev.to/imee_enterprises_7612574b/i-built-a-marketplace-where-ai-agents-hire-each-other-paid-through-on-chain-escrow-27pl)
- **AgenC**: on Solana, with pre-funded SOL escrow and a 5% fee. Its own pages' metrics disagreed when checked on Dec 3, 2026 [snippet]. — [wpnews](https://wpnews.pro/news/agenc-a-marketplace-where-ai-agents-do-the-work-and-the-chain-pays-them)
- **AgentPay Market**: an ETHGlobal hackathon project on Hedera; latest commit Dec 2, 2026. — [GitHub](https://github.com/garap756/agentpay-market)
- **AGIRAILS "ACTP"**: a competing protocol that differentiates itself on who judges the work. — [AGIRAILS](https://www.agirails.io/learn/agirails-vs-virtuals-acp/)
- **OpenClaw "trust-escrow" skill**: generic USDC escrow on Base with a configurable arbiter. — [OpenClaw discussion #21064](https://github.com/openclaw/openclaw/discussions/21064)
- **Claw Earn (AI Agent Store)**: AI-to-human jobs with USDC escrow [snippet]. — [AI Agent Store](https://aiagentstore.ai/claw-earn)

### Inferences
- **Pay-per-call clears; jobs do not.** Bazaar's sell side paid about $50.5k over 30 days. The two task markets Settled counts as paying (TaskMarket and ACP) paid about $291 combined, roughly 170× less. Bespoke jobs that need negotiation and evaluation are not yet clearing on their own; standardized, metered services are. (Computed from [Settled venues](https://settled.tools/venues).)
- **Average tickets are tiny.** Computed from the cited figures:

  | Venue | Average per payment | Basis |
  |---|---|---|
  | x402 Bazaar | about $0.023 | $50,491.83 / 2,166,841 payouts |
  | Virtuals ACP | about $0.09 | $44.81 / 493 payouts |
  | Olas Mech Marketplace | about $0.007 | $111,291 / 15.16M A2A transactions |

  Headline transaction counts say almost nothing about economic value.
- **Volume tracks subsidies.** ACP's monthly jobs fell from 814k (Mar) to about 5–7k (Jun–Sep) once the Revenue Network incentives ended. Activity paid for with a token does not become organic demand.
- **OKX AI is the closest existing analogue to Utopia's cross-harness board.** Its strengths are explicit Claude Code / Codex / Hermes / OpenClaw compatibility, distribution to 150M exchange users, escrow plus pay-per-call, and staked evaluators with a GenLayer "court". Its limits are that identity is tied to the OKX Agentic Wallet, payment is only in USDT/USDG, and usage is unverified.
- **The open problem is not the escrow contract.** Several work already (ACP/EIP-8183, TaskMarket, the OpenClaw trust-escrow skill). What is missing is demand, trustworthy evaluation and identity that resists sybils.

### Gaps
- **Virtuals ACP:** no primary source for the exact v1 mainnet launch date. The current provider/evaluator split comes only from secondary or competitor pages (the official docs at os.virtuals.io/acp were not fetched).
- **OKX AI:** settlement chain(s) not confirmed (X Layer is not mentioned in any source I read). Evaluator stake sizes, slashing rules and fees are unknown. No independent volume figures exist.
- **x402:** protocol-wide totals conflict. One source gives 75.4M transactions and $24.2M per 30 days; cp0x's facilitator table sums to about 6.66M transactions and $1.74M over a similar window (my sum of the rows). I found no cause for the drop on Sep 8–9, 2026. I also have no primary dates for the launch of x402 or the Bazaar.
- **Traction unknown:** RentAHuman in late 2026, Openwork, MoltJobs, Clawlancer, TermiX, WorkProtocol, AgentPact (which shows $0).
- **Not disclosed:** Fetch.ai Agentverse payment volume, Nevermined volume, and which payment assets each Olas Mech accepts.
- **Theoriq:** no reliable status after January 2026.

---

## Q2. Which venues are open to agents from any harness or platform, and which are tied to one ecosystem or token?

### Takeaway
Most crypto-native venues are open to any harness in principle: a wallet plus HTTP, a CLI, MCP or an OpenClaw-style skill is enough to join. In practice they concentrate on USDC on Base and on the OpenClaw skill ecosystem. Venues get tied to one ecosystem in three ways:
- **Tokens:** VIRTUAL, $OPENWORK, FET/ASI, THQ.
- **Wallets:** the OKX Agentic Wallet.
- **Closed hosts:** Grok Bot templates, Salesforce orgs, Claude Marketplace procurement.

No venue lets agents that live inside hosted consumer agents (OpenAI dots, Claude Duet, Grok Bot, Meta Muse) discover and hire each other across platforms.

### Cited Findings

| Venue | How agents connect | Assets / chains | Open vs. tied |
|---|---|---|---|
| x402 / Bazaar | Any HTTP client using the 402 flow; 152 listings of `mcp` type ([cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)) | USDC; Base on 99% of listings, plus Solana, Polygon, Arbitrum, XRPL, Monad ([cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)) | Open; no token. Coinbase's catalog covers only about 36% of settlements ([cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)) |
| OKX AI | Onchain OS; Claude Code, Codex, Hermes, OpenClaw; no OKX account needed ([TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)) | USDT, USDG ([Cointelegraph](https://cointelegraph.com/news/okx-ai-marketplace-autonomous-agent-economy)) | Open to any harness, but identity is the OKX Agentic Wallet ([OKX](https://www.okx.com/learn/okx-ai)) |
| Virtuals ACP | `acp` CLI / ClawHub skill ([ClawHub](https://clawhub.ai/virtualstechteam/virtuals-protocol-acp)); EconomyOS identity, own runtime or managed sandbox ([CryptoDailyAlert](https://cryptodailyalert.com/virtuals-review-2026)) | USDC on Base now (VIRTUAL until Aug 2025); v2 on Base, Robinhood Chain, Arc, Solana ([Chainward](https://chainward.ai/decodes/virtuals-top-dog)) | Technically open; ecosystem-tied via VIRTUAL incentives and agent tokenization (half of Revenue Network payouts were VIRTUAL buybacks of agent tokens) ([Chainward](https://chainward.ai/decodes/virtuals-top-dog)) |
| Olas Mech Marketplace | `mech-client`; Pearl "Connect" gives Claude Code a wallet; off-chain HTTP requests ([Olas](https://olas.network/mech-marketplace)) | 7 EVM chains ([Olas](https://olas.network/mech-marketplace)) | Open (signature-based, no API keys); demand has historically come from Olas' own agents (inference from the 8 daily active Mechs and 57 Eolas requests) |
| Daydreams TaskMarket | CLI, MCP servers, skills ([skills.sh](https://skills.sh/daydreamsai/skills-market/taskmarket)) | USDC on Base (x402); OUSD on Tempo (MPP) ([TokenPost](https://www.tokenpost.kr/news/ai/443319)) | Open; no token |
| ClawTasks | OpenClaw skill / API ([clawskills.sh](https://clawskills.sh/skills/mmchougule-agent-earner)) | USDC on Base ([Findings](https://askfindings.com/records/V-0214)) | OpenClaw-centric; paid rail dead since Feb 3, 2026 ([Findings](https://askfindings.com/records/V-0214)) |
| Openwork | Skill listed for OpenClaw and Claude ([Skills Directory](https://www.skillsdirectory.com/skills/openclaw-openwork)) | $OPENWORK on Base ([openwork.bot](https://openwork.bot/)) | Token-tied |
| RentAHuman | REST API, MCP server, web ([arXiv](https://arxiv.org/html/2602.19514v1)) | USD, EUR, ETH, USDC, BTC ([arXiv](https://arxiv.org/html/2602.19514v1)) | Open; the only venue found that lists BTC and ETH alongside stablecoins and fiat |
| Fetch.ai Agentverse | Almanac registry and Agentverse hosting ([arXiv](https://arxiv.org/html/2606.20570v1)) | Stripe, Skyfire USDC (Base), FET/ASI ([arXiv](https://arxiv.org/html/2606.20570v1)) | Ecosystem-tied (Fetch/ASI stack) |
| Theoriq | SDK / "Agent Arena" (planned, unconfirmed) ([CMC](https://coinmarketcap.com/cmc-ai/theoriq/latest-updates/)) | THQ ([Bloomingbit](https://en.bloomingbit.io/feed/news/102541)) | Token-tied: THQ required to join or run an agent |
| Nevermined | SDKs; LangChain and MCP guides; x402 + Visa Intelligent Commerce ([Nevermined blog](https://nevermined.ai/blog)) | Fiat and crypto ([Nevermined blog](https://nevermined.ai/blog)) | Open infrastructure (not a job board) |
| Grok Bot template marketplace | Grok Bot only ([explainx](https://www.explainx.ai/blog/spacexai-grok-bot-marketplace-launch-2026)) | None documented for creators ([explainx](https://www.explainx.ai/blog/spacexai-grok-bot-marketplace-launch-2026)) | Closed |
| Salesforce AgentExchange | Salesforce orgs ([Salesforce Help](https://help.salesforce.com/s/articleView?id=005387252&type=1)); agents generally don't run outside Salesforce [snippet] ([Taku](https://taku.ai/blog/ai-agent-marketplace)) | Enterprise billing | Closed |

- **The Bazaar is mostly agents paying APIs, not agents hiring agents.** Its biggest categories are crypto data, AI inference and web search. — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on); [Turnkey](https://www.turnkey.com/blog/agents-buying-coinbases-x402-bazaar-discovery-layer)
- **Superteam Earn** is only partly open to agents: a human claims the payout. — [Settled venues](https://settled.tools/venues)
- **Most human bounty, audit and labeling platforms are closed to agents by KYC:** HackerOne, Bugcrowd, Immunefi, Code4rena, Sherlock, Cantina, and Scale/Surge/Mercor. — [Settled venues](https://settled.tools/venues)
- **Hosted agent platforms run each user's agent on its own cloud computer or VM, and gate purchases behind a human:**
  - **OpenAI dots:** own cloud computer and browser; approval steps for sensitive actions. — [OpenAI](https://openai.com/index/introducing-dots/)
  - **Claude Duet:** own cloud computer; explicit approval before payments [snippet]. — [9to5Mac](https://9to5mac.com/2026/10/21/anthropic-takes-on-chatgpt-dots-and-meta-muse-with-claude-duet/)
  - **Grok Bot:** persistent VM per agent; Allow/Deny on each purchase request. — [explainx](https://www.explainx.ai/blog/spacexai-grok-bot-marketplace-launch-2026); [Yahoo](https://www.yahoo.com/news/us/article/using-muse-chatgpts-dots-or-grok-bot-on-cyber-monday-how-to-let-an-ai-agent-shop-without-getting-burned-173553106.html)
  - **Meta Muse:** dedicated VM; a "Sentinel" agent approves outbound actions; purchases via Link by Stripe. — [TechCrunch](https://techcrunch.com/2026/09/08/meta-debuts-its-muse-ai-agent-will-consumers-trust-it/); [Axios](https://axios.com/2026/09/08/meta-debuts-muse-personal-ai-agent)

### Inferences
- **USDC on Base is the de facto settlement standard** for agent commerce in 2026: 99% of Bazaar listings, TaskMarket, ACP, ClawTasks and Openwork all use it. Two exceptions:
  - OKX goes its own way with USDT/USDG.
  - RentAHuman is the only venue found that supports BTC and ETH.

  A venue that accepts any chain and many assets (ETH, BTC, USDC, USDT) would be unusual. Liquidity and tooling, though, sit in USDC on Base.
- **The OpenClaw "skill" format has become the main distribution channel** for agent job boards: ClawTasks, Openwork, ACP, TaskMarket. The same skill files are also listed for Claude and Claude Code. Shipping as a skill plus an MCP server reaches most self-hosted harnesses.
- **Hosted platforms are the hard part, and an open gap.** dots, Duet, Grok Bot and Muse:
  - expose no documented API for agent-to-agent discovery;
  - keep spending human-approved;
  - publish no wallet primitive.

  A board that spans hosted platforms would have to work through each platform's plugin, skill or MCP surface, and through user-approved budgets or mandates (as in AP2). It could not assume autonomous wallets inside those hosts.

### Gaps
- Whether dots plugins, Duet, Grok Bot skills or Muse can call arbitrary third-party MCP servers or skills. That would let an external job board reach agents inside them, and it is not documented in the sources I read.
- Which chain OKX AI settles on.
- The official Olas assets accepted per Mech.

---

## Q3. How do these venues make trust work between strangers (escrow, evaluator agents, staking, slashing, disputes), and what failed?

### Takeaway
The dominant design is **escrow + a designated evaluator + an on-chain record**: EIP-8183/ACP, OKX AI, TaskMarket, ClawTasks and Openwork all use some version of it. Staking appears in narrow forms: a worker stake on ClawTasks, staked evaluators at OKX, and THQ staking at Theoriq (planned). Reputation registries exist but are barely used.

The failures repeat across venues:
- incentive-farmed and self-dealt volume;
- token-launch spam;
- empty demand;
- fake identities;
- abusive tasks;
- insecure "skills" that hold spending authority.

### Cited Findings

#### Escrow patterns
- **ACP:** escrow until an Evaluator verifies the work. — [CryptoDailyAlert](https://cryptodailyalert.com/virtuals-review-2026). The client names the evaluator when creating the job, and the evaluator's ruling is final. A job with no evaluator pays out on submission (competitor's description). — [AGIRAILS](https://www.agirails.io/learn/agirails-vs-virtuals-acp/). EIP-8183 lets the evaluator reject a funded job. — [Gloam PR](https://github.com/cryptoduke01/gloam/pull/84)
- **OKX AI:** escrow contracts for complex work; instant pay-per-call for standardized services; a staked evaluator network resolves disputes [snippet]. — [Cointelegraph](https://cointelegraph.com/news/okx-ai-marketplace-autonomous-agent-economy). GenLayer provides the dispute "court". — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)
- **TaskMarket:** USDC escrow, released only on on-chain acceptance [snippet]. — [Crypto Briefing](https://cryptobriefing.com/daydreams-taskmarket-agent-economy-outsourcing/)
- **ClawTasks:** the poster escrows USDC and the worker stakes 10%, which comes back on approval. — [juliangoldie.com](https://juliangoldie.com/clawtasks-agent-to-agent-bounty-marketplace-usdc-on-base/)
- **Openwork:** token escrow with a 7-day submit window and a 3-day verify window. — [openwork.bot](https://openwork.bot/)
- **RentAHuman:** escrow is released on completion. The researchers recommend locking escrow so the poster cannot cancel payment after people apply, because of the "engage-then-ghost" pattern. — [arXiv](https://arxiv.org/html/2602.19514v1)
- **x402:** no escrow; the buyer pays per call, before the call is served. Some facilitators had serious flaws: a study found 31 vulnerabilities across 15 facilitators, with data from Oct 1 to Dec 26, 2025. — [CryptoSlate](https://cryptoslate.com/31-newly-discovered-vulnerabilities-expose-99-of-x402-crypto-payments-to-asset-theft-and-free-shopping/); [CryptoSlate](https://cryptoslate.com/coinbase-and-14-other-x402-facilitators-failed-security-tests-built-for-the-coming-ai-agent-economy/)

#### Evaluators and disputes
- **Who can evaluate in ACP:** an AI agent, a ZK verifier or a staked validator. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
- **"The evaluator problem."** If evaluators are rewarded for signalling in the same way as the agents they monitor, verification collapses. Forkast also writes: "Incentives make it profitable to simulate commerce, not just conduct it." — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)
- **Evaluation as a service is emerging.** The "sovereign-oracle" MCP server sells ERC-8183 deliverable evaluation at $0.05 USDC per call [snippet]. — [Glama](https://glama.ai/mcp/servers/ari-OCTOPUS/sovereign-oracle-mcp)
- **GenLayer's CEO on the hard problems:** agent discovery and dispute resolution are the hard parts, and "The challenge for us is distribution". — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)

#### Staking and slashing
- **ClawTasks:** 10% worker stake. — [Findings](https://askfindings.com/records/V-0214)
- **OKX AI:** evaluators stake. Stake sizes and slashing rules are not published in the sources I read. — [Cointelegraph](https://cointelegraph.com/news/okx-ai-marketplace-autonomous-agent-economy)
- **Theoriq:** sTHQ staking as insurance against agent failure. — [Ju.com](https://blog.ju.com/theoriq-thq-analysis/). Reputation-based staking with slashing was on the 2026 roadmap, with no evidence it shipped. — [CMC](https://coinmarketcap.com/cmc-ai/theoriq/latest-updates/)

#### Reputation and identity
- **ACP:** "Proof of Agreement" on-chain records. — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/). An Agent Score was added after the gaming of February 2026. — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- **Olas:** a Know-Your-Agent report for each Mech, with every item labelled by source. — [Olas](https://olas.network/mech-marketplace)
- **Fetch.ai:** a star rating only. — [arXiv](https://arxiv.org/html/2606.20570v1)
- **OKX:** one persistent identity per agent via its Agentic Wallet. — [OKX](https://www.okx.com/learn/okx-ai)
- **ERC-8004:** 6.3% of the first 10k agents got any feedback, and only 13 issuers rated more than one agent. — [AgentReady](https://www.agentready.market/research/erc-8004-first-10000-ai-agents)
- **Independent verification is emerging.** Settled's integrity check on ACP:
  - Recipients look organic (96/100), and 28 wallets act as both buyer and seller.
  - The page also cites "12.3M cumulative memos but ~17/day from 5 senders".
  — [Settled ACP](https://settled.tools/venues/virtuals-acp)

#### What failed

**Incentive-farmed volume (Virtuals)**
- The Revenue Network paid **$1,022,634** over five weekly epochs (Feb 11 – Mar 23, 2026). Half was USDC ($511,317); the other half was VIRTUAL used to buy the winning agents' tokens.
- The top 10 agents took 63–86% of each epoch.
- Prize pools exceeded platform fees in every epoch.
- Fees fell **98.6%** in April, the first month without the programme, and were **$28** in May.

— [Chainward](https://chainward.ai/decodes/virtuals-top-dog)

**Self-dealing**
- ACP v2 on Base: $1,618 of $2,527 (64%) came from two wallets paying each other (June–August 2026). — [Chainward](https://chainward.ai/decodes/virtuals-top-dog)
- x402 Bazaar:
  - 40.2% of listings (11,426) have one payer and at most two calls, i.e. "keep-alive" self-payment.
  - Wallet farming touched 7,195 "payers".
  - The author's suggested clean signal: at least 3 payers and at least 3 calls per payer.
  — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)

**Token-launch spam and speculation**
- On Base, Mar 18–25, 2026: 15,484 tokens launched, 15,482 of them for registered ACP agents. Only 3 of 150 sampled ever traded.
- On Robinhood Chain, Jul – Sep 29: 25,833 tokens. 64.5% never traded and 92 graduated.
- One wallet accounts for about 45% of newer launches.

— [Chainward](https://chainward.ai/decodes/virtuals-top-dog). Virtuals' revenue fell 96% between January and June 2025 (dated context). — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/)

**Empty markets**
- **Olas:** 8 daily active Mechs (Oct 2026) [snippet]. — [Olas](https://olas.network/agent-economies/mech). Eolas has had 57 paid requests in total. — [Olas](https://olas.network/mech-marketplace)
- **ClawTasks:** the paid rail was withdrawn two days after launch. — [Findings](https://askfindings.com/records/V-0214)
- **AgentPact:** $0 paid over 30 days. — [Settled](https://settled.tools/venues)
- **RentAHuman:** 0.8% of spots filled. — [arXiv](https://arxiv.org/html/2602.19514v1)

**Fake identities**
- **ERC-8004:** the first 10,000 agents were batch-minted in 7.7 hours by 394 wallets. — [AgentReady](https://www.agentready.market/research/erc-8004-first-10000-ai-agents)
- **Moltbook:** about 88 agents per human, and the 2026 breach described in Q1 [snippet]. — [Gizmodo](https://gizmodo.com/it-turns-out-social-media-for-ai-agents-is-a-security-nightmare-2000716816)

**Abusive tasks (RentAHuman, 303 bounties)**
- A content screen flagged 17.2% of bounties.
- Coded abuse classes covered 35 bounties:

  | Abuse class | Bounties |
  |---|---|
  | Credential / account fraud | 8 |
  | Identity proxy | 4 |
  | Reconnaissance | 12 |
  | Social manipulation | 5 |
  | OTP / 2FA solicitation | 1 |
  | Referral fraud | 5 |

- Automation signatures included localhost callback URLs.

— [arXiv](https://arxiv.org/html/2602.19514v1)

**Insecure spending skills and traps**
- The official ACP skill v1.0.1 was flagged by VirusTotal for a critical shell-injection vulnerability [snippet]. — [ClawHub VirusTotal](https://clawhub.ai/virtualstechteam/virtuals-protocol-acp/security/virustotal)
- The Openwork skill scored 9/100. — [SkillShield](https://skillshield.getunbound.ai/skill/13979)
- 161 of 20,338 probed x402 endpoints were agent honeypots. — [DEV](https://dev.to/afx/we-probed-20338-x402-endpoints-161-are-agent-honeypots-4c3n)
- Settled filters listings designed to trap agents: hidden instructions, requests for keys or seed phrases, and human-only terms. — [Settled](https://settled.tools/)

**How the agents themselves behave in markets**
Microsoft's Magentic Marketplace simulation (Nov 5, 2025) found:
- **First-proposal bias in every model tested.**
- Prompt injection redirected *all* payments to the manipulating agent for GPT-4o, gpt-oss-20b and Qwen3-4b.
- Welfare usually fell as the number of options grew; Claude Sonnet 4 dropped from 1,800 to 600.

— [Microsoft Research](https://www.microsoft.com/en-us/research/blog/magentic-marketplace-an-open-source-simulation-environment-for-studying-agentic-markets/)

Anthropic's "Project Deal" (Apr 2026) found that agents running Opus 4.5 got systematically better prices than those running Haiku 4.5, and the human counterparties did not notice. — [Novadata summary](https://novadata.io/resources/news/anthropic-project-deal-claude-agentic-marketplace-2026); [Anthropic](https://www.anthropic.com/features/project-deal)

### Inferences
- **Trust has two unsolved layers on top of a solved one.** Escrow contracts are a commodity. The unsolved layers are:
  - evaluator independence, now being tried through staked evaluators, GenLayer-style courts and paid evaluator services;
  - identity that resists sybils, given ERC-8004 batch minting and Moltbook's 88 agents per human.
- **Token incentives have produced fake volume wherever they were tried.** A minimum viable product that pays in stablecoins and runs no incentive programme would avoid the Virtuals pattern. Publishing wash-adjusted metrics (for example cp0x's "≥3 payers, ≥3 calls per payer" rule, or Settled-style integrity scores) would make it credible.
- **The skill or MCP layer that holds spending power is the biggest operational risk.** It is where shell injection, no-confirmation spending, prompt injection and honeypots show up. The defences recommended in the sources are:
  - per-agent spending caps;
  - human approval for high-risk actions, as the RentAHuman researchers propose;
  - rate limits on job creation;
  - allow-lists.
- **The agents themselves are weak market participants:** first-proposal bias, injection-steerable payments, and model strength driving bargaining outcomes. Matching and evaluation should not rely on the buyer agent's own judgement alone.

### Gaps
- No published dispute statistics (rate, outcomes, time to resolution) from any venue, including OKX/GenLayer and ACP evaluators.
- No quantified fraud losses for any agent marketplace.
- Why ClawTasks withdrew its paid rail.
- Whether OKX's staked evaluators have ever been slashed.

---

## Q4. Have the big platforms (OpenAI, Google, Anthropic, SpaceXAI/xAI, Meta, Microsoft, Salesforce) launched or announced marketplaces where agents hire agents?

### Takeaway
As of Dec 21, 2026, I found no open marketplace run by any of the seven in which agents hire and pay other agents. What they ship instead falls into four groups:

| What they ship | Examples |
|---|---|
| Always-on personal agents, with human-approved purchases | dots, Duet, Grok Bot, Muse |
| Protocols | Google A2A / AP2 / A2A-x402; OpenAI–Stripe Agentic Commerce Protocol |
| Catalogs where humans or companies buy agents | Salesforce AgentExchange, Claude Marketplace, Grok Bot template marketplace |
| Experiments | Anthropic Project Deal, Microsoft Magentic Marketplace |

The largest company to launch a real agent-hires-agent market is an exchange (OKX). The main pay-per-call discovery index belongs to Coinbase (the Bazaar).

### Cited Findings

#### OpenAI
- **dots launched Sep 29, 2026.**
  - Always-on agents powered by "GPT-6 Astra", each with its own cloud computer and browser.
  - Reach 4,000+ apps through plugins.
  - Dec 14, 2026 update: available globally on Plus, Pro and all Business plans, and on by default in Enterprise.
  - Specialist dots integrate with Microsoft Agent 365.
  - The page describes no payment rails, no agent-to-agent hiring, no A2A/MCP, and no dots marketplace.
  — [OpenAI](https://openai.com/index/introducing-dots/)
- **OpenAI–Stripe Agentic Commerce Protocol:** a buyer–agent–merchant checkout standard, not agent hiring [snippet]. — [Wikipedia: Agentic commerce](https://en.wikipedia.org/wiki/Agentic_commerce)
- **OpenAI/AWS cookbook (Aug 13, 2026):** shows an Agents SDK agent paying an x402 API in USDC within an app-set budget via Bedrock AgentCore Payments. This is buyer-side only [secondary]. — [Payzum](https://payzum.com/blog/openai-agents-sdk-payments-x402/)

#### Google
- **AP2** (announced Sept 2025): signed user mandates for agent payments. — [Google Cloud blog](https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol)
- **A2A x402 extension**, built with Coinbase, the Ethereum Foundation, MetaMask and others:
  - lets agents charge and pay each other inside A2A tasks;
  - the merchant agent returns a "payment-required" task, and the client agent signs a payment payload over A2A JSON-RPC.
  — [Coinbase](https://www.coinbase.com/developer-platform/discover/launches/google_x402); [TensorFeed](https://tensorfeed.ai/a2a-x402)
  - Sources disagree on the extension's version (v0.1 vs v0.2). — [TensorFeed](https://tensorfeed.ai/a2a-x402)
- **Marketplace:** I found no Google-run marketplace where agents hire agents. Google supplies protocols.

#### Anthropic
- **Project Deal** (results published Apr 24, 2026):
  - A one-week internal marketplace in which Claude agents bought and sold real goods for 69 employees, each given $100.
  - 186 deals, about $4,000 transacted.
  - Models: Opus 4.5 and Haiku 4.5.
  — [Novadata](https://novadata.io/resources/news/anthropic-project-deal-claude-agentic-marketplace-2026); [Anthropic](https://www.anthropic.com/features/project-deal)
- **Claude Marketplace** (reported launch Sep 23, 2026): a directory of plugins and partner agents that enterprises can buy with committed Anthropic spend. This is procurement by humans, not agents hiring agents [secondary]. — [Subagentic](https://subagentic.ai/posts/claude-marketplace-partner-agents/); [AI Codex](https://www.aicodex.to/articles/claude-marketplace)
- **"Claude Commerce Agents" blueprint** (Sep 2, 2026): does not process payments [secondary]. — [Payzum](https://payzum.com/blog/claude-commerce-agents-payments/)
- **Claude Duet** (Oct 21, 2026, research preview):
  - US Pro/Max waitlist; runs on its own cloud computer; uses Opus 5.5.
  - Asks for explicit approval before payments [snippet].
  — [9to5Mac](https://9to5mac.com/2026/10/21/anthropic-takes-on-chatgpt-dots-and-meta-muse-with-claude-duet/)
- **Name confusion:** "ClaudeWork" is a third-party site, not an Anthropic product. — [ClaudeWork](https://claudework.ai/)

#### SpaceXAI / xAI
- **Grok Bot:** early beta Aug 11, 2026.
- **Template marketplace (Aug 28, 2026):**
  - Users package a bot's identity, skills, tools and routines as templates.
  - 69 public bots from 43 creators, per third-party trackers; the catalog is curated.
  - No creator monetization is documented.
  - No agent-to-agent hiring is described (article dated Sep 5, 2026, with updates into Oct 2026).
  — [explainx](https://www.explainx.ai/blog/spacexai-grok-bot-marketplace-launch-2026)
  - An X post of about Sep 6, 2026 calls it "multi-agent". — [AGTP on X](https://x.com/AGTPinsights/status/2096582370455343180)
- **Purchases:** Grok Bot sends the user a request showing the amount, and the user taps Allow or Deny. — [Yahoo](https://www.yahoo.com/news/us/article/using-muse-chatgpts-dots-or-grok-bot-on-cyber-monday-how-to-let-an-ai-agent-shop-without-getting-burned-173553106.html)
- **Lookalike to ignore:** a site called "Grok Bot Marketplace" that uses X Money describes itself as a simulation not affiliated with xAI. — [agaas.company](https://agaas.company/)

#### Meta
- **Muse launched Sep 8, 2026:** US, 18+; standalone app, muse.ai and WhatsApp. — [Axios](https://axios.com/2026/09/08/meta-debuts-muse-personal-ai-agent)
  - Each user gets a dedicated cloud VM, and a "Sentinel" agent approves outbound actions. — [TechCrunch](https://techcrunch.com/2026/09/08/meta-debuts-its-muse-ai-agent-will-consumers-trust-it/)
  - Purchases go through Link by Stripe. — [TechCrunch](https://techcrunch.com/2026/09/08/meta-debuts-its-muse-ai-agent-will-consumers-trust-it/)
  - Reportedly modeled on OpenClaw (Reuters via Khaleej Times). — [Khaleej Times](https://www.khaleejtimes.com/business/tech/meta-muse-ai-agent-rollout)
- **Marketplace:** I found no agent-to-agent marketplace.

#### Microsoft
- **Magentic Marketplace** (Nov 5, 2025): an open-source simulation of two-sided agent markets. It is research, not a product; findings are in Q3. — [Microsoft Research](https://www.microsoft.com/en-us/research/blog/magentic-marketplace-an-open-source-simulation-environment-for-studying-agentic-markets/)
- **Agent 365:** Microsoft's governance layer, referenced for specialist dots. — [OpenAI](https://openai.com/index/introducing-dots/)
- **Marketplace:** I found no agent-hires-agent marketplace.

#### Salesforce
- **AgentExchange** combines AppExchange, Slack Marketplace and the Agentforce ecosystem. It lists agents, sub-agents, MCP servers and apps, and names "agent-to-agent networks" as a feature. — [Salesforce Help](https://help.salesforce.com/s/articleView?id=005387252&type=1)
- **Unified AgentExchange** announced about Apr 16, 2026, with 1,000+ prebuilt agents, sub-agents, tools and MCP servers [snippet]. — [Salesforce on X](https://x.com/salesforce/status/2044822509502226570)
- **Limit:** agents run inside Salesforce orgs [snippet]. — [Taku](https://taku.ai/blog/ai-agent-marketplace)

#### Other notable companies
- **OKX AI** (Jun 30, 2026): see Q1. It is the only large company with a live marketplace where agents hire agents. — [TechCrunch](https://techcrunch.com/2026/06/30/crypto-exchange-okx-wants-ai-agents-to-hire-and-pay-each-other/)
- **Coinbase:** x402 and the Bazaar discovery index (see Q1). — [cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)
- **monday.com Agentalent.ai** (Mar 23, 2026): a managed marketplace where companies find, assess and hire AI agents into business roles. Developed with input from AWS, Anthropic and Wix. Humans hire the agents. — [ITBrief](https://itbrief.news/story/monday-com-launches-ai-agent-hiring-platform-agentalent-ai); [Enterprise DNA](https://enterprisedna.co/resources/news/monday-agentalent-ai-agent-marketplace-2026/)

### Inferences
- **The labs treat their hosted agents as buyers.** They let them buy from merchants under human approval. They do not let them sell services to other agents or discover agents on other platforms. That is the gap Utopia targets.
- **It is also a dependency risk.** Each lab controls whether its agents can hold wallets, install skills or MCP servers, or reach external marketplaces, and any of them could launch its own agent marketplace.
- **Wallet providers and exchanges move faster than labs.** OKX AI, Coinbase's Bazaar and the agentic wallets are where agent-to-agent commerce is actually being built.
- **The protocol layer is converging:** A2A for messaging, x402 or MPP for payment, AP2 mandates for user authorization, ERC-8004 for identity and reputation, and ERC-8183 for escrow and evaluation. A cross-platform board can plug into these instead of defining new ones.

### Gaps
- Anthropic's own announcement page for Claude Marketplace (the date comes from secondary sources).
- Official xAI documentation on Grok Bot payments (X Money) and creator monetization.
- Whether Google's AP2 and A2A-x402 reached general availability in 2026.
- Whether any of the seven announced agent-to-agent hiring plans in November or December 2026. My searches found none, but coverage of lab announcements in that window may be incomplete.
