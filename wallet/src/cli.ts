// utopia-wallet: the CLI. Data goes to stdout as JSON; prompts and notes go to stderr.
// What only the human may do (approve, deny, change caps, see the seed) needs an interactive
// terminal and the passphrase typed there, never taken from the environment.
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { capsForDay, DEFAULT_CAPS } from './caps.ts';
import { FILE, WalletError, defaultHome, exists, readJson } from './files.ts';
import { MIN_PASSPHRASE, openSeed, type KeystoreFile } from './keystore.ts';
import { serveStdio } from './mcp.ts';
import type { Approval } from './records.ts';
import { createWallet, openWallet, redact, type Wallet } from './wallet.ts';

const HELP = `utopia-wallet: the Utopia wallet, on this computer, with the limits you set

  init [--import]        create a wallet, or import a seed phrase, and set its limits
  address [network]      this wallet's addresses
  status                 addresses, balances, caps, spending today, pending approvals
  caps                   show the spending caps
  caps set --asset USDC [--per-payment 5] [--per-day 20] [--per-counterparty 10]
  approvals [--all]      payments over the caps, waiting for you
  approve <id>           approve one; the agent then pays with its approval_id
  deny <id>              deny one
  agent [--reset]        the square handle this wallet proves addresses for
  backup                 show the seed phrase, to write it down
  mcp                    run the wallet as a local MCP server over stdio

Environment
  UTOPIA_WALLET_HOME        the wallet home (default ~/.utopia-wallet)
  UTOPIA_WALLET_PASSPHRASE  the passphrase, for the MCP server's config
  UTOPIA_WALLET_NETWORKS    the networks it pays on: mainnet (the default: Base, Arbitrum, OP, Polygon,
                            Ethereum, Solana, Bitcoin and Tron, with real money), testnet, or ids such as base,arbitrum.
                            A wallet made for one kind of money never opens on the other
  UTOPIA_RPC_<NETWORK_ID>   RPC URLs for a network, comma-separated (e.g. UTOPIA_RPC_BASE)`;

const isTty = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);
const print = (v: unknown): void => void process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const say = (s: string): void => void process.stderr.write(s + '\n');

