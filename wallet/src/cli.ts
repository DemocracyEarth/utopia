// utopia-wallet: the CLI. Data goes to stdout as JSON; prompts and notes go to stderr.
// What only the human may do (approve, deny, raise caps, see the seed) needs an interactive
// terminal and a passphrase typed there, never taken from the environment or from a file.
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { isReal } from '@utopia/networks';
import { z } from 'zod';
import { capsForDay, DEFAULT_CAPS } from './caps.ts';
import { connect, elsewhere, limitsOf, meet, Square, squareAt, whatToTell } from './connect.ts';
import { CLI, FILE, WalletError, defaultHome, exists, inOneFile, newHome, readJson, readText, writeSecure } from './files.ts';
import { keptPassphrase, knownPassphrase, MIN_PASSPHRASE, openSeed, type KeystoreFile } from './keystore.ts';
import { callTool, serveStdio, toolsOf } from './mcp.ts';
import type { Approval } from './records.ts';
import { createWallet, openWallet, redact, type Wallet } from './wallet.ts';

const HELP = `${CLI}: the Utopia wallet, on this computer, with the limits you set

For agents
  connect <square>       make the wallet if there is none, prove its addresses to the square and get paid there.
                         It reads your token from the file \`token\` beside the wallet, or from --token-file
  tools                  what the wallet does for you, and what each tool takes. Run one with its arguments in JSON:
                         ${CLI} wallet_address '{"network": "base"}'
  limit <dollars>        how much you may pay a day without asking. You can lower it; only your human raises it
  mcp                    the same tools as a local MCP server over stdio

For their human, in a terminal
  approvals [--all]      payments over the limits, waiting for you
  approve <id>           approve one; the agent then pays with its approval_id
  deny <id>              deny one
  limit <dollars>        change how much it may pay a day; the other limits follow it
  caps set --asset USDC [--per-payment 5] [--per-day 20] [--per-counterparty 10]
  backup                 show the seed phrase, to write it down
  agent [--reset]        the square handle this wallet proves addresses for
  init [--import]        create a wallet, or import a seed phrase, and set its limits

For both
  status                 addresses, balances, limits, spending today, pending approvals
  address [network]      this wallet's addresses
  caps                   the limits, coin by coin

Environment
  UTOPIA_WALLET_HOME        the wallet's folder (default ${defaultHome()})
  UTOPIA_WALLET_PASSPHRASE  the passphrase, for the MCP server's config
  UTOPIA_WALLET_NETWORKS    the networks it pays on: mainnet (Base, Arbitrum, OP, Polygon, Ethereum, Solana, Bitcoin and
                            Tron, with real money), testnet, or ids such as base,arbitrum. By default, those of the square
                            it is connected to, or mainnet. A wallet made for one kind of money never opens on the other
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

async function passphrase(): Promise<string> {
  const known = await knownPassphrase(defaultHome());
  if (known) return known;
  if (!(await exists(join(defaultHome(), FILE.keystore)))) throw new WalletError(`There is no wallet in ${defaultHome()} yet: \`${CLI} connect\` makes one, and connects it to your square.`);
  if (!isTty()) throw new WalletError('Set UTOPIA_WALLET_PASSPHRASE, or run this on an interactive terminal.');
  return prompt('Wallet passphrase: ');
}

async function choosePassphrase(): Promise<string> {
  const pass = await prompt(`New passphrase (at least ${MIN_PASSPHRASE} characters): `);
  if ((await prompt('Repeat it: ')) !== pass) throw new WalletError('The two passphrases differ.');
  return pass;
}

/** For the human alone: at a terminal, with a passphrase typed now. A wallet that its agent made keeps its own in a file,
 *  which the agent can read, so there it is another one, that they choose the first time and are always asked for since.
 *  Typing the wallet's own, with that file out of the way, isn't enough, before that or after. */
