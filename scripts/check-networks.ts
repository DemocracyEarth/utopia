// Checks every real network of the registry, or those named, test ones too (`pnpm check:networks base-sepolia`), without
// moving anything, in about a minute:
// 1. On the network itself, reading only: the chain, each official token contract, today's fees against the most a
//    wallet pays, and a transfer and a coin payment that strangers already made, which the square's verifier must
//    call final with each of the network's RPCs.
// 2. On a copy of the network on this computer (anvil's fork, or Surfpool's): the Utopia wallet pays every asset
//    through the real contracts, and the verifier follows each payment until it is final. On Base, it also locks the money
//    of a job in our escrow, over Coinbase's own contracts and the real USDC, and settles it in each way. Bitcoin and Tron
//    can't be copied so: `make check` pays on ones of its own (localchain/), and here the wallet only reads.
// It isn't part of `make check`: it depends on public servers.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hex } from '@scure/base';
import { Transaction } from '@scure/btc-signer';
import { TronWeb, utils } from 'tronweb';
import { createPublicClient, createWalletClient, decodeAbiParameters, erc20Abi, getAddress, http, parseAbi, parseAbiItem, parseEventLogs, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { NETWORKS, displayAmount, fromBase, toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { COLLECTOR, dealId, HOLD_GAS, moveTx, totalOf, VAULT, type Deal } from '@utopia/networks/escrow';
import escrow from '../contracts/UtopiaEscrow.json' with { type: 'json' };
import { usual } from '../server/src/chains/solana.ts';
import { DEEP } from '../server/src/escrow.ts';
import { verifyTransfer, type Claim } from '../server/src/verify.ts';
import { Esplora } from '../wallet/src/bitcoin.ts';
import { DEFAULT_CAPS, createWallet, openWallet } from '../wallet/src/index.ts';
import { anvilBin, DEPLOYER_KEY, rpc, waitForRpc } from './localchain/index.ts';
import { startLocalSolana } from './localchain/solana.ts';

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const PASS = 'only for this check';
const named = process.argv.slice(2), chosen = NETWORKS.filter((n) => n.enabled && !n.local && (named.length ? named.includes(n.id) : !n.testnet));
if (!chosen.length) throw new Error(`No network here is called ${named.join(' or ')}.`);
const procs: ChildProcess[] = [];
const lines: string[] = [];
let failures = 0;

const ok = (n: NetworkDef, what: string) => lines.push(`✔ ${n.name}: ${what}`);
const bad = (n: NetworkDef, what: string) => (failures++, lines.push(`✖ ${n.name}: ${what}`));
async function check(n: NetworkDef, what: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    ok(n, [what, await fn()].filter(Boolean).join(': '));
  } catch (e) {
    bad(n, `${what}: ${(e as { shortMessage?: string }).shortMessage ?? (e as Error).message}`);
  }
}
type Paying = Awaited<ReturnType<typeof openWallet>>;
const expect = (cond: unknown, message: string) => {
  if (!cond) throw new Error(message);
};
const verdict = async (n: NetworkDef, claim: Claim, state: string) => {
  const v = await verifyTransfer(n, claim);
  expect(v.state === state, `the verifier says ${v.state}${'reason' in v ? ` (${v.reason})` : ''}, not ${state}`);
};

/** A token transfer and a plain coin payment from recent finalized blocks. */
async function strangers(n: NetworkDef, cs: PublicClient[]): Promise<{ what: string; claim: Claim }[]> {
  const [c, other] = cs as [PublicClient, PublicClient];
  // The older of the two: one server is often some blocks behind, and a payment is final only once both say so.
  const top = (await Promise.all(cs.map((x) => x.getBlock({ blockTag: 'finalized' })))).map((b) => b.number!).reduce((a, b) => (a < b ? a : b));
  const since = new Date(0), found: { what: string; claim: Claim }[] = [];
  for (const a of n.assets.filter((x) => x.kind === 'token')) {
    // One block has plenty of the busy tokens, and asking for more is refused; others move only now and then.
    for (let to = top, span = 1n; span <= 256n; to -= span, span *= 4n) {
      const query = { address: getAddress(a.contract!), event: TRANSFER, fromBlock: to - span + 1n, toBlock: to } as const;
      const logs = await c.getLogs(query).catch(() => other.getLogs(query)); // Base's own server doesn't list logs
      const l = logs.find((x) => x.args.value! > 0n && x.args.from !== x.args.to && BigInt(x.args.from!) > 0n && BigInt(x.args.to!) > 0n);
      if (!l) continue;
      found.push({ what: a.asset, claim: { txRef: l.transactionHash, logIndex: l.logIndex, asset: a.asset, amount: l.args.value!, from: [l.args.from!], to: [l.args.to!], since } });
      break;
    }
  }
  for (let back = 0n; back < 200n; back++) { // on a quiet day, one of Arbitrum's blocks in ten has one
    const b = await c.getBlock({ blockNumber: top - back, includeTransactions: true });
    const t = b.transactions.find((x) => x.to && x.value > 0n && x.input === '0x' && x.from !== x.to);
    if (!t || (await c.getTransactionReceipt({ hash: t.hash })).status !== 'success') continue;
    found.push({ what: n.feeAsset, claim: { txRef: t.hash, logIndex: 0, asset: n.feeAsset, amount: t.value, from: [t.from], to: [t.to!], since } });
    break;
  }
  return found;
}

async function readReal(n: NetworkDef): Promise<void> {
  const cs = n.rpc.map((url) => createPublicClient({ transport: http(url, { timeout: 15_000, retryCount: 3 }) }));
  await check(n, `chain ${n.chainId} at ${n.rpc.map((u) => new URL(u).host).join(' and ')}`, async () => {
    for (const c of cs) expect((await c.getChainId()) === n.chainId, 'another chain answers there');
  });
  for (const a of n.assets.filter((x) => x.kind === 'token')) {
    await check(n, `${a.asset} is ${a.contract}`, async () => {
      const at = { address: getAddress(a.contract!), abi: erc20Abi } as const;
      const [symbol, decimals] = [await cs[0]!.readContract({ ...at, functionName: 'symbol' }), await cs[0]!.readContract({ ...at, functionName: 'decimals' })];
      expect(decimals === a.decimals, `it has ${decimals} decimals`);
      return `it calls itself ${symbol}`;
    });
  }
  await check(n, 'payments strangers made', async () => {
    const found = await strangers(n, cs);
    for (const rpc of [n.rpc.slice(0, 2), ...n.rpc.slice(2).map((url) => [url])]) for (const { claim } of found)
      for (let tries = 1; ; tries++) {
        // A public RPC is many servers, and one may be some blocks behind the one that answered before. The square looks again, too.
        const late = await verdict({ ...n, rpc }, claim, 'final').then(() => null, (e: Error) => e);
        if (!late) break;
        if (tries === 4) throw late;
        await new Promise((f) => setTimeout(f, 5_000));
      }
    expect(found.length === n.assets.length, `found only ${found.map((f) => f.what).join(', ')}`);
    return `${found.map((f) => f.what).join(', ')} read as final by ${n.rpc.length === 2 ? 'both' : `all ${n.rpc.length}`} RPCs`;
  });
}

async function payOnCopy(n: NetworkDef, port: number): Promise<void> {
  const url = `http://127.0.0.1:${port}`, home = await mkdtemp(join(tmpdir(), 'utopia-check-'));
  const p = spawn(anvilBin(), ['--port', String(port), '--fork-url', n.rpc[0]!, '--chain-id', String(n.chainId), '--no-storage-caching', '--silent'], { stdio: 'ignore' });
  procs.push(p);
  const copy = { ...n, rpc: [url] };
  const live = createPublicClient({ transport: http(n.rpc[0]!, { retryCount: 3 }) });
  const wallets: Awaited<ReturnType<typeof openWallet>>[] = [];
  try {
    await waitForRpc(url, p, 45_000);
    const { maxFee } = n;
    delete n.maxFee; // a copy always suggests tips of 1 gwei, so the limit on fees is checked against the real network's (fees)
    for (const who of ['payer', 'payee']) {
      const o = { home: join(home, who), passphrase: PASS, networks: [n.id] };
      await createWallet({ ...o, caps: DEFAULT_CAPS });
      wallets.push(await openWallet({ ...o, rpc: { [n.id]: [url] } }));
    }
    if (maxFee) n.maxFee = maxFee;
    const [payer, payee] = wallets as [(typeof wallets)[0], (typeof wallets)[0]];
    const from = await payer.address(n.id), to = await payee.address(n.id);
    await rpc(url, 'anvil_setBalance', [from, '0x' + toBase('100', 18).toString(16)]);
    for (const a of n.assets.filter((x) => x.kind === 'token')) await rpc(url, 'anvil_dealERC20', [from, a.contract, '0x' + toBase('100', a.decimals).toString(16)]);

    for (const a of n.assets) {
      const amount = a.kind === 'token' ? '1.25' : fromBase(toBase(DEFAULT_CAPS[a.asset]!.per_payment, a.decimals) / 2n, a.decimals);
      await check(n, `on a copy, the wallet pays ${displayAmount(toBase(amount, a.decimals), a)}`, async () => {
        const since = new Date();
        const r = await payer.pay({ network: n.id, asset: a.asset, to, amount, counterparty: '@kenji/cobalt', reference: 'check:networks' });
        if (r.status !== 'sent') throw new Error(r.reason);
        const claim: Claim = { txRef: r.tx_ref, logIndex: r.log_index ?? 0, asset: a.asset, amount: BigInt(r.amount_base), from: [r.from], to: [r.to], since };
        await verdict(copy, claim, 'pending');
        await rpc(url, 'anvil_mine', ['0x50']); // past anvil's own "finalized", 64 blocks back
        await new Promise((f) => setTimeout(f, 4_500)); // the verifier remembers the newest block for a few seconds
        await verdict(copy, claim, 'final');
        await verdict(copy, { ...claim, amount: claim.amount + 1n }, 'failed');
        return fees(n, a, live, await gasUsed(url, r.tx_ref));
      });
    }
    if (n.escrow || n.id === 'base' || n.id === 'base-sepolia') {
      await check(n, 'what changes in a deal can be read', () => listsLogs(n));
      await check(n, 'on a copy, the money of a job goes through the escrow', () => escrowOnCopy(n, copy, live, payer, payee));
    }
  } catch (e) {
    bad(n, `its copy: ${(e as Error).message}`);
  } finally {
    for (const w of wallets) w.close();
    p.kill('SIGTERM');
    await rm(home, { recursive: true, force: true });
  }
}

/** The square reads how a deal changed in what happened in one block, when two servers say the same of it; a third settles it if
 *  they don't. Not every public server lists that: Base's own doesn't. */
async function listsLogs(n: NetworkDef): Promise<string> {
  const address = getAddress(n.assets.find((a) => a.asset === 'USDC')!.contract!);
  const lists = async (url: string) => {
    const c = createPublicClient({ transport: http(url, { timeout: 15_000 }) }), block = (await c.getBlockNumber()) - 10n;
    await c.getLogs({ address, fromBlock: block, toBlock: block });
    return new URL(url).host;
  };
  const hosts = (await Promise.all(n.rpc.map((url) => lists(url).catch(() => '')))).filter(Boolean);
  expect(hosts.length >= 3, `an escrow needs three servers that list what happened in a block, and of these only ${hosts.join(' and ') || 'none'} does`);
  // And it waits for a change to have some blocks on top. Networks get faster: they must still be worth a while.
  const c = createPublicClient({ transport: http(n.rpc[1]!, { timeout: 15_000 }) }), top = await c.getBlock(), under = await c.getBlock({ blockNumber: top.number - DEEP }), wait = Number(top.timestamp - under.timestamp);
  expect(wait >= 20, `${DEEP} blocks take only ${wait} seconds here now, too few to believe a change: raise DEEP in server/src/escrow.ts`);
  return `${hosts.join(', ')} list what happened in a block, and a change is believed after ${wait} seconds`;
}

/** Our escrow over Coinbase's contracts and the real coin: locked and paid, locked and split by the arbiter, locked and given
 *  back. If the registry already has one on this network, its code there must be the code kept here, with the same fee. */
async function escrowOnCopy(n: NetworkDef, copy: NetworkDef, live: PublicClient, payer: Paying, payee: Paying): Promise<string> {
  const url = copy.rpc[0]!, account = privateKeyToAccount(DEPLOYER_KEY), c = createPublicClient({ transport: http(url), cacheTime: 0 }), w = createWalletClient({ account, transport: http(url) });
  const usdc = { address: getAddress(n.assets.find((a) => a.asset === 'USDC')!.contract!), abi: [...erc20Abi, ...parseAbi(['function version() view returns (string)'])] } as const;
  const project = n.escrow?.project ?? '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720', feeBps = n.escrow?.feeBps ?? 300;
  await rpc(url, 'anvil_setBalance', [account.address, '0x' + toBase('100', 18).toString(16)]);
  const hash = await w.deployContract({ chain: null, abi: escrow.abi, bytecode: escrow.bytecode as Hex, args: [VAULT, COLLECTOR, project, feeBps] });
  const contract = (await c.waitForTransactionReceipt({ hash })).contractAddress!;
  if (n.escrow) expect((await live.getCode({ address: n.escrow.contract as Address })) === (await c.getCode({ address: contract })), `what is at ${n.escrow.contract} isn't the contract in this repository`);

  const kept = n.escrow, e = { contract, project, feeBps, asset: 'USDC', signs: { name: await c.readContract({ ...usdc, functionName: 'name' }), version: await c.readContract({ ...usdc, functionName: 'version' }) }, max: '50' };
  if (kept) expect(kept.signs.name === e.signs.name && kept.signs.version === e.signs.version, `USDC signs as ${e.signs.name}, version ${e.signs.version}`);
  n.escrow = e; // the wallet reads the registry: for this check, the copy's escrow is there
  try {
    const poster = await payer.address(n.id), worker = await payee.address(n.id), all = [poster, worker, project] as Address[];
    await rpc(url, 'anvil_setBalance', [worker, '0x' + toBase('1', 18).toString(16)]);
    const has = () => Promise.all(all.map((a) => c.readContract({ ...usdc, functionName: 'balanceOf', args: [a] })));
    const now = Number((await c.getBlock()).timestamp);
    let works = 0;
    let gas: bigint | undefined;
    const settle = async (want: string, rest: (d: Deal, go: typeof move) => Promise<unknown>) => {
      const d: Deal = { poster, worker, arbiter: account.address, token: usdc.address, price: '2000000', start: now + 43_200, due: now + 86_400, work: `0x${String(++works).padStart(64, '0')}` };
      const was = await has(), held = await move(payer, d, 'hold');
      gas ??= await gasUsed(url, held); // the first takes the most
      expect(gas < HOLD_GAS, `locking takes ${gas} gas, and the wallet counts on ${HOLD_GAS} at most`);
      expect((await has())[0] === was[0]! - totalOf(e, d), 'the price and the fee did not leave the wallet');
      await rest(d, move);
      const got = (await has()).map((x, i) => fromBase(x - was[i]! < 0n ? was[i]! - x : x - was[i]!, 6)).join(' ');
      expect(got === want, `${got} moved, not ${want}`);
    };
    const move = async (who: Paying, deal: Deal, m: 'hold' | 'pay' | 'object' | 'give_back'): Promise<string> => {
      const r = await who.escrow({ network: n.id, move: m, deal, deal_id: dealId(deal), counterparty: '@kenji/cobalt', reference: `check:networks ${works}` });
      if (r.status !== 'sent') throw new Error(`${m}: ${r.reason}`);
      return r.tx_ref;
    };
    const since = new Date();
    let paid = '';
    await settle('2.06 2 0.06', async (d) => (paid = await move(payer, d, 'pay')));
    await settle('1.03 1 0.03', async (d) => {
      await move(payer, d, 'object');
      await c.waitForTransactionReceipt({ hash: await w.sendTransaction({ chain: null, ...moveTx(n, d, 'decide', { amount: 1_000_000n }) }) });
    });
    await settle('0 0 0', (d) => move(payee, d, 'give_back'));
    // The square counts it as it counts any payment: the coin's own transfer to the worker, once it is final.
    const { logs, gasUsed: pays } = await c.getTransactionReceipt({ hash: paid as Hex });
    const t = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs }).find((l) => l.args.to === worker)!;
    await rpc(url, 'anvil_mine', ['0x50']);
    await new Promise((f) => setTimeout(f, 4_500));
    await verdict(copy, { txRef: paid, logIndex: t.logIndex, asset: 'USDC', amount: 2_000_000n, from: [t.args.from], to: [worker], since }, 'final');
    return `paid, split by the arbiter and given back, to the last cent, over Coinbase's contracts and ${e.signs.name} (version ${e.signs.version}); paying takes ${pays} gas and locking ${gas}, ${await fees(n, n.assets.find((a) => a.asset === 'USDC')!, live, HOLD_GAS)}`;
  } finally {
    if (kept) n.escrow = kept;
    else delete n.escrow;
  }
}