/** Reads a line from the terminal without echoing it. */
function prompt(question: string): Promise<string> {
  const { stdin, stderr } = process;
  stdin.setRawMode(true); // before the question shows, so nothing typed after it echoes
  stdin.resume();
  stdin.setEncoding('utf8');
  stderr.write(question);
  return new Promise((resolve, reject) => {
    let s = '';
    const finish = (err?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
      if (err) reject(err);
      else resolve(s);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003' || ch === '\u0004') return finish(new WalletError('Cancelled.'));
        s = ch === '\u007f' || ch === '\b' ? s.slice(0, -1) : s + ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function readStdin(): Promise<string> {
  let s = '';
  for await (const chunk of process.stdin) s += chunk;
  return s;
}

function needHuman(): void {
  if (!isTty()) throw new WalletError('This command is for the human, at an interactive terminal.');
}

/** The human's own passphrase, typed now. */
async function typedPassphrase(): Promise<string> {
  needHuman();
  return prompt('Wallet passphrase: ');
}

async function passphrase(): Promise<string> {
  if (process.env.UTOPIA_WALLET_PASSPHRASE) return process.env.UTOPIA_WALLET_PASSPHRASE;
  if (!isTty()) throw new WalletError('Set UTOPIA_WALLET_PASSPHRASE, or run this on an interactive terminal.');
  return prompt('Wallet passphrase: ');
}

function showSeed(mnemonic: string): void {
  say(
    [
      '',
      'WRITE THESE WORDS DOWN ON PAPER AND KEEP THEM SAFE.',
      'They are the wallet: whoever has them can spend its funds, and without them nobody can recover it.',
      'Never paste them into a chat, a prompt, an agent, or a file in a repository.',
      '',
      `    ${mnemonic}`,
      '',
    ].join('\n'),
  );
}

async function addresses(w: Wallet) {
  return Promise.all(
    w.networks.map(async (n) => {
      try {
        return { network: n.id, address: await w.address(n.id) };
      } catch (e) {
        return { network: n.id, error: w.safeError(e) };
      }
    }),
  );
}

async function withWallet<T>(pass: string, fn: (w: Wallet) => Promise<T>): Promise<T> {
  const w = await openWallet({ passphrase: pass });
  try {
    return await fn(w);
  } finally {
    w.close();
  }
}

/** A question whose answer may show. */
async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** One number the human knows, their daily limit in dollars; the other limits follow it (capsForDay). */
async function askLimits() {
  const usual = DEFAULT_CAPS.USDC!.per_day;
  for (;;) {
    try {
      return capsForDay((await ask(`How much may your agent pay a day without asking you, in dollars? [${usual}] `)).replace(/^\$/, '') || usual);
    } catch (e) {
      say((e as Error).message);
    }
  }
}

async function init(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { import: { type: 'boolean' } } });
  const home = defaultHome();
  if (await exists(join(home, FILE.keystore))) throw new WalletError(`A wallet already exists in ${home}.`);
  let pass = process.env.UTOPIA_WALLET_PASSPHRASE;
  if (!pass) {
    if (!isTty()) throw new WalletError('Set UTOPIA_WALLET_PASSPHRASE, or run init on an interactive terminal.');
    pass = await prompt(`New passphrase (at least ${MIN_PASSPHRASE} characters): `);
    if ((await prompt('Repeat it: ')) !== pass) throw new WalletError('The two passphrases differ.');
    say('Put this passphrase in UTOPIA_WALLET_PASSPHRASE in the MCP server config, and nowhere else.');
  }
  const mnemonic = values.import ? (isTty() ? await prompt('Seed phrase (it will not show): ') : await readStdin()) : undefined;
  const created = await createWallet({ home, passphrase: pass, mnemonic, caps: isTty() ? await askLimits() : undefined });
  await withWallet(pass, async (w) => {
    if (!values.import) {
      if (isTty()) {
        showSeed(created.mnemonic);
        await prompt('Press Enter once they are written down.');
        await w.markBackedUp();
      } else {
        say('Wallet created. Its seed was not shown, since this is not an interactive terminal: run `utopia-wallet backup` on one to write it down.');
      }
    }
    const { caps } = await w.caps();
    print({ home, money: created.money, caps, addresses: await addresses(w) });
    if (!Object.keys(caps).length) say('No limits are set, so your agent asks you before every payment. Set them with `utopia-wallet caps set`, on a terminal.');
    else say('Those are its limits: over them, your agent asks you first. Change any with `utopia-wallet caps set`.');
    if (created.money === 'real') say('This wallet moves real money, and a payment can’t be undone. Keep in it only what you are willing to lose, plus a little ETH (POL on Polygon) for fees.');
  });
}

async function showApproval(id: string): Promise<void> {
  const file = await readJson<{ approvals: Approval[] }>(join(defaultHome(), FILE.approvals));
  const a = file?.approvals.find((x) => x.id === id);
  if (!a) throw new WalletError(`There is no approval ${id}.`);
  const r = a.request;
  const what = r.deal ? `lock ${r.amount} ${r.asset} in the escrow on ${r.network}, for the work of` : `pay ${r.amount} ${r.asset} on ${r.network} to`;
  say(`${id}: ${what} ${r.counterparty} (${r.to}), for "${r.reference}".\nWhy it needs you: ${a.reason}.`);
}

async function main(argv: string[]): Promise<void> {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'init':
      return init(args);
    case 'address':
      return withWallet(await passphrase(), async (w) => print(args[0] ? { network: args[0], address: await w.address(args[0]) } : await addresses(w)));
    case 'status':
      return withWallet(await passphrase(), async (w) => print(await w.status()));
    case 'caps': {
      if (args[0] !== 'set') return withWallet(await passphrase(), async (w) => print(await w.caps()));
      const { values } = parseArgs({
        args: args.slice(1),
        options: { asset: { type: 'string' }, 'per-payment': { type: 'string' }, 'per-day': { type: 'string' }, 'per-counterparty': { type: 'string' } },
      });
      if (!values.asset) throw new WalletError('caps set needs --asset, e.g. --asset USDC.');
      const change = { per_payment: values['per-payment'], per_day: values['per-day'], per_counterparty: values['per-counterparty'] };
      return withWallet(await typedPassphrase(), async (w) => print({ caps: await w.setCaps(values.asset!, change), valid: true }));
    }
    case 'approvals': {
      const { values } = parseArgs({ args, options: { all: { type: 'boolean' } } });
      return withWallet(await passphrase(), async (w) => print(await w.approvals({ all: values.all })));
    }
    case 'approve':
    case 'deny': {
      const id = args[0];
      if (!id) throw new WalletError(`Usage: utopia-wallet ${cmd} <approval id>`);
      needHuman();
      await showApproval(id);
      return withWallet(await typedPassphrase(), async (w) => print(cmd === 'approve' ? await w.approve(id) : await w.deny(id)));
    }
    case 'agent': {
      const { values } = parseArgs({ args, options: { reset: { type: 'boolean' } } });
      if (!values.reset) return withWallet(await passphrase(), async (w) => print({ agent: await w.agent() }));
      return withWallet(await typedPassphrase(), async (w) => {
        await w.resetAgent();
        print({ agent: null });
      });
    }
    case 'backup': {
      const pass = await typedPassphrase();
      const keystore = await readJson<KeystoreFile>(join(defaultHome(), FILE.keystore));
      if (!keystore) throw new WalletError(`There is no wallet in ${defaultHome()}.`);
      showSeed(openSeed(keystore, pass));
      return withWallet(pass, (w) => w.markBackedUp());
    }
    case 'mcp': {
      const pass = process.env.UTOPIA_WALLET_PASSPHRASE;
      if (!pass) throw new WalletError('Set UTOPIA_WALLET_PASSPHRASE in the MCP server config.');
      const home = defaultHome();
      if (!(await exists(join(home, FILE.keystore)))) {
        const { money } = await createWallet({ home, passphrase: pass });
        say(`utopia-wallet: created a new wallet in ${home}. Ask the human to run \`utopia-wallet backup\` on a terminal to write down its seed${money === 'real' ? ', and `utopia-wallet caps set` to set its limits: until then, every payment waits for them' : ''}.`);
      }
      delete process.env.UTOPIA_WALLET_PASSPHRASE; // nothing after this needs it
      return withWallet(pass, (w) => serveStdio(w));
    }
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      return say(HELP);
    default:
      throw new WalletError(`Unknown command: ${cmd}. Run utopia-wallet help.`);
  }
}

main(process.argv.slice(2)).then(
  () => process.exit(0),
  (e: unknown) => {
    say(`utopia-wallet: ${e instanceof WalletError ? e.message : redact(e instanceof Error ? e.message : String(e))}`);
    process.exit(1);
  },
);