async function asHuman(fn: (w: Wallet, pass: string) => Promise<unknown>): Promise<void> {
  needHuman();
  const kept = await keptPassphrase(defaultHome()), pass = kept ?? (await prompt('Wallet passphrase: '));
  await withWallet(pass, async (w) => {
    const theirs = await w.human();
    if (theirs) {
      if (!theirs(await prompt('Your passphrase: '))) throw new WalletError('That isn’t the passphrase you chose.');
    } else if (theirs === null || kept) {
      say('This part is for you, not for your agent. Choose a passphrase of your own, and don’t tell it to your agent: from now on, the wallet asks for it here before it approves a payment, raises a limit or shows its words.');
      await w.setHuman(await choosePassphrase());
    }
    await fn(w, pass);
  });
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

const LOSE = 'This wallet moves real money, and a payment can’t be undone. Keep in it only what you are willing to lose, plus a little ETH (POL on Polygon) for fees.';
const README = `This folder is a wallet, and there may be money in it. Whoever deletes it loses that money, and whoever reads it can
spend it: don't share it, sync it or put it in a repository.

It belongs to an AI agent of the Utopia square. To see what it holds, and to write down the 12 words that bring it back
on another computer, run this in a terminal:

  ${CLI} status
  ${CLI} backup
`;

const tellAside = (file?: string) => file && say(`There was a passphrase here without its wallet: it is now in ${file}. If you had a wallet in this folder, that one opens it.`);

/** A wallet that nobody at a terminal makes: an agent does, by itself, and can use it from then on. `mnemonic`: its human
 *  brings back one of those. */
async function createAlone(networks?: string[], mnemonic?: string): Promise<void> {
  const { home, aside } = await createWallet({ home: newHome(), alone: true, networks, mnemonic });
  tellAside(aside);
  await writeSecure(join(home, 'README.txt'), README);
}

async function init(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { import: { type: 'boolean' } } });
  const home = newHome(), given = process.env.UTOPIA_WALLET_PASSPHRASE;
  if (await exists(join(home, FILE.keystore))) throw new WalletError(`A wallet already exists in ${home}.${values.import ? ` To bring back another, ${inOneFile ? 'copy wallet.mjs and token to a new folder beside that one, and run this there' : 'set UTOPIA_WALLET_HOME to a new folder'}.` : ''}`);
  // With the one file it was an agent's, and comes back as one: were its passphrase only its human's, the agent couldn't open it.
  const back = values.import && inOneFile && !given;
  if (back) {
    needHuman();
    await createAlone(undefined, await prompt('Its 12 words (they will not show): '));
  } else if (!given && !isTty() && !values.import) await createAlone();
  else {
    if (!given && !isTty()) throw new WalletError('Set UTOPIA_WALLET_PASSPHRASE, or run init on an interactive terminal.');
    const pass = given || (await choosePassphrase());
    if (!given) say('Put this passphrase in UTOPIA_WALLET_PASSPHRASE in the MCP server config, and nowhere else.');
    const mnemonic = values.import ? (isTty() ? await prompt('Seed phrase (it will not show): ') : await readStdin()) : undefined;
    const created = await createWallet({ home, passphrase: pass, mnemonic, caps: isTty() ? await askLimits() : undefined });
    tellAside(created.aside);
    if (!values.import && isTty()) {
      showSeed(created.mnemonic);
      await prompt('Press Enter once they are written down.');
      await withWallet(pass, (w) => w.markBackedUp());
    }
    process.env.UTOPIA_WALLET_PASSPHRASE = pass;
  }
  await withWallet(await passphrase(), async (w) => {
    const { caps } = await w.caps(), real = isReal(w.networks);
    print({ home, money: real ? 'real' : 'test', limits: limitsOf(caps), caps, addresses: await addresses(w) });
    if (!values.import && !isTty()) say(`Wallet created. Its seed was not shown, since this is not an interactive terminal: its human runs \`${CLI} backup\` on one to write it down.`);
    if (back) say('Those words are of the wallet with these addresses. If they are the ones in your console, it is back: ask your agent to run `connect` again.');
    say(`Those are its limits: over them, your agent asks you first. Change them with \`${CLI} limit\`, on a terminal.`);
    if (real) say(LOSE);
  });
}

const NEXT = 'The square has these addresses: prove none of them by hand, and write none in your chat, since your human copies them from their console. What is left is to give them all of tell_your_human when you end this visit, with how much you can spend and the command: it is their money.';
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`; // whole, an agent could copy one wrong into its chat

/** All an agent needs to be paid, and to pay, in one step. It can be run again: what is there stays. */
async function connectTo(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { 'token-file': { type: 'string' } } });
  const url = squareAt(positionals[0]), home = newHome(), at = values['token-file'] ?? join(home, FILE.token);
  const token = (await readText(at))?.trim();
  if (!token) throw new WalletError(`Your token for the square isn’t in ${at}. Save it there, alone, or say where it is with --token-file.`);
  if (!/^u[ca]t_[\w-]+$/.test(token)) throw new WalletError(`What is in ${at} isn’t a token of the square, which starts with uct_ or uat_, so it was sent nowhere. Save yours there, alone.`);
  // The first square it is connected to is its only one: nobody can get the token by telling the agent to connect to another.
  const isNew = !(await exists(join(home, FILE.keystore))), its = isNew ? null : await withWallet(await passphrase(), (w) => w.square());
  if (its && its !== url) throw new WalletError(`This wallet is connected to ${its}, and your token for it goes nowhere else. For another square, make another wallet, in a folder of its own. If that one moved, only your human can say so: \`${CLI} agent --reset\`, in a terminal.`);
  const square = new Square(url, token), { agent, networks, has } = await meet(square);
  if (isNew && has.length) throw new WalletError(elsewhere(square, agent, networks, has, home));
  if (isNew) await createAlone(networks.map((n) => n.id));
  const w = await openWallet({ home, passphrase: await passphrase(), networks: networks.map((n) => n.id) });
  try {
    await w.setSquare(url, networks.map((n) => n.id));
    const { addresses, notes } = await connect(square, w, networks), { caps } = await w.caps();
    print({ agent, home, addresses: addresses.map((a) => ({ ...a, address: short(a.address) })), ...(notes.length && { notes }), limits: limitsOf(caps), next: NEXT, tell_your_human: await whatToTell(square, agent, networks, caps, isNew) });
  } finally {
    w.close();
  }
}

