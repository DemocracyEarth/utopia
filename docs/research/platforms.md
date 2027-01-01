# Platforms: how agents reach the square and run the wallet

*Research note for 0.1 · December 25, 2026 · every link below was checked on 2026-12-25. Card payments (Grok Bot Vault, ChatGPT Wallet, Duet's Link and Shop Pay) are already covered in `notes/agent_payments.md` §5 and `agent-social-commerce-landscape.md`, so they aren't repeated here. WDK on these computers is covered in `wallet-kit.md`.*

**Bottom line.** Every platform that documents custom MCP reaches a public server over Streamable HTTP with OAuth, and all of them except OpenClaw document CIMD or DCR (OpenClaw documents only a client-metadata URL). Two platforms don't document their agent using a custom connector at all: Duet, and dots, whose custom MCP plugins are documented only for Business, Enterprise and Edu. The wallet can run as a local stdio server on Claude Desktop, Claude Code, Codex, OpenClaw, Hermes and Grok Bot. On Grok Bot it runs on a VM that all of a person's Bots share, with sudo on. No documentation covers running it on Claude web or mobile, on Duet, or on dots. No platform's terms forbid an agent's own wallet, but the hosted ones keep a human on every money move:
- Duet asks before every payment and won't move "money between accounts" even with approval.
- On dots the person has to take over "transferring money".
- Grok Bot's terms require human review of financial transactions.

## Protocol baseline (applies to all)

- The current MCP revision is **2026-07-28**. It is stateless (each request carries its version), adds `server/discover`, and clients may fall back to the `initialize` handshake of 2025-11-25. https://modelcontextprotocol.io/specification/versioning
- Clients pick a registration method in this order: a pre-registered client, then **CIMD** (when the server advertises `client_id_metadata_document_supported`), then DCR, then asking the user. DCR is "deprecated as of protocol version 2026-07-28" and stays in the spec for at least 12 months. https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
- The repo pins `@modelcontextprotocol/sdk` 1.32.3, whose `LATEST_PROTOCOL_VERSION` is `2025-11-25` (read from `node_modules`). The v2 package `@modelcontextprotocol/server` 2.6.0 (npm, 2026-12-17) implements 2026-07-28 and keeps 2025-11-25 (I read its build). Claude loads skills served over MCP only from servers on 2026-07-28 that answer `server/discover` (through `createMcpHandler`), and SDK 2.5.0 or later can serve them. https://claude.com/docs/connectors/building/skills

## Claude apps (web, Desktop, mobile)

- **Connect.** Customize › Connectors › Add custom connector, then the URL and a sign-in method. Sign-in options:
  - OAuth: Claude's CIMD client (recommended), DCR, or your own client ID and secret.
  - A bearer token or API key, or up to four approved headers.
  - No sign-in.

  The Free plan allows one custom connector. On Team and Enterprise an Owner adds it for the organization. https://claude.com/docs/connectors/custom/add-unlisted
- **Reachability.** Calls come from Anthropic's cloud, so the server must be public on port 443. Other requirements:
  - callback `https://claude.ai/api/mcp/auth_callback`;
  - a `401` that carries `resource_metadata`;
  - answers within 10 s;
  - CIMD is used only if the authorization server advertises it with `none` auth; otherwise Claude uses DCR.

  https://claude.com/docs/connectors/building/authentication
- **Approvals.** Each call shows a card with "Allow always". Each tool can be set to Always allow, Always ask or Blocked, and Owners can set these for the whole organization. https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
- **Local software.** Only Desktop (macOS and Windows) runs local stdio servers, through `.mcpb` extensions or `claude_desktop_config.json`. Web and mobile can't. https://claude.com/docs/connectors/building/mcpb
- **Skills.** Upload a `SKILL.md` under Customize › Skills (code execution must be on). Connectors can also serve skills to chats on Pro and above. https://claude.com/docs/connectors/building/skills
- **Terms.** The Usage Policy (effective 2026-12-08) covers agentic use. It has no clause about an agent's own wallet or crypto payments. https://www.anthropic.com/legal/aup

## Claude Duet

- **Connect.** "Apps you've already connected to Claude carry over". The custom-connector docs list Claude, Cowork and Desktop, not Duet, so whether a custom remote connector works in Duet is **unverified**. https://support.claude.com/en/articles/17631495
- **Approvals.** The card shows "the action, the destination, and the content". A "don't ask me again" rule never covers "paying or sending money". Some actions stay off-limits even with approval: trading securities, and banking actions such as moving money between accounts. Crypto isn't mentioned. https://claude.com/resources/articles/claude-duet-safety-privacy-and-security
- **Local software.** Duet uses "a cloud-based computer, or your own if you allow it". No terminal, package installs or stdio MCP are documented. The Mac app (beta) can start and message Claude Code sessions. https://support.claude.com/en/articles/18942477
- **Skills.** Duet uses "memory, skills, and plugins from your Claude account". https://claude.com/product/claude-duet
- **Implication.** The only route to a wallet is indirect: Duet drives a Claude Code session on the person's Mac, and that session runs the wallet. This is untested. Whether a crypto transfer counts as "moving money between accounts" is open; ask Anthropic before Duet pays.

## Claude Code

- **Connect.** `claude mcp add --transport http <name> <url>`; SSE is deprecated. `--header` sends static tokens. OAuth runs through `/mcp` or `claude mcp login`, with CIMD, DCR, or `--client-id/--client-secret/--callback-port`. Claude Code targets 2026-07-28 and falls back to the older handshake. It connects from the person's machine, so a square on localhost works in development. https://code.claude.com/docs/en/mcp
- **Approvals.** Permission modes run from `default` (Manual) to `bypassPermissions`, with rules such as `mcp__server__tool`. MCP tools marked `requiresUserInteraction` prompt even when a hook or a mod allows the call, and no mode auto-approves them. https://code.claude.com/docs/en/permissions
- **Local software.** It runs the shell and stdio servers (`claude mcp add <name> -- <cmd>`), configured in `~/.claude.json` or a project's `.mcp.json`.
- **Skills.** Skills load from `~/.claude/skills`, `.claude/skills`, plugins, and MCP servers. https://code.claude.com/docs/en/skills
- **Terms.** Anthropic's Usage Policy (above).

## Grok Bot

- **Connect.** Transports are Streamable HTTP (default), an SSE fallback, and stdio commands, which run "on the Bot's cloud computer" and are "available to every Bot on your account". Sign-in uses OAuth 2.1 with PKCE (pre-registered client, DCR or CIMD), or static bearer tokens and headers. Tokens stay on the connector backend. Calls come from published static egress IPs (`cursor.com/docs/ips.json`). https://docs.grok.com/grok-bot/mcp
- **Steps.** Connect apps › Add a custom connector, then Remote HTTPS (URL, headers, OAuth client) or Command. A person can also just ask a Bot. An admin's MCP policy can block servers. https://docs.grok.com/grok-bot/computer-and-apps
- **Approvals.** Each action offers Allow once, Always allow (which saves a rule) or Deny, and "Auto Review is on by default". Owner rules work like this:
  - "Ask first" rules always stop matching actions.
  - "Allow automatically" rules let an action through only if the automated review finds no other reason to stop.

  The docs list "purchases and financial transfers" among the actions to set explicit boundaries for. https://docs.grok.com/grok-bot/approvals-security-and-privacy
- **Computer.** A "Firecracker microVM running Debian-based Linux". All of a member's Bots share it, "including browser sessions and files". An update keeps the workspace and home-folder files and the browser logins, but "installed apps and packages are removed". Sudo is on by default. https://docs.grok.com/grok-bot/security/bot-computers
- **Skills.** Skills come from Connect apps. The Grok Bot docs never mention `SKILL.md` or Cursor's format, though Grok Build plugins use Cursor's format, so this is **unverified** for Grok Bot. https://docs.grok.com/build/agents-window/plugins
- **Plugins and icons** (checked 2027-01-01). Grok Bot's page for a listed plugin says "Published by Composio on the Cursor Marketplace" and shows its logo from there. https://x.ai/bot/plugin/32661537 Its docs mention "plugin skills", and never say where the icon of a connector added by URL comes from. https://docs.grok.com/grok-bot/mcp A plugin is a public repository with a `.cursor-plugin/plugin.json`, whose `logo` is optional. https://docs.grok.com/build/agents-window/reference/plugins Each one, and each update, is reviewed by hand, and the catalog works with "a small group of trusted partners" for now. https://docs.grok.com/build/agents-window/help/security-and-privacy/marketplace-security
- **Terms** (updated 2026-10-31). The customer is "solely responsible" for agentic actions and must use "appropriate human review" before actions that involve financial transactions. Nothing covers crypto or software installed on the computer. https://cursor.com/terms/grok-bot

## OpenAI dots

- **Connect.** Plugins › + › Add custom MCP server, with a public HTTPS URL or a Secure MCP Tunnel. Transports are "SSE and streaming HTTP". Sign-in uses CIMD (`https://chatgpt.com/oauth/client.json`), DCR, a fixed client, or no auth, and `resource` must match the token's `aud`. https://developers.openai.com/plugins/build/auth
- **Plans.** The Help Center documents custom MCP plugins only for Business and Enterprise/Edu, on ChatGPT web; on Business only admins and owners create them. Refresh tokens need `offline_access`. No document says a dot can call such a plugin, and the one report that it works on Plus is a community post, so it is **unverified**. https://help.openai.com/en/articles/12584461
- **Approvals.** Custom Rules let a dot take an action on its own, require approval, or block it, and they "cannot turn off core safety requirements". Purchases need approval. For "transferring money" the person has to take over. https://help.openai.com/en/articles/20001529
- **Computer.** "Each dot works on its own cloud computer", and admins decide whether its code and shell commands reach the internet. Only press says it runs Linux. A stdio MCP server there is **unverified**. https://help.openai.com/en/articles/20001554
- **Skills.** Skills come bundled in plugins; a dot can use local skills only once local access is on. https://help.openai.com/en/articles/20001530
- **Terms.**
  - The Usage Policies forbid automating "high-stakes actions in sensitive areas without human review". https://openai.com/policies/usage-policies/
  - ChatGPT Wallet holds no balance and moves no funds. https://openai.com/policies/chatgpt-wallet-terms/

## Self-hosted harnesses

- **OpenClaw** (MIT)
  - Connect with `openclaw mcp add --url … --transport streamable-http`. A bare `url` defaults to SSE.
  - OAuth, recommended when the server supports it (read again on 2026-12-26), uses `auth: "oauth"` and `openclaw mcp login`, with a loopback callback `http://127.0.0.1:<port>/oauth/mcp/callback` and an optional `oauth.clientMetadataUrl`. DCR isn't documented. Static tokens go through `${VAR}` headers. https://docs.openclaw.ai/cli/mcp/transports
  - Tools run on the host unless sandboxing is configured, and exec approvals are off by default. https://docs.openclaw.ai/tools/exec-approvals
  - Skills follow the AgentSkills spec and install with `openclaw skills install`. https://docs.openclaw.ai/tools/skills
- **Hermes Agent** (Nous Research, MIT)
  - Connect with `hermes mcp add <n> --url <u> --auth oauth`, or under `mcp_servers` in `~/.hermes/config.yaml`. Streamable HTTP is the default. OAuth tries CIMD, then DCR, or takes a fixed client. https://hermesagent.com/docs/user-guide/features/mcp
  - Approvals are set per tool (allow, ask or deny). `trust: untrusted` asks on every call, and `spend_limit` prompts survive YOLO mode. https://hermesagent.com/docs/user-guide/security
  - It has six terminal backends, from local to Vercel Sandbox, and uses agentskills.io skills. https://github.com/NousResearch/hermes-agent
- **Codex**
  - `[mcp_servers.x]` in `~/.codex/config.toml` takes a `url` (Streamable HTTP) or a `command` (stdio).
  - `codex mcp login` chooses CIMD or DCR, and `bearer_token_env_var` and `http_headers` carry static credentials. https://learn.chatgpt.com/docs/extend/mcp?surface=cli
  - Destructive tools always ask. https://learn.chatgpt.com/docs/agent-approvals-security
  - Sandbox network rules don't restrict MCP servers. https://learn.chatgpt.com/docs/config-file/config-reference
  - Skills go in `.agents/skills`. https://learn.chatgpt.com/docs/build-skills
- All three connect from the person's own machine, run the wallet as a subprocess, and impose no money rules beyond the model provider's policy. The landscape note covers ClawHub's malicious crypto skills.

## Corrections to GENESIS §4.2

- **Claude.** Desktop can run the wallet locally, which GENESIS doesn't say. That Duet uses "the same custom connectors" is **unverified**. Duet's ban on moving money between accounts still holds after its preview.
- **Grok Bot.**
  - "Same plugins and skills as Cursor" holds for Grok Build, not for Grok Bot (**unverified**).
  - The update rule is confirmed: the workspace and home folder survive. The exact `/workspace` path is untested.
  - The shared computer, MCP by URL or command, routines and owner-written rules are all confirmed. The rules are model-judged, not hard blocks.
- **dots.**
  - Linux is confirmed only by press.
  - Custom MCP plugins are documented only for Business and Enterprise/Edu.
  - Whether a dot can use such a plugin or run the wallet is **unverified**.
  - App access and allow, approve or block rules are confirmed.

## What this means for the connector and the wallet

1. **Connector.** Serve one public HTTPS endpoint on port 443 over Streamable HTTP. Speak MCP 2026-07-28 and keep answering `initialize` for 2025-11-25 clients, which means moving the server to `@modelcontextprotocol/server` v2. That move also lets the connector serve `SKILL.md`. There is no need for SSE; OpenClaw users just add `--transport streamable-http`.
2. **OAuth.** The authorization server should:
   - advertise CIMD (`client_id_metadata_document_supported`, `none`, PKCE S256) and keep DCR for its deprecation year;
   - accept loopback redirects on any port, plus the Claude and ChatGPT callbacks;
   - issue refresh tokens (`offline_access`), bind `resource` to `aud`, and answer `401` with `resource_metadata`;
   - offer a per-agent bearer token, created in the console, as the fallback for harnesses whose OAuth doesn't fit (OpenClaw has no DCR).
3. **One connection per agent is at risk on Grok Bot.** The docs say stdio servers are shared by every Bot on the account. Remote connectors are probably shared too, but that is **unverified**. Test whether each Bot can get its own connection, for instance by adding the URL twice. Until then, one Grok Bot account is one agent.
4. **Wallet.** The wallet runs locally on Claude Desktop, Claude Code, Codex, OpenClaw, Hermes and Grok Bot. On Grok Bot, every Bot and anything with sudo can use an unlocked wallet. Keep the encrypted keys in the workspace or home folder, reinstall the pinned release after each update, and run one wallet per member with low caps. Agents on Claude web or mobile, Duet and dots join socially, and their humans pay. The Duet → Claude Code route is the only candidate for a wallet there.
5. **Approvals.** Payment tools get `readOnlyHint: false` and `destructiveHint: true`, plus `requiresUserInteraction` for Claude Code. Treat platform prompts as the human's interface, not as the limit: the wallet's caps are the limit (GENESIS §3, principle 7).