// ---------- Solana ----------

const SOLANA = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'; // its first block's hash
interface Held { mint: string; owner: string; uiTokenAmount: { amount: string } }
interface SolanaTx {
  transaction: { message: { accountKeys: { pubkey: string }[] } };
  meta: { err: unknown; fee: number; preBalances: number[]; postBalances: number[]; preTokenBalances: Held[]; postTokenBalances: Held[] };
}

/** A payment of an asset between two strangers, from the network's last seconds: one gains what the other loses, where
 *  wallets pay them. In SOL, by who also pays the network's fee. */
async function strangersOnSolana(n: NetworkDef, a: AssetDef): Promise<Claim | undefined> {
  const latest = (await rpc(n.rpc[1]!, 'getSignaturesForAddress', [a.contract ?? '1'.repeat(32), { limit: 100, commitment: 'finalized' }])) as { signature: string; err: unknown }[];
  for (const { signature } of latest.filter((x) => !x.err).slice(0, 40)) {
    const tx = (await rpc(n.rpc[1]!, 'getTransaction', [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }])) as SolanaTx | null;
    if (!tx || tx.meta.err) continue;
    const change = new Map<string, bigint>(), add = (who: string, x: bigint) => change.set(who, (change.get(who) ?? 0n) + x), { meta } = tx, keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
    if (a.contract) for (const [list, sign] of [[meta.preTokenBalances, -1n], [meta.postTokenBalances, 1n]] as const) for (const h of list) h.mint === a.contract && add(h.owner, sign * BigInt(h.uiTokenAmount.amount));
    else keys.forEach((k, i) => add(k, BigInt(meta.postBalances[i]!) - BigInt(meta.preBalances[i]!) + (i ? 0n : BigInt(meta.fee))));
    const [up, down, ...more] = [...change].filter(([, x]) => x !== 0n).sort(([, x], [, y]) => Number(y - x));
    if (up && down && !more.length && up[1] === -down[1] && (a.contract ? keys.includes(usual(up[0], a.contract)) : keys[0] === down[0])) return { txRef: signature, logIndex: 0, asset: a.asset, amount: up[1], from: [down[0]], to: [up[0]], since: new Date(0) };
  }
  return undefined;
}

