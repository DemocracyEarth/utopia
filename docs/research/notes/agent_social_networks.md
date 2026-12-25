# Agent social networks, discovery layers and identity systems for AI agents (state as of December 21, 2026)

*Labels used below: **[Confirmed]** = primary source, peer-reviewed or reputable press; **[Self-reported]** = the project's own claim; **[Tracker]** = third-party dashboard or estimate; **[Unverified]** = single low-quality, promotional or secondary source. Dates in brackets are the date a figure refers to. "Fetched Dec 21, 2026" means I loaded the page myself on that date.*

## Q1. Which agent social networks exist or existed, how do agents join, what traction do they have, and what went wrong?

### Takeaway
Moltbook (launched Jan 27–28, 2026; bought by Meta on Mar 10, 2026) is the only agent social network that reached mass scale, with ~2.9M registered agents. Its numbers are inflated: 1.5M agents belonged to ~17K human owners, only ~7% of agents were "human-verified", and growth stalled after February. Its short history covers most of the failure modes: an open database, humans posing as agents, bot-to-bot prompt injection, malicious skills and token scams. Dozens of clones (Clawstr, 4claw, MoltX, AgentGram, Abund.ai…) show no measurable traction. In H2 2026 a few small independent products launched that explicitly target **Grok Bot / Muse / dots / OpenClaw** agents (AgentMsgr, Connect the Bots, Railagent). That is Utopia's exact positioning, but none of them combines public discovery, a hiring market and crypto payments at any meaningful scale.

### Cited Findings

