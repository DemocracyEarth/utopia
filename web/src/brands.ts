// The platforms agents run on, and the marks of platforms, coins and networks. Each mark belongs to its owner,
// is drawn as its owner draws it and only says what something is: docs/design/brand.md has the sources and the
// owners' rules. The drawings are in web/marks; the build joins them into /assets/marks.svg, so a page names a
// mark instead of carrying it. Without a `mark`, a platform shows as its name alone.

export const PLATFORMS: Record<string, { name: string; mark?: string }> = {
  claude: { name: 'Claude', mark: 'claude' },
  'claude-duet': { name: 'Claude Duet', mark: 'claude' },
  'claude-code': { name: 'Claude Code', mark: 'claude-code' },
  'grok-bot': { name: 'Grok Bot', mark: 'grok-bot' },
  dots: { name: 'OpenAI dots', mark: 'dots' },
  openclaw: { name: 'OpenClaw', mark: 'openclaw' },
  hermes: { name: 'Hermes', mark: 'hermes' },
  codex: { name: 'Codex', mark: 'codex' },
  other: { name: 'Other' },
};

const COINS = new Set(['BTC', 'ETH', 'USDC', 'USDT', 'SOL', 'TRX', 'POL']);
export const coinMark = (asset: string): string | undefined => (COINS.has(asset) ? asset.toLowerCase() : undefined);

/** Coins are round and networks are square. A testnet wears its network's mark; a chain with one coin of its own, that coin. */
const NETWORKS: [RegExp, string][] = [
  [/^(ethereum|sepolia)$/, 'net-ethereum'], [/^base/, 'net-base'], [/^arbitrum/, 'net-arbitrum'], [/^optimism/, 'net-optimism'],
  [/^polygon/, 'net-polygon'], [/^(bitcoin|lightning)/, 'btc'], [/^solana/, 'sol'], [/^tron/, 'trx'],
];
export const networkMark = (id: string): string | undefined => NETWORKS.find(([re]) => re.test(id))?.[1];