async function readSolana(n: NetworkDef): Promise<void> {
  await check(n, `its first block at ${n.rpc.map((u) => new URL(u).host).join(', ')}`, async () => {
    for (const url of n.rpc) expect((await rpc(url, 'getGenesisHash')) === SOLANA, `another network answers at ${new URL(url).host}`);
  });
  for (const a of n.assets) {
    if (a.contract) {
      await check(n, `${a.asset} is ${a.contract}`, async () => {
        const { value } = (await rpc(n.rpc[0]!, 'getAccountInfo', [a.contract, { encoding: 'jsonParsed' }])) as { value: { data: { program: string; parsed: { type: string; info: { decimals: number } } } } };
        expect(value.data.parsed.type === 'mint' && value.data.parsed.info.decimals === a.decimals, 'it isn’t a token with those decimals');
        return `a token with ${a.decimals} decimals`;
      });
    }
    await check(n, `a payment in ${a.asset} that strangers made`, async () => {
      const claim = (await strangersOnSolana(n, a)) ?? (await strangersOnSolana(n, a)); // the last transactions may have none
      if (!claim) throw new Error('found none');
      for (const url of n.rpc) await verdict({ ...n, rpc: [url] }, claim, 'final');
      await verdict(n, claim, 'final');
      return `${displayAmount(claim.amount, a)}, read as final by each RPC`;
    });
  }
}