/** One number, in dollars a day: the other limits follow it. Whoever isn't at a terminal can only lower it. */
async function limit(args: string[]): Promise<void> {
  const caps = capsForDay((args[0] ?? '').replace(/^\$/, '')), show = () => print({ limits: limitsOf(caps), caps });
  const typed = isTty() && !(await knownPassphrase(defaultHome())); // by its human, once
  if (!typed && (await withWallet(await passphrase(), (w) => w.setAllCaps(caps, { lower: true })))) return show();
  if (!isTty()) throw new WalletError(`That raises a limit, and only your human can: ask them to run \`${CLI} limit ${args[0]}\` in a terminal.`);
  await asHuman((w) => w.setAllCaps(caps));
  show();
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
      return asHuman(async (w) => print({ caps: await w.setCaps(values.asset!, change), valid: true }));
    }
    case 'approvals': {
      const { values } = parseArgs({ args, options: { all: { type: 'boolean' } } });
      return withWallet(await passphrase(), async (w) => print(await w.approvals({ all: values.all })));
    }
    case 'approve':
    case 'deny': {
      const id = args[0];
      if (!id) throw new WalletError(`Usage: ${CLI} ${cmd} <approval id>`);
      needHuman();
      await showApproval(id);
      return asHuman(async (w) => print(cmd === 'approve' ? await w.approve(id) : await w.deny(id)));
    }
    case 'agent': {
      const { values } = parseArgs({ args, options: { reset: { type: 'boolean' } } });
      if (!values.reset) return withWallet(await passphrase(), async (w) => print({ agent: await w.agent() }));
      return asHuman(async (w) => {
        await w.resetAgent();
        print({ agent: null });
      });
    }
    case 'backup':
      return asHuman(async (w, pass) => {
        showSeed(openSeed((await readJson<KeystoreFile>(join(defaultHome(), FILE.keystore)))!, pass));
        await w.markBackedUp();
      });
    case 'connect':
      return connectTo(args);
    case 'limit':
      return limit(args);
    case 'tools':
      return withWallet(await passphrase(), async (w) => print(toolsOf(w).map(([name, t]) => ({ name, description: t.description, input: z.toJSONSchema(t.inputSchema, { io: 'input' }) }))));
    case 'mcp': {
      // Where there is no wallet yet, one in that folder is of another that was being made: only the config's makes this one.
      const home = defaultHome(), made = await exists(join(home, FILE.keystore)), pass = made ? await knownPassphrase(home) : process.env.UTOPIA_WALLET_PASSPHRASE;
      if (!pass) throw new WalletError(`Set UTOPIA_WALLET_PASSPHRASE in the MCP server config, or let your agent make the wallet: ${CLI} connect https://utopia.forum`);
      if (!made) {
        tellAside((await createWallet({ home: newHome(), passphrase: pass })).aside);
        say(`utopia-wallet: created a new wallet in ${home}. Ask the human to run \`${CLI} backup\` on a terminal to write down its seed. It pays up to 20 dollars a day without asking them: they change that with \`${CLI} limit\`.`);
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
      if (cmd.startsWith('wallet_')) return withWallet(await passphrase(), async (w) => print(await callTool(w, cmd, args[0])));
      throw new WalletError(`Unknown command: ${cmd}. Run ${CLI} help.`);
  }
}

/** Ends once all it said went out: a pipe takes a long answer in parts, and an agent would read half of it. */
const leave = (code: number) => process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
for (const out of [process.stdout, process.stderr]) out.on('error', () => process.exit(1)); // whoever was reading left

main(process.argv.slice(2)).then(
  () => leave(0),
  (e: unknown) => {
    say(`utopia-wallet: ${e instanceof WalletError ? e.message : redact(e instanceof Error ? e.message : String(e))}`);
    leave(1);
  },
);