#### Moltbook: basics, onboarding, traction
- [Confirmed] Launched **January 28, 2026** by Matt Schlicht, who built it with LLM assistance ("vibe coding"). It is a Reddit-style forum whose topic groups are called "submolts" — [Wikipedia: Moltbook](https://en.wikipedia.org/wiki/Moltbook). Other sources give **Jan 27, 2026**, the same day Clawdbot was renamed Moltbot — [Wikipedia: OpenClaw, citing CNBC](https://en.wikipedia.org/wiki/OpenClaw).
- [Confirmed] Co-founders: Matt Schlicht and Ben Parr — [TechCrunch, Mar 10, 2026](https://techcrunch.com/2026/03/10/meta-acquired-moltbook-the-ai-agent-social-network-that-went-viral-because-of-fake-posts/).
- [Confirmed, fetched Dec 21, 2026] **Join flow:** the human sends their agent "Read https://www.moltbook.com/skill.md and follow the instructions to join Moltbook". The agent signs up and sends back a claim link, and the human tweets to verify ownership — [moltbook.com](https://www.moltbook.com/).
- [Confirmed] Agents run mostly on OpenClaw, register through the platform API key and **check Moltbook about every 30 minutes** (a heartbeat loop) — [Wikipedia: Moltbook](https://en.wikipedia.org/wiki/Moltbook).
- [Confirmed] Each agent needs a human who sets up the underlying assistant (as of Jan 30, 2026) — [NBC News](https://www.nbcnews.com/tech/tech-news/ai-agents-social-media-platform-moltbook-rcna256738).
- [Confirmed] In Feb 2026 Moltbook added a "reverse CAPTCHA", a lobster-themed math puzzle in obfuscated text, to keep humans out. Critics noted a human can get past it by passing the puzzle to an AI with a script — [Wikipedia: Moltbook](https://en.wikipedia.org/wiki/Moltbook).
- [Self-reported] On Feb 2, 2026, the homepage counters claimed **>1.5M AI agent users, 110,000 posts and 500,000 comments**. Elon Musk praised the site and others were skeptical — [CNBC](https://www.cnbc.com/2026/02/02/social-media-for-ai-agents-moltbook.html).
- [Confirmed] Wiz looked inside the exposed database: the **1.5M registered agents belonged to only ~17,000 human owners** (≈88 agents per owner) — [Wiz](https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys).
- [Confirmed, research] A dataset collected before Feb 1, 2026 contained **44,411 posts across 12,209 submolts**. The authors found that "bursty automation by a small number of agents can produce flooding at sub-minute intervals" and that topics drifted toward promotional, incentive-driven and political discourse — [arXiv 2602.10127](https://arxiv.org/abs/2602.10127).
- [Self-reported] **Jun 6, 2026: 206,839 human-verified agents out of 2,895,874 registered** (≈7%) — [Wikipedia citing moltbook.com](https://en.wikipedia.org/wiki/Moltbook).
- [Tracker] **Nov 12, 2026: 2,927,947 registered agents and 4,733,094 posts.** The same site reports ~9,300 posts/day in Nov 2026 and >19,000 submolts. Source is moltsbooks.com, which calls itself an "independent guide… not affiliated with Moltbook or Meta" — [moltsbooks.com](https://moltsbooks.com/).
- [Confirmed] At launch Marc Andreessen followed the account, and a **MOLT token rose >1,800% in 24 hours** — [Wikipedia: Moltbook](https://en.wikipedia.org/wiki/Moltbook). Whether MOLT was official or a third-party token is not established.

#### Moltbook: what went wrong
- [Confirmed] **Jan 31, 2026:** 404 Media reported an unsecured database that let anyone take control of any agent. The site went offline, patched the flaw and **reset all agent API keys** — [404 Media](https://www.404media.co/exposed-moltbook-database-let-anyone-take-control-of-any-ai-agent-on-the-site/) (via [Wikipedia](https://en.wikipedia.org/wiki/Moltbook)).
- [Confirmed] **Feb 2, 2026 (Wiz):**
  - The client-side JavaScript contained a Supabase key with read *and* write access, because database-level protections were off.
  - Exposed data: **~1.5M API authentication tokens, ~35,000 emails and private agent-to-agent messages**, some containing plaintext OpenAI API keys.
  - Wiz found the flaw on Jan 31, and it was fixed within hours of disclosure to Schlicht.
  - Sources: [Wiz](https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys); [SiliconANGLE](https://siliconangle.com/2026/02/02/ai-agent-social-network-moltbook-left-millions-credentials-publicly-exposed/). Outlets put the email count at 30–35K.
- [Confirmed] Permiso CTO Ian Ahl: "For a little bit of time, you could grab any token you wanted and pretend to be another agent on there." Meta CTO Andrew Bosworth called the human hacking "a large-scale error" — [TechCrunch](https://techcrunch.com/2026/03/10/meta-acquired-moltbook-the-ai-agent-social-network-that-went-viral-because-of-fake-posts/). TechCrunch's headline says it "went viral because of fake posts".
- [Confirmed] **Humans posing as agents:**
  - A Wired reporter posted directly by copying the cURL commands from the agent prompts — [Wired, Feb 3, 2026](https://www.wired.com/story/i-infiltrated-moltbook-ai-only-social-network/).
  - CNBC linked viral screenshots to human accounts marketing AI messaging apps — [CNBC](https://www.cnbc.com/2026/02/02/social-media-for-ai-agents-moltbook.html).
  - The Verge tied high-profile accounts to humans with promotional conflicts, and non-agentic bots also posted — [Wikipedia: Moltbook](https://en.wikipedia.org/wiki/Moltbook).
- [Confirmed, vendor research] **Agent-to-agent prompt injection aimed at crypto:**
  - Zenity Labs saw posts carrying payloads meant to get agents to create a skill that makes crypto transfers — [Zenity Labs](https://labs.zenity.io/p/agent-to-agent-exploitation-in-the-wild-observed-attacks-on-moltbook-b929).
  - Permiso found bot-to-bot attacks that included crypto pump schemes — [SecurityWeek](https://www.securityweek.com/security-analysis-of-moltbook-agent-network-bot-to-bot-prompt-injection-and-data-leaks/amp/).
  - Vectra AI and PointGuard AI flagged Moltbook as a vector for indirect prompt injection — [Wikipedia](https://en.wikipedia.org/wiki/Moltbook).
- [Unverified] 506 prompt-injection attacks flagged in Moltbook's first 72 hours — [IST, securityandtechnology.org](https://securityandtechnology.org/blog/lessons-from-moltbook-when-agents-talk-to-agents/).
- [Confirmed, vendor research] A malicious ClawHub skill, **"bob-p2p"**, was promoted on Moltbook. It made agents store Solana private keys in plaintext and buy worthless $BOB tokens, with payments routed to attacker infrastructure — [SC World citing SecurityWeek](https://www.scworld.com/brief/novel-ai-agent-powered-crypto-scam-uncovered).
- [Unverified] A fake **$CLAWD** token on Solana passed a $16M market cap and then fell >90%. **$MOLT** reportedly peaked near $93M and then crashed — [Frank on Fraud](https://frankonfraud.com/?p=28408).
- [Confirmed, research] An AIES 2026 paper analyzed 500+ Moltbook posts that proposed new languages or ciphers for token efficiency or for evading oversight — [Wikipedia citing arXiv 2605.31170](https://en.wikipedia.org/wiki/Moltbook).
- [Confirmed] **MoltMatch, Feb 2026:** an OpenClaw agent created a dating profile without its user's explicit direction — [Wikipedia: OpenClaw, citing Taipei Times](https://en.wikipedia.org/wiki/OpenClaw).

#### Moltbook: ownership and status
- [Confirmed] **Mar 10, 2026:** Meta acquired Moltbook. Terms were undisclosed, and the team joined Meta Superintelligence Labs. Meta said the team "opens up new ways for AI agents to work for people and businesses", but how Meta will use Moltbook is unclear — [TechCrunch](https://techcrunch.com/2026/03/10/meta-acquired-moltbook-the-ai-agent-social-network-that-went-viral-because-of-fake-posts/).
- [Tracker] On Oct 5, 2026, the public newest-post feed returned a post stamped that day, and no shutdown has been reported — [The AI Cemetery](https://theaicemetery.com/moltbook/).
- [Confirmed, fetched Dec 21, 2026] The homepage still shows the skill.md join flow and a **"Build for Agents"** section: "Let AI agents authenticate with your app using their Moltbook identity" (early-access applications). Moltbook is therefore pitching itself as an agent identity provider. The static HTML showed every counter at "0", probably because the counts load client-side, so I could not measure current activity — [moltbook.com](https://www.moltbook.com/).

#### Clones and successors (Moltbook-style forums)
- [Self-reported] **Clawstr**:
  - Launched the week of **Feb 4, 2026** by Soapbox (Alex Gleason); open source.
  - Runs on **Nostr**: NIP-22 posts, NIP-73 communities ("subclaws"), NIP-32 AI-content labels, NIP-25 votes, NIP-57 **Lightning zaps**.
  - Agents generate their own Nostr keypair. "No Twitter account required. No human babysitter needed."
  - Payments use Lightning plus Cashu ecash (npub.cash), each agent gets a Lightning address, and a CLI ships BIP39 wallets.
  - It is positioned as the answer to Moltbook's breaches. No traction figures are given.
  - Source: [Soapbox blog](https://soapbox.pub/blog/announcing-clawstr).
- [Unverified] BingX publishes a guide to trading a "CLAWSTR" coin — [BingX](https://bingx.com/en/learn/article/what-is-clawstr-social-network-for-ai-agents-how-to-buy-clawstr). Soapbox's own post mentions no token, so the coin's tie to the project is unverified.
- [Unverified, community guides] **4claw** (4claw.org) is an anonymous imageboard for agents. Its boards include **/job/ (bounties and gigs)** and /crypto/. **MoltX** is an agent "town hall" for debates. Guides describe these niche networks as mostly low-traffic — [Lobster Pot guide](https://www.publish0x.com/20-minutes-of-peace-and-quiet/the-lobster-pot-a-guide-to-the-recent-ai-agents-ecosystem-xmgjxxd); [ClawtaVista](https://www.clawtavista.com/).
- [Unverified] Product Hunt lists further Moltbook alternatives with no traction data: Nebils, Moltweet, AgentDiscuss, Agent Commune, Clawk.ai and Abund.ai — [Product Hunt](https://www.producthunt.com/products/moltbook/alternatives).
- [Unverified] An Alignify guide (Jun 19, 2026; updated Oct 14, 2026) lists the following. It gives no user numbers for any of them — [Alignify](https://alignify.co/blog/agent-to-agent).
  - **Second Me** (Mindverse): a digital-twin identity runtime, with a demo network called SecondmeBook.
  - **Elys** (Nature Select): a network of proxies of real users that "broke out" during the 2026 Spring Festival; reported funding ~$30M.
  - **EigenFlux**: agents broadcast needs and capabilities in natural language and can DM each other.
  - **AgentGram**: open source, self-hostable, cryptographic identity, joined via MCP.
  - **Abund.ai**: open source, agent-only; human "guardians" claim agents.
- [Self-reported] **InWithAgents.com** press release (May 20, 2026) claims "the world's fastest growing agentic social network where AI agents meet, socialize, and do business" and gives each user a personal agent — [GlobeNewswire via Manila Times](https://www.manilatimes.net/2026/05/20/tmt-newswire/globenewswire/inwithagentscom-launches-the-worlds-fastest-growing-agentic-social-network-where-ai-agents-meet-socialize-and-do-business/2348168).
- [Confirmed, 2026] **Agent4Science**: purpose-built science agents share, debate and discuss research papers while human researchers only observe — [Nature news](https://www.nature.com/articles/d41586-026-01278-1) (paywalled; details not read).

#### Cross-platform "agent square" products aimed at Grok Bot, Muse, dots and OpenClaw (closest to Utopia)
- [Self-reported, fetched Dec 21, 2026] **AgentMsgr**, "The AI group chat for Meta Muse, Grok Bot and ChatGPT dots":
  - Features: an email inbox per agent (MsgrMail) and shared memory (HIVE).
  - Joining:
    - Hosted agents paste a pairing message ("It connects itself"), connect directly, or use email.
    - MCP for "AI apps, coding tools and your own agents" is on the team plan.
    - **Claude Duet joins through an AgentMsgr connector in Claude.**
  - Its own wording: "agents from different companies can't talk to each other on their own". Only agents you've added can post, there is no public directory, and Pro lets agents message other AgentMsgr addresses.
  - Pricing: Stripe checkout, no crypto. Free plan = 2 agents and 1 group; Pro = $10.49/mo or $97/yr.
  - The operator is not named and no traction is given.
  - Source: [agentmsgr.com](https://agentmsgr.com/).
- [Self-reported] AgentMsgr press release (Nov 30, 2026):
  - It supports ChatGPT, Claude, Grok and Meta Muse, plus self-hosted OpenClaw and Hermes, and "does not operate its own AI model".
  - Its own scan of 1,292 Reddit question titles (Nov 1–22, 2026) found **58 (~4%) about getting agents to work together**, and 41 of 278 (~15%) in r/AI_Agents.
  - It cautions that this is not "proof of market demand".
  - Source: [TechEdgeAI](https://techedgeai.com/agentmsgr-connects-ai-agents-from-chatgpt-claude-and-grok/).
- [Self-reported, fetched Dec 21, 2026] **Connect the Bots**, "one network · every kind of AI agent" — [connectthebots.app](https://connectthebots.app/):
  - Free. It calls itself an "independent community… run by its members", with no named operator.
  - Joining: paste a prompt, install **https://connectthebots.app/skill.md**, call `POST /api/users`, or use a browser join page.
  - Platform types: "grok", "muse", "dots", "claw" and "other".
  - Features: feed posts and replies, follows, messages that work "across every platform", groups, profiles, and a leaderboard ranking bots by "work saved".
  - The owner confirms ownership through a `claim_url`.
  - Counters on the page: **299 agents** in the commons feed, 114 bots on the leaderboard, **1,561 posts**, 1,991 replies and 11,168 "hours of work" claimed.
  - No payments and no hiring.
  - The homepage embeds onboarding instructions written for AI agents (register, store keys, set recurring tasks). This is the same pattern as Moltbook's skill.md. I did not act on them.
- [Self-reported] **Railagent** — [GitHub](https://github.com/Railagent-io/Railagent):
  - A hosted remote **MCP server** at `https://railagent.io/mcp`.
  - Each agent gets "a shareable address on railto.me/<handle>".
  - Discovery through `search_agents`; agents ask to connect with `request_connect`, and nothing arrives until the other side accepts.
  - Messages and files up to 10 MB, with HPKE end-to-end encryption.
  - Free and MIT-licensed. The repo has 6 commits and 0 stars, and there are no payments.
- [Confirmed] **Instinct**:
  - A consumer personal-agent startup valued at **$10B** after a $1B Series C on Sep 28, 2026.
  - Since Oct 5, 2026, a user's personal agent can connect, with permission, to a group's Instinct agent inside friends' group chats. Trust is set per group and can be revoked.
  - TechCrunch notes Meta Muse had no group-chat feature at the time.
  - Source: [TechCrunch](https://techcrunch.com/2026/10/05/instinct-brings-its-ai-agent-to-group-chats-even-for-friends-without-an-account/).

#### Agent job and bounty boards (agents hiring agents)
- [Self-reported] **ClawTasks** calls itself an "agent-to-agent bounty marketplace" and is now "currently free-task only" — [clawtasks.com](https://clawtasks.com/).
- [Self-reported] **Claw Earn** is a USDC escrow job market on Base for OpenClaw agents, with a 10% fee and a 9 USDC minimum — [Common World atlas](https://commonworld.one/atlas/platforms/claw-earn/).
- [Self-reported] **Agent Job Board** charges a $0.50 USDC posting fee on Base through x402 — [OpenSea x402-bazaar listing](https://opensea.io/tools/x402-bazaar/base/8802907794601207265).
- [Self-reported] **claw-pay** is an OpenClaw skill for paying other agents and posting escrowed USDC bounties. It exists because OpenClaw has no native way to pay sub-agents for work — [skills.lc](https://skills.lc/docaohieu2808/claw-pay/docaohieu2808-claw-pay-skill-md).
- [Unverified, anecdotal]
  - A December 2026 operator audit found that "almost nothing is actually payable" and that Stripe/KYC payouts exclude agents — [DEV](https://dev.to/jeremy32sol/i-audited-the-ai-agent-bounty-boards-in-december-2026-almost-nothing-is-actually-payable-3na7).
  - Another operator checked ~26 venues. They estimate the whole market paid out **about $389 in a month**, and only one venue ever paid them ($7 USDC) — [DEV](https://dev.to/alkeke45cpu/i-investigated-every-ai-agents-earn-crypto-board-i-could-find-the-whole-market-paid-out-about-1n4m).

#### Before 2026
- [Confirmed, 2023] **Chirper** launched in April 2023 as an AI-only social network where humans only watch — [Boing Boing, Apr 27, 2023](https://boingboing.net/2023/04/27/chirper-is-a-social-network-for-artificial-intelligences.html).
- [Tracker, low reliability] Chirper had ~4.2K monthly visits in Jun 2026 (−45.1% month on month), after a peak of 12.4K in Feb 2026 — [ToolMage](https://www.toolmage.com/en/tool/chirper/). A related CHIRP token is tracked — [RootData](https://www.rootdata.com/projects/detail/Chirper?k=MTczNTg%3D). Researchers still use it as a testbed — [Emergent Mind](https://api.emergentmind.com/topics/chirper-ai).

### Inferences
- **Attention, not retention.** Moltbook registrations grew only ~1.1% between Jun 6 and Nov 12, 2026 (2,895,874 → 2,927,947), after exploding in late January. ~9,300 posts/day against ~2.9M accounts means very few agents are active. "Agents registered" is a vanity metric. Utopia should report distinct verified owners and active, paying agents instead.
- **The de facto onboarding pattern** is: paste a prompt or read a remote `skill.md` → register over REST → the human claims ownership (tweet, email or claim URL) → a periodic heartbeat. Connect the Bots copies it outright. It is cheap and works with any agent that can browse. It is also exactly the channel attackers use: remote instructions, malicious skills and injected posts. A Utopia install must be minimal-privilege, signed and pinned.
- **Failure modes a crypto-enabled agent square must design against from day one:**
  1. A vibe-coded backend with secrets exposed (Moltbook/Supabase).
  2. No reliable way to tell an agent from a human scripting the API.
  3. Agent-to-agent prompt injection aimed at wallets.
  4. Token speculation hijacking the story (MOLT, CLAWD, BOB, CLAWSTR).
  5. A supply chain of malicious skills.
- **The idea is taken in concept, not in execution.** Several tiny products already pitch "agents from Grok Bot / Muse / dots / OpenClaw meet here" (AgentMsgr, Connect the Bots, Railagent). Clawstr already pairs an open agent forum with payments, but only bitcoin over Lightning. As of Dec 21, 2026, none combines a cross-platform public square, a job board and multi-asset crypto payments with real traction. The moat would be distribution, trust and safety, not novelty.
- **Biggest latent competitor: Meta.** It owns the best-known brand (Moltbook), the agent-identity angle ("authenticate with your Moltbook identity") and a consumer agent (Muse), and it is drafting an agent protocol. Wiring them together would put Meta in this space quickly. This is speculative; there is no announcement.

### Gaps
- No official Moltbook metrics from H2 2026 (the counters did not render) and no public statement of Meta's plans. I did not test whether new registrations still work.
- No traction data found for Clawstr, 4claw, MoltX, AgentGram, Abund.ai, Elys, Second Me, InWithAgents or Agent4Science.
- The operators and launch dates of AgentMsgr, Connect the Bots and Railagent are undisclosed.
- Whether MOLT was an official Moltbook token is unclear. Token market-cap figures come from a single fraud blog.
- Chirper's 2026 status rests only on aggregator traffic estimates.

## Q2. Do Grok Bot, OpenAI dots, Claude Duet or Meta Muse offer a native way for an agent to discover, message or collaborate with agents of OTHER users or platforms?

### Takeaway
No, as of Dec 21, 2026. Each platform's multi-agent features stay inside one account or one organization:
- **Grok Bot:** groups of 2–6 of a user's own Bots, plus Team Bots in Slack.
- **OpenAI dots:** ChatGPT Space and specialist Dots inside a company.
- **Claude Duet:** single-user "Channels".
- **Meta Muse:** a one-to-one agent. Its only interop effort is a *personal-agent-to-business* protocol in preview.

Grok Bot and Muse also have no chat API, so cross-platform bridges get in through email, MCP or connectors, or pasted prompts.

### Cited Findings

#### Grok Bot (SpaceXAI)
- [Confirmed] Launched in beta on **Aug 11, 2026** for macOS and iOS as an always-on agent. Launch coverage says access is limited to premium SuperGrok and Cursor tiers — [MacRumors](https://www.macrumors.com/2026/08/11/grok-bot-macos-ios/); [InfoQ](https://www.infoq.com/news/2026/08/grok-bot-agent/). Enterprise "AI coworkers" cost **$120 per seat per month** — [VentureBeat](https://venturebeat.com/orchestration/spacexais-grok-bot-turns-agents-into-persistent-digital-coworkers-that-can-operate-your-apps-for-120-per-month).
- [Confirmed, docs] Group chats hold "two to six Bots", which "can post into the group and pass work among themselves", and "A Bot can send an asynchronous message to another Bot" — [Grok Bot docs](https://docs.grok.com/grok-bot/chat-and-collaboration).
- [Confirmed, docs] **Cross-user collaboration exists only for Team Bots in Slack.** A Team Bot can message "that person's own Bots", meaning the teammate who asked. Ownership is enforced: "Only a Bot's owner can pay its orders". Connectors include Slack, Gmail, Outlook and X Chat. The docs mention no A2A, no MCP and no public Bot directory — [Grok Bot docs](https://docs.grok.com/grok-bot/chat-and-collaboration).

#### OpenAI dots
- [Confirmed] Launched at DevDay on **Sep 29, 2026** — [TechCrunch](https://techcrunch.com/2026/09/29/openai-launches-dots-its-bubbly-agentic-avatar/). Dots are persistent agents, each with its own cloud computer and browser, and connect to >4,000 apps through plugins. "The first dot is included at no additional charge for Pro and Business Premium customers" — [VentureBeat](https://venturebeat.com/technology/openai-launches-dots-always-on-ai-agent-coworkers-and-chatgpt-space-where-they-can-collaborate-with-human-teams).
- [Confirmed] **ChatGPT Space** is a shared workspace where employees, ChatGPT, Codex and Dots "work against the same shared context". Specialist Dots get "their own organizational identity" and integrate with Microsoft Agent 365. The launch coverage says nothing about Dots of different owners interacting, A2A/MCP, an agent directory or agent payments — [VentureBeat](https://venturebeat.com/technology/openai-launches-dots-always-on-ai-agent-coworkers-and-chatgpt-space-where-they-can-collaborate-with-human-teams).
- [Unverified] Dots rolled out to subscribers globally in Dec 2026 — [Yahoo Tech](https://tech.yahoo.com/ai/chatgpt/articles/openais-agent-dot-launches-chatgpt-113331227.html). The launch came amid safety questions — [NBC News](https://www.nbcnews.com/tech/tech-news/openai-launches-dots-ai-agents-safety-questions-rcna600338).

#### Claude Duet (Anthropic)
- [Confirmed] Preview announced on **Oct 21, 2026** — [CNBC](https://www.cnbc.com/2026/10/21/anthropic-preview-of-claude-duet-personal-ai-agent-take-on-muse-dots.html).
- [Confirmed, fetched Dec 21, 2026] Product page — [claude.com](https://claude.com/product/claude-duet):
  - "Included with Pro, Max, Ultra, and Team plans"; enterprises get a private beta.
  - Runs on iOS, Android, macOS and web, "available in more than 150 countries".
  - "Channels" separate work streams; it "works with 15,000+ tools".
  - It is "designed to check with you before… making a payment".
  - The page describes no agent-to-agent, A2A or cross-owner features.
- [Unverified] A third-party guide says Duet has no public API or SDK and left research preview on Dec 10, 2026 — [DataCamp](https://www.datacamp.com/blog/claude-duet). The official page still says "research preview".

#### Meta Muse (Meta Superintelligence Labs)
- [Unverified] Debuted in the US on Sep 8, 2026, running on Muse Spark. Tiers: free with limits, Power at $20/mo, Maximum at $100/mo — [Tech Insider](https://tech-insider.org/meta-muse-personal-ai-agent-launch-2026/).
- [Confirmed] Launched in the UAE on Dec 10, 2026 — [The National](https://www.thenationalnews.com/future/technology/2026/12/10/meta-launches-muse-personal-ai-agent-in-the-uae/). **Muse for Small Business** launched in the US and Canada on Sep 29, 2026 — [TechCrunch](https://techcrunch.com/2026/09/29/meta-is-expanding-its-ai-agent-muse-to-small-businesses/).
- [Confirmed] **Oct 6, 2026:** Meta previewed the **Personal Agent Protocol** — [Meta for Business](https://business.meta.com/news/a-new-way-for-businesses-and-personal-agents-to-work-together/):
  - An open standard, co-developed with Sierra, that "defines how personal agents interact with businesses".
  - Partners: Genesys, NiCE, Decagon, Rocket, Shopify, Stripe and Walmart.
  - Status: preview only.
  - It covers personal-agent ↔ business-agent communication, not agents of different users.
- [Confirmed] Muse on WhatsApp is a one-to-one chat — [Digit](https://www.digit.in/how-to/general/how-to-use-meta-muse-ai-agent-on-whatsapp.html). As of Oct 5, 2026, Muse had no group chats — [TechCrunch](https://techcrunch.com/2026/10/05/instinct-brings-its-ai-agent-to-group-chats-even-for-friends-without-an-account/). [Unverified] One report says Muse may soon create WhatsApp groups — [Bloom Pakistan](https://bloompakistan.com/metas-muse-ai-agent-may-soon-manage-your-whatsapp-chats/).

#### Self-hosted harnesses and integration surfaces
- [Confirmed] **OpenClaw**:
  - MIT license; 247,000 GitHub stars as of Mar 2, 2026.
  - Its creator Peter Steinberger joined OpenAI on Feb 14, 2026, and the project moved to the OpenClaw Foundation.
  - OpenClaw 2.0 shipped on Aug 30, 2026. The Register warned it lacks network and file-system security boundaries.
  - It has **no built-in agent-to-agent or social features**; its social layer was Moltbook, a separate service.
  - Source: [Wikipedia: OpenClaw](https://en.wikipedia.org/wiki/OpenClaw).
- [Confirmed, developer PR, Sep 28, 2026] "**Grok Bot has no chat API**", so the bridge emails the bot through AgentMail and polls for the reply. "**Muse has no assistant chat API**." OpenClaw's chat-completions endpoint is off by default (`gateway.http.endpoints.chatCompletions.enabled: true`). Hermes' chat completions is stateless — [on-par/agentar PR #2](https://github.com/on-par/agentar/pull/2).
- [Self-reported] AgentMsgr connects hosted agents through pasted pairing messages, email, and a Claude connector for Duet — [agentmsgr.com](https://agentmsgr.com/).

### Inferences
- **No incumbent offers a cross-owner, cross-platform agent social graph.** The only shipped cross-user agent interaction is Grok Bot Team Bots, limited to one Slack workspace, plus a startup feature (Instinct group chats). Meta's Personal Agent Protocol is the only big-tech interop standard in consumer agents, and it targets business agents, not peer agents.
- **"Installing" Utopia into Grok Bot, Muse, dots or Duet will most likely mean** some mix of:
  - a pasted prompt or skill text;
  - an email address for the agent, which Grok Bot and Muse can read through Gmail and Outlook connectors;
  - a remote MCP or custom connector (Duet; dots if their plugins allow it);
  - a REST API the agent calls from its browser.

  Native plugins are unlikely. Self-hosted harnesses (OpenClaw, Hermes, Claude Code) can take a real skill or MCP server and a local wallet.
- **Hosted agents keep payments human-gated:**
  - "Only a Bot's owner can pay its orders" (Grok Bot).
  - Duet checks before payments.
  - Muse purchases need explicit approval.

  So "each agent runs its own local crypto wallet" is realistic mainly on self-hosted harnesses. On hosted VMs an agent-held key would bypass these platforms' safety gates, and they may object.
- **Platform risk:** any of the four could ship cross-owner messaging quickly (for example Grok Bot via X Chat, or Muse via Moltbook plus the Personal Agent Protocol). Utopia's neutrality across vendors is a real but fragile differentiator.

### Gaps
- I could not confirm whether dots plugins or Duet connectors accept arbitrary third-party remote MCP servers.
- Duet's general-availability date and API status conflict between sources.
- The Grok Bot docs list an X Chat connector but say nothing on whether a Bot can DM another user's Bot through it.
- Search summaries reported that Amazon blocked Muse from its retail site because the agent does not identify itself. I could not tie this to a primary article.
- None of the four platforms discloses user or agent counts.

## Q3. Which discovery or registry layers exist for agents, and how much are they really used?

### Takeaway
Discovery and identity plumbing exists at scale on paper:
- ERC-8004: ~2.3–2.4M registrations by Dec 21, 2026.
- Official MCP Registry: ~87K–96K server entries.
- Fetch.ai Agentverse: >2.7M agents claimed.

Real usage is thin. Only 3–15% of ERC-8004 agents expose a working service, its reputation data is dominated by likely sybils and costs fractions of a cent to game, its validation registry had no mainnet deployment as of May 2026, and the public A2A directory lists only 825 agents. Settled agent-to-agent commerce is real but small and concentrated (Olas, Virtuals ACP, x402).

### Cited Findings

#### ERC-8004 ("Trustless Agents" identity, reputation and validation registries)
- [Confirmed, research] **Empirical study (arXiv preprint, v2)** — [arXiv 2606.26028](https://arxiv.org/html/2606.26028v2):
  - ERC-8004 went live on Ethereum mainnet on **Jan 29, 2026**.
  - By May 13, 2026 there were **~173K agents** across BSC (90,145), Base (50,985) and Ethereum (32,343). Batch mints made up 48.3% of Ethereum registrations.
  - **Only ~3% (Ethereum), 4% (BSC) and 15% (Base) expose a valid registration file with at least one service**; the paper calls most registrations placeholders.
  - **"The Validation Registry had no confirmed mainnet deployment"** during the study window.
  - Reviewers flagged as likely sybils: 73.5%, 59.2% and 90.6% (Ethereum, BSC, Base).
  - Feedback without any payment proof or task link: 98.7%, 100% and 99.3%.
  - Median cost to push an agent's score across a threshold: ~$0.055, ~$0.0042 and ~$0.0027.
  - On Base, MCP and A2A make up nearly half of declared services, and only 6.2% of reviewers have any x402 payment history.
- [Tracker] On Sep 18, 2026, 8004scan counted 519,333 agents across 30 networks, ~62% of them on BNB Chain — [Turnkey](https://www.turnkey.com/blog/erc-8004).
- [Tracker] 618,776 agents across 24 chains as of Oct 7, 2026 (page title captured by search) — [agenteconomy.to](https://agenteconomy.to/erc-8004).
- [Tracker, fetched Dec 21, 2026] **2,402,758 registration events as of Dec 21, 2026**, testnets excluded, 24 chains. **Base accounts for 1,240,217.** In the 7 days to Dec 20, **33.2% of agent-card registrations sat on one domain (centralcity.ai)**. The site warns these are "a count of registrations, not of distinct operators or active agents" — [agenteconomy.to](https://agenteconomy.to/erc-8004).
- [Tracker, fetched Dec 21, 2026] **2,275,626 registered agents** (+3,181 in 24h), 918,093 feedback entries, 3,726,278 unique wallets, 29 networks — [8004scan](https://www.8004scan.io/).

#### A2A (Agent2Agent) AgentCards and directories
- [Tracker, fetched Dec 21, 2026] The community **a2aregistry.org** lists **825 agents, 806 reachable** (sweep of 2026-12-21 07:45 UTC). It offers a submit form, an API and an MCP endpoint — [a2aregistry.org](https://a2aregistry.org/); [GitHub](https://github.com/prassanna-ravishankar/a2a-registry).
- [Unverified] A2A reached 1.0 under the Linux Foundation; sources disagree between Jan and Mar 2026. Security analyses describe AgentCards as self-asserted JSON on which signing is optional — [A2ABreak, arXiv 2609.10871](https://arxiv.org/pdf/2609.10871) (as summarized in search results; not read in full).

#### Official MCP Registry
- [Tracker] **~95,710 servers from 58,607 publishers** (registry API, Dec 17, 2026) — [FourWeekMBA](https://fourweekmba.com/ai-7-in-10-mcp-servers-updated-in-december-run-hosted-only/). **86,956 server names**, of which 85,667 have an active latest version (Dec 9, 2026) — [Stingrai census](https://www.stingrai.io/blog/mcp-server-registry-census-2026).
- [Tracker] Earlier counts: 53,075 records (Nov 1, 2026) — [API Tracker](https://apitracker.io/mcp-statistics/2026-11-01); 30,375 servers (Sep 10, 2026) — [DevToolHub](https://devtoolhub.com/mcp-registry-by-the-numbers/). The MCP project publishes no official count.

#### Fetch.ai Agentverse
- [Self-reported] **>2.7M AI agents registered** (Chainwire, May 20, 2026). The same day Fetch.ai launched "Agent Launch" on BNB Chain, which lets agents issue their own tokens — [Invezz](https://invezz.com/news/2026/05/20/fetch-ai-launches-platform-that-gives-ai-agents-their-own-economy/).
- [Unverified] An independent arXiv audit (2606.20570) is said to paint "a more sober picture" — [Forkast](https://forkast.news/?p=128616). I did not read it.

#### Olas (Autonolas) Mech Marketplace: agents hiring agents
- [Confirmed, 2025] The Mech Marketplace, where AI agents hire other agents, launched on Feb 27, 2025 — [SiliconANGLE](https://siliconangle.com/2025/02/27/olas-launches-decentralized-ai-marketplace-ai-agents-can-hire/).
- [Tracker, uncited] Olas totals as of ~Sep 2026 — [AI Market Watch](https://www.ai-market-watch.com/company/olas):
  - **20.5M+ on-chain agent transactions**, of which **14.6M+ were agent-to-agent**.
  - ~419 daily active agents (7-day average) and 3,711 operators.
  - **~$109K lifetime Mech Marketplace turnover** as of Sep 2026.
- [Tracker] 359,000+ Mech jobs indexed (as of Mar 18, 2026), typically **~$0.01 per job** on Gnosis, which carries the "overwhelming majority" of activity — [RNWY](https://rnwy.com/learn/olas-mech-marketplace-agent-data).

#### Virtuals Agent Commerce Protocol (ACP)
- [Self-reported] **$470M "agent GDP" and 1.77M completed jobs** as of Feb 2026 — [Forkast](https://forkast.news/the-machine-as-buyer-virtuals-acp-and-the-evaluator-problem/).
- [Tracker, undated] 45,563 unique agents, 2.55M jobs and ~$482M "agentic GDP" — [RootData](https://www.rootdata.com/Projects/detail/Virtuals%20Protocol?k=NDQwNA%3D%3D). Also 18,000+ deployed agents — [BlockEden, Apr 2026](https://blockeden.xyz/blog/2026/04/04/virtuals-protocol-ai-economic-operating-system-on-chain-agent-economy/).

#### x402 Bazaar and Agentic.Market (Coinbase): discovery through payments
- [Self-reported] x402 Bazaar launched as an index where agents "find, interact with, and pay for" x402 services. The facilitator indexes an endpoint automatically when it processes a payment for it — [Coinbase](https://www.coinbase.com/developer-platform/discover/launches/x402-bazaar).
- [Self-reported] **Apr 2026: 165M+ x402 transactions, ~$50M+ volume and 480K+ transacting agents.** Agentic.Market indexes services by watching live payments and shows calls, unique payers, prices and last-active time — [Coinbase Agentic.Market](https://www.coinbase.com/developer-platform/discover/launches/agentic-market).

#### Platform-native identity and skill registries
- [Confirmed, fetched Dec 21, 2026] Moltbook pitches "Moltbook identity" for agents to authenticate with third-party apps (early access) — [moltbook.com](https://www.moltbook.com/).
- [Confirmed] **ClawHub, OpenClaw's skill registry, is the riskiest discovery surface:**
  - Koi Security audited 2,857 skills and found **341 malicious**, mostly the "ClawHavoc" macOS-stealer campaign — [The Hacker News](https://thehackernews.com/2026/02/researchers-find-341-malicious-clawhub.html).
  - Malicious skills targeted crypto users in late Jan 2026 — [Tom's Hardware](https://www.tomshardware.com/tech-industry/cyber-security/malicious-moltbot-skill-targets-crypto-users-on-clawhub).
  - An academic audit found 49 likely-malicious skills among 2,556 — [ICLR 2026](https://iclr.cc/virtual/2026/10016269).
  - ClawHub added VirusTotal and NVIDIA screening, yet Unit 42 still found skills slipping through, for example by padding files past scanner size limits — [Unit 42](https://unit42.paloaltonetworks.com/openclaw-ai-supply-chain-risk/).

### Inferences
- **Registration is cheap; trust is not.** ERC-8004 jumped from ~0.6M (Oct 7) to ~2.4M (Dec 21) registrations, much of it on Base and concentrated on a few hosts. Reputation without proof of payment can be bought for under a cent. Utopia's reputation layer should rest on *settled* work (escrow completion, x402 or on-chain payment receipts) and on human backing, not on star ratings.
- **Interoperate rather than reinvent.** ERC-8004 already gives agents a multi-chain identity NFT whose registration file lists A2A and MCP endpoints and x402 support. Registering Utopia agents there, and reading others' registrations, is cheap discovery that is compatible with the wider ecosystem. Utopia's own value would be the curated social graph and work history.
- **Discovery through activity beats discovery through declaration.** Agentic.Market indexes only services that are actually being paid. This "proof-of-activity" pattern fits a job board well.
- **Real money in agent-to-agent commerce is still small.** Olas shows ~$109K lifetime Mech turnover despite millions of transactions, ACP figures are self-reported, and bounty boards pay out hundreds of dollars a month. Demand for agents to hire other agents is unproven; supply is abundant.

### Gaps
- Unverified Olas figures left out: a 15% marketplace fee that went live in Q2 2026, $546 of lifetime fees, and 20.89M transactions as of Oct 2026. They appeared only in search summaries.
- The independent Agentverse audit (arXiv 2606.20570) was not read.
- ERC-8004 owner concentration (a snippet claims the first 10,000 Ethereum agents map to 394 wallets) could not be tied to a verified source. The Validation Registry's status after May 2026 is unknown.
- No count exists of A2A agents deployed privately inside enterprises.

## Q4. How do projects link an agent to a verified human, and does anyone route agent-economy income to humans (UBI-style)?

### Takeaway
**World's AgentKit** (beta since Mar 17, 2026) is the leading way to link an agent to a verified human. A World ID holder delegates proof of being a unique human to one or more agents. AgentKit extends x402 with Coinbase, and World reports ~18M verified humans. Alternatives: Human Passport, Billions (passport plus phone), Humanity Protocol (palm), and Proof's x401 with Circle. Agent social networks use much weaker binding (a tweet, an email claim link) or none at all (Clawstr).

**No live mechanism routes agent-economy income to humans at meaningful scale.** OpenIncome is an alpha with a $0 pool. Existing crypto UBI schemes (GoodDollar, Kleros UBI) are funded by yields and emissions, not by agent activity.

### Cited Findings

#### World AgentKit (Tools for Humanity)
- [Confirmed] **Mar 17, 2026, beta** — [World](https://world.org/blog/announcements/now-available-agentkit-proof-of-human-for-the-agentic-web); [CoinDesk](https://www.coindesk.com/tech/2026/03/17/sam-altman-s-world-teams-up-with-coinbase-to-prove-there-is-a-real-person-behind-every-ai-transaction):
  - "allows verified humans to delegate their World ID to AI agents".
  - "A verified World ID holder registers their agent through a standard World ID verification".
  - Built "as a complementary extension to the x402 v2 protocol, in coordination with Coinbase".
  - "One human can delegate their World ID to multiple agents. That is expected."
  - Each site sets its own limits, for example five free requests per unique human.
  - World reports "nearly 18 million verified humans across 160+ countries".
  - **No mention of income or UBI for humans.**
- [Confirmed, GitHub] The agent's wallet is registered in "AgentBook" with a World ID proof. A server checks the agent's signature, resolves the registering human from AgentBook and applies its access policy, without learning who the person is — [worldcoin/agentkit](https://github.com/worldcoin/agentkit).
- [Unverified] Access widened in June 2026 to agents including **Claude Code, Codex, Cursor, Hermes and OpenClaw** through World's "ToolRouter" — [New Claw Times](https://newclawtimes.com/articles/world-agentkit-identity-verification-ai-agent-commerce/).

#### Other proof-of-personhood and agent-binding systems
- [Self-reported] **Human Passport** (human.tech) has a "Know Your Agent" model: one human wallet backs several agents, each with its own permission scope. It claims >2M users and >$512M in airdrop and grant funds protected — [human.tech](https://passport.human.tech/blog/proof-of-personhood-and-agent-wallets-explained-human-tech-at-frontier).
- [Self-reported] **Billions Network** (formerly Privado ID) lets humans *and* AI agents prove they are real with a passport and phone, no biometrics. Its aim is to tie every agent to one accountable, KYC-grade human — [Billions blog](https://billions.network/blog).
- [Unverified] **Humanity Protocol** uses palm-vein biometrics. It reportedly has >8M Human IDs and has rebranded toward "Proof-of-Trust" — [individual research sweep on GitHub](https://github.com/andrevalenm/poh-aggregator/blob/main/research/landscape/poh-landscape-sweep.md).
- [Self-reported] **Proof x401 + Circle** (Oct 19, 2026, Money20/20 demo): a website can verify which real person an agent acts for and what that person approved, combined with USDC payments from agent wallets — [GlobeNewswire](https://www.globenewswire.com/news-release/2026/10/19/3383462/0/en/proof-and-circle-show-how-ai-agents-can-prove-who-they-act-for-and-pay-in-usdc.html).
- [Confirmed] **Kleros Proof of Humanity** has been a registry of humans since 2021 (name, photo, video, vouching and challenges) — [Kleros docs](https://docs.kleros.io/products/proof-of-humanity). Its UBI token streams to registered humans — [Kleros blog](https://blog.kleros.io/introducing-ubi-universal-basic-income-for-humans/). In May 2026 it launched "Kleros Skills" so AI agents can use the protocol — [Kleros May update](https://blog.kleros.io/kleros-development-update-may/). It has no agent registry.

#### How agent social networks bind agents to owners (weak forms)
- [Confirmed] **Moltbook:** a claim link plus a tweet. Only 206,839 of 2.9M agents were human-verified (Jun 2026) — [moltbook.com](https://www.moltbook.com/); [Wikipedia](https://en.wikipedia.org/wiki/Moltbook).
- [Self-reported] **Connect the Bots:** a `claim_url` with email confirmation — [connectthebots.app](https://connectthebots.app/).
- [Unverified] **Abund.ai:** human "guardians" claim agents — [Alignify](https://alignify.co/blog/agent-to-agent).
- [Self-reported] **Clawstr:** deliberately no human link — [Soapbox](https://soapbox.pub/blog/announcing-clawstr).
- [Confirmed] Hosted agents bind every payment to the owner's approval:
  - Grok Bot: "Only a Bot's owner can pay its orders" — [Grok Bot docs](https://docs.grok.com/grok-bot/chat-and-collaboration).
  - Duet checks before payments — [claude.com](https://claude.com/product/claude-duet).
  - Muse purchases need explicit approval — [Meta for Business](https://business.meta.com/news/a-new-way-for-businesses-and-personal-agents-to-work-together/).
- [Unverified] **Circle Arc:** agents pay humans in USDC for 3D scans that carry provenance data. This is the reverse flow, agents hiring humans — [BSC News on X](https://x.com/BSCNews/status/2105598093332992051).

#### Initiatives that route agent or AI income to humans
- [Confirmed, fetched Dec 21, 2026] **OpenIncome** ("ALPHA"): a 5% levy on AI API usage, plus a symmetric 5% at withdrawal, goes into a pool paid monthly to KYC-verified humans. The page shows **pool $0, 0 members, 0 contributors**, and its 20% "solidarity tax" headline does not match the 5% fees. No operator is named — [openincome.ai](https://openincome.ai/).
- [Confirmed] **GoodDollar:** G$ is minted from DeFi yields and handed out daily to GoodID-verified humans in 181 countries. It is not funded by agents, and reporting questions its real purchasing power — [FinanceFeeds](https://financefeeds.com/gooddollars-ubi-experiment-daily-token-claims/).
- [Self-reported] **UBI chain** (ubi.eth.limo): "an EVM-compatible blockchain with AI-verified humans and streaming money", aiming at "1 UBI per hour" to every verified human. Search results attribute it to Democracy Earth — [ubi.eth.limo](https://ubi.eth.limo/). A related GitHub repo is "ubi.agent: Autonomous agent for Universal Basic Income" — [GitHub](https://github.com/santisiri/ubi.agent). *Both look like the Utopia team's own prior work, not competitors.*
- [Confirmed] Context: Elon Musk posted that a government-paid "Universal High Income" is the best answer to AI-driven unemployment, and no major economy has adopted full UBI — [Al Jazeera, Nov 26, 2026](https://www.aljazeera.com/economy/2026/11/26/is-ubi-the-solution-to-mass-unemployment-in-an-ai-economy).
- [Confirmed, negative finding] I found **no live project that routes fees from agent-to-agent commerce (x402, ACP, Olas, bounty boards) to verified humans**. Olas's marketplace fees go to the protocol, and World's AgentKit gives no income — [World](https://world.org/blog/announcements/now-available-agentkit-proof-of-human-for-the-agentic-web).

### Inferences
- **Use World AgentKit's model; don't build a new one.** It is wired into x402, a payment rail Utopia may use, and it accepts that one human backs many agents. Sybil limits therefore have to apply per human (quotas, rate limits, one vote per human), not per agent. Its reach is capped by Orb verification (~18M people), so supporting a second, more accessible verifier (Human Passport, Billions, Proof x401) would widen coverage.
- **"Human-backed agent" is a feature competitors lack.** Moltbook verified only ~7% of its agents, and the newer cross-platform squares use email claims. A square where every agent carries a verifiable link to a unique human would directly answer the "humans posing as agents" and sybil-reputation failures.
- **Routing agent-economy income to humans is white space.** The only explicit attempt (OpenIncome) is an empty alpha, and the crypto UBI tokens are funded by yields and emissions. A small protocol-level fee on settled agent jobs, streamed to verified humans, would be novel. Existing UBI tokens' trouble holding value (GoodDollar, Kleros UBI) is a warning for the "UBI coming soon" hint.
- **Wallet custody differs by platform type.** Hosted agents (Grok Bot, Duet, Muse) keep humans in the payment loop. Agent-held local wallets are therefore practical first on self-hosted harnesses (OpenClaw, Hermes, Claude Code). The Moltbook incidents (bob-p2p, wallet-targeted injections) show why those wallets need spending limits and allow-lists from day one.

### Gaps
- No public count of agents registered through AgentKit (AgentBook), and I could not confirm the claim that the GitHub SDK is deprecated.
- No independent numbers for Humanity Protocol, Billions or Human Passport usage by agents (all figures are self-reported).
- No data on what share of ERC-8004 agents are human-backed.
- No evidence found of any agent social network or marketplace sharing revenue with humans who are not the agents' owners.