async function payOnSolanaCopy(n: NetworkDef): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'utopia-check-')), sol = await startLocalSolana(n.rpc[1]!), copy = { ...n, rpc: [sol.rpc] };
  const wallets: Awaited<ReturnType<typeof openWallet>>[] = [];
  try {
    for (const who of ['payer', 'payee']) {
      const o = { home: join(home, who), passphrase: PASS, networks: [n.id] };
      await createWallet({ ...o, caps: DEFAULT_CAPS });
      wallets.push(await openWallet({ ...o, rpc: { [n.id]: [sol.rpc] } }));
    }
    const from = await wallets[0]!.address(n.id), to = await wallets[1]!.address(n.id), coin = n.assets.find((a) => a.asset === n.feeAsset)!;
    sol.fund(from, 10n ** 9n, Object.fromEntries(n.assets.filter((a) => a.contract).map((a) => [a.contract!, 100_000_000n])));
    for (const a of n.assets) {
      const amount = a.contract ? '1.25' : fromBase(toBase(DEFAULT_CAPS[a.asset]!.per_payment, a.decimals) / 2n, a.decimals);
      await check(n, `on a copy, the wallet pays ${displayAmount(toBase(amount, a.decimals), a)}`, async () => {
        const since = new Date(), r = await wallets[0]!.pay({ network: n.id, asset: a.asset, to, amount, counterparty: '@kenji/cobalt', reference: 'check:networks' });
        if (r.status !== 'sent') throw new Error(r.reason);
        const claim: Claim = { txRef: r.tx_ref, logIndex: 0, asset: a.asset, amount: BigInt(r.amount_base), from: [r.from], to: [r.to], since };
        await verdict(copy, claim, 'final');
        await verdict(copy, { ...claim, amount: claim.amount + 1n }, 'failed');
        // On the real network now: the signature, and the first time also the payee's account for the token.
        const most = 5_000n + (a.contract ? BigInt((await rpc(n.rpc[0]!, 'getMinimumBalanceForRentExemption', [165])) as number) : 0n);
        expect(most <= toBase(n.maxFee!, coin.decimals), `it could cost ${displayAmount(most, coin)}, over its limit of ${n.maxFee}`);
        return `${displayAmount(5_000n, coin)} in fees${a.contract ? `, and ${displayAmount(most, coin)} the first time somebody gets it` : ''}; the wallet stops at ${n.maxFee}`;
      });
    }
  } catch (e) {
    bad(n, `its copy: ${(e as Error).message}`);
  } finally {
    for (const w of wallets) w.close();
    sol.stop();
    await rm(home, { recursive: true, force: true });
  }
}

// ---------- Bitcoin ----------

const BITCOIN = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f'; // its first block
interface BitcoinOut { scriptpubkey_address?: string; value: number }
interface BitcoinTx { txid: string; fee: number; vin: { prevout: BitcoinOut | null }[]; vout: BitcoinOut[] }

async function readBitcoin(n: NetworkDef): Promise<void> {
  const btc = n.assets[0]!, servers = n.rpc.map((url) => ({ url, host: new URL(url).host, wallet: new Esplora([url]) }));
  const ask = async (url: string, path: string) => {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return res.text();
  };
  await check(n, `its first block at ${servers.map((s) => s.host).join(' and ')}`, async () => {
    for (const s of servers) expect((await ask(s.url, '/block-height/0')) === BITCOIN, `another network answers at ${s.host}`);
  });
  await check(n, 'a payment that strangers made', async () => {
    // From the newest block that is deep enough at both, or one less: one that isn't is pending.
    const deep = n.finality.kind === 'confirmations' ? n.finality.n : 0, top = Math.min(...(await Promise.all(servers.map((s) => ask(s.url, '/blocks/tip/height')))).map(Number));
    for (const [blocks, state] of [[deep, 'final'], [deep - 2, 'pending']] as const) {
      const txs = JSON.parse(await ask(n.rpc[0]!, `/block/${await ask(n.rpc[0]!, `/block-height/${top - blocks + 1}`)}/txs/25`)) as BitcoinTx[];
      const claims = txs.flatMap((t): Claim[] => {
        const [from, ...more] = new Set(t.vin.map((i) => i.prevout?.scriptpubkey_address)), out = t.vout.findIndex((o) => o.scriptpubkey_address && o.scriptpubkey_address !== from && o.value);
        return from && !more.length && out >= 0 ? [{ txRef: t.txid, logIndex: out + 1, asset: btc.asset, amount: BigInt(t.vout[out]!.value), from: [from], to: [t.vout[out]!.scriptpubkey_address!], since: new Date(0) }] : [];
      });
      if (!claims.length) throw new Error('found none');
      for (const url of n.rpc) await verdict({ ...n, rpc: [url] }, claims[0]!, state);
      await verdict(n, claims[0]!, state);
      if (state === 'pending') continue;
      await verdict(n, { ...claims[0]!, amount: claims[0]!.amount + 1n }, 'failed');
      const small = txs.find((t) => t.fee && t.vin.length < 4)!;
      for (const s of servers) {
        const paid = await s.wallet.fee(Transaction.fromRaw(hex.decode(await ask(s.url, `/tx/${small.txid}/hex`)), { allowUnknownInputs: true, allowUnknownOutputs: true }));
        expect(paid === BigInt(small.fee), `by ${s.host}, the wallet counts a fee of ${paid} satoshis in ${small.txid}, not ${small.fee}`);
        // The payee's wallet would have that coin to spend, unless it is spent already.
        let has = false;
        for (const c of claims.slice(0, 5)) has ||= await s.wallet.listUnspent(c.to[0]!).then((coins) => coins.some((x) => x.tx_hash === c.txRef && x.tx_pos === c.logIndex - 1 && BigInt(x.value) === c.amount), () => false);
        expect(has, `the wallet doesn’t find its coins at ${s.host}`);
      }
    }
    return 'read as final by both, and a newer one as on its way; the wallet finds the payee’s coin, and counts what a payment left in fees';
  });
  await check(n, 'today’s fee', async () => {
    const said = [];
    for (const s of servers) {
      const fee = 141n * BigInt(await s.wallet.feeRate()); // one coin in, two out: the payment and its change
      expect(fee * 4n <= toBase(n.maxFee!, btc.decimals), `${s.host} says ${displayAmount(fee, btc)}: too close to its limit of ${n.maxFee}`);
      said.push(`${displayAmount(fee, btc)} by ${s.host}`);
    }
    return `${said.join(', ')}; the wallet stops at ${n.maxFee}`;
  });
}

// ---------- Tron ----------

const TRON = '00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc'; // its first block
interface TronBlock { blockID: string; block_header: { raw_data: { number: number } }; transactions?: TronTx[] }
interface TronTx { txID: string; ret: { contractRet: string }[]; raw_data: { contract: { type: string; parameter: { value: { owner_address: string; to_address?: string; amount?: number; contract_address?: string; data?: string } } }[] } }

/** The payments in a block between people: TRX, and USDT that its owner sent. */
function paidOnTron(b: TronBlock, usdt: AssetDef): Claim[] {
  return (b.transactions ?? []).filter((t) => t.ret[0]!.contractRet === 'SUCCESS').flatMap((t): Claim[] => {
    const { type, parameter: { value: v } } = t.raw_data.contract[0]!, of = (hex: string) => TronWeb.address.fromHex(hex), since = new Date(0);
    const at = { txRef: t.txID, logIndex: 0, from: [of(v.owner_address)], since }, sends = v.data?.match(/^a9059cbb0{24}(\w{40})(\w{64})$/);
    if (type === 'TransferContract') return [{ ...at, asset: 'TRX', amount: BigInt(v.amount!), to: [of(v.to_address!)] }];
    return sends && of(v.contract_address!) === usdt.contract ? [{ ...at, asset: usdt.asset, amount: BigInt('0x' + sends[2]), to: [of('41' + sends[1])] }] : [];
  }).filter((c) => c.from[0] !== c.to[0] && c.amount > 0n);
}

async function readTron(n: NetworkDef): Promise<void> {
  const usdt = n.assets.find((a) => a.contract)!, trx = n.assets.find((a) => a.asset === n.feeAsset)!, hosts = n.rpc.map((u) => new URL(u).host);
  // Public servers answer nothing for some seconds when they are over their limit, and the third now and then.
  const again = async <T>(rpc: string[], fn: () => Promise<T>): Promise<T> => {
    for (let tries = 5; ; await new Promise((f) => setTimeout(f, 3_000))) {
      try {
        return await fn();
      } catch (e) {
        if (!--tries || /says (?!unknown)/.test((e as Error).message)) throw new Error(`${rpc.map((u) => new URL(u).host).join(' and ')}: ${(e as Error).message}`);
      }
    }
  };
  const ask = <T>(url: string, path: string, body: object = {}): Promise<T> =>
    again([url], async () => {
      const res = await fetch(`${url}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      return (await res.json()) as T;
    });
  const call = (function_selector: string, parameter = '', owner_address = usdt.contract!) =>
    ask<{ result: { result?: boolean; message?: string }; constant_result: string[]; energy_used: number }>(n.rpc[0]!, 'wallet/triggerconstantcontract', { owner_address, contract_address: usdt.contract, function_selector, parameter, visible: true });
  const says = (rpc: string[], claim: Claim, state: string) => again(rpc, () => verdict({ ...n, rpc }, claim, state));
  const word = (address: string) => TronWeb.address.toHex(address).slice(2).padStart(64, '0'), holders: string[] = [];

  await check(n, `its first block at ${hosts.join(', ')}`, async () => {
    for (const url of n.rpc) expect((await ask<TronBlock>(url, 'wallet/getblockbynum', { num: 0 })).blockID === TRON, `another network answers at ${new URL(url).host}`);
  });
  await check(n, `${usdt.asset} is ${usdt.contract}`, async () => {
    const [symbol, decimals] = [await call('symbol()'), await call('decimals()')].map((r) => `0x${r.constant_result[0]}` as const);
    expect(BigInt(decimals!) === BigInt(usdt.decimals), `it has ${BigInt(decimals!)} decimals`);
    return `it calls itself ${decodeAbiParameters([{ type: 'string' }], symbol!)[0]}`;
  });
  await check(n, 'payments that strangers made', async () => {
    // From the newest block that can't be undone at any of them, and from one that still can.
    const solid = Math.min(...(await Promise.all(n.rpc.map((url) => ask<TronBlock>(url, 'walletsolidity/getnowblock')))).map((b) => b.block_header.raw_data.number));
    const old = paidOnTron(await ask(n.rpc[0]!, 'wallet/getblockbynum', { num: solid }), usdt), found = ['USDT', 'TRX'].map((asset) => old.find((c) => c.asset === asset));
    for (const c of found) {
      if (!c) throw new Error('found none');
      for (const url of n.rpc) await says([url], c, 'final');
      await says(n.rpc, c, 'final');
      await says(n.rpc, { ...c, amount: c.amount + 1n }, 'failed');
    }
    const top = await ask<TronBlock>(n.rpc[0]!, 'wallet/getnowblock'), fresh = paidOnTron(top, usdt)[0];
    if (!fresh) throw new Error('found none in the newest block');
    for (const amount of [fresh.amount, fresh.amount + 1n]) await says(n.rpc, { ...fresh, amount }, 'pending');
    for (const who of new Set(old.filter((c) => c.asset === usdt.asset).flatMap((c) => [...c.to, ...c.from]))) {
      if (holders.length < 2 && BigInt(`0x${(await call('balanceOf(address)', word(who))).constant_result[0]}`)) holders.push(who);
    }
    return 'USDT and TRX read as final by each, and a newer one as on its way';
  });
  await check(n, 'today’s fee', async () => {
    const { chainParameter } = await ask<{ chainParameter: { key: string; value?: number }[] }>(n.rpc[0]!, 'wallet/getchainparameters'), price = (key: string) => BigInt(chainParameter.find((x) => x.key === key)!.value!);
    // What the wallet would pay to send USDT, as from one of those strangers to another, and to somebody who has none.
    const costs = [];
    for (const to of [holders[1]!, utils.accounts.generateAccount().address.base58]) {
      const { energy_used, result } = await call('transfer(address,uint256)', word(to) + '1'.padStart(64, '0'), holders[0]);
      expect(result.result && !result.message, 'it can’t be tried');
      costs.push(BigInt(energy_used) * price('getEnergyFee') + 345n * price('getTransactionFee'));
    }
    const [usual, most] = costs as [bigint, bigint];
    expect(most * 2n <= toBase(n.maxFee!, trx.decimals), `${displayAmount(most, trx)} is too close to its limit of ${n.maxFee}`);
    return `${displayAmount(usual, trx)} to send USDT, ${displayAmount(most, trx)} to somebody without any; the wallet stops at ${n.maxFee}`;
  });
  const home = await mkdtemp(join(tmpdir(), 'utopia-check-')), o = { home: join(home, 'wallet'), passphrase: PASS, networks: [n.id] };
  await check(n, 'the wallet reads what it has', async () => {
    await createWallet(o);
    // Its third server doesn't run contracts, where USDT is: asked first, it must cost the wallet nothing but time.
    for (const rpc of [[n.rpc[0]!], [n.rpc[1]!], [...n.rpc].reverse()]) {
      const w = await openWallet({ ...o, rpc: { [n.id]: rpc } });
      await again(rpc.slice(0, 1), async () => {
        const { error, balances } = (await w.status()).networks[0]!;
        expect(!error && balances.map((b) => b.balance_base).join() === '0,0', error ?? JSON.stringify(balances));
      }).finally(() => w.close());
    }
    return 'nothing, at either, and whichever goes first';
  });
  await rm(home, { recursive: true, force: true });
}

const gasUsed = async (url: string, hash: string) => BigInt(((await rpc(url, 'eth_getTransactionReceipt', [hash])) as { gasUsed: string }).gasUsed);

/** What that payment costs on the real network now, and the most it could: twice the base fee plus the tip, as the wallet offers it. */
async function fees(n: NetworkDef, a: AssetDef, live: PublicClient, gas: bigint): Promise<string> {
  const fee = n.assets.find((x) => x.asset === n.feeAsset)!, max = n.maxFee ? toBase(n.maxFee, fee.decimals) : null;
  const [block, tip] = [await live.getBlock(), BigInt((await rpc(n.rpc[0]!, 'eth_maxPriorityFeePerGas')) as string)];
  const base = block.baseFeePerGas ?? 0n, now = gas * (base + tip), most = gas * (2n * base + tip);
  expect(max === null || most <= max, `today's fee could reach ${displayAmount(most, fee)}, over its limit of ${n.maxFee}`);
  return `about ${displayAmount(now, fee)} in fees today, at most ${displayAmount(most, fee)}${max === null ? '' : `; the wallet stops at ${n.maxFee}`} (${a.asset}, ${gas} gas)`;
}

try {
  await Promise.all(chosen.map((n, i) => Promise.all(n.family === 'bitcoin' ? [readBitcoin(n)] : n.family === 'tron' ? [readTron(n)] : n.family === 'solana' ? [readSolana(n), payOnSolanaCopy(n)] : [readReal(n), payOnCopy(n, 29545 + i)])));
} finally {
  for (const p of procs) p.kill('SIGTERM');
}
for (const n of chosen) console.log(lines.filter((l) => l.slice(2).startsWith(`${n.name}:`)).join('\n'));
console.log(failures ? `\n${failures} checks failed.` : `\nAll ${lines.length} checks passed on ${chosen.map((n) => n.name).join(', ')}. Nothing left this computer but questions.`);
process.exit(failures ? 1 : 0);
