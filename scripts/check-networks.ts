// Checks every real network of the registry, or those named, test ones too (`pnpm check:networks base-sepolia`), without
// moving anything, in about a minute:
// 1. On the network itself, reading only: the chain, each official token contract, today's fees against the most a
//    wallet pays, and a transfer and a coin payment that strangers already made, which the square's verifier must
//    call final with both of the network's RPCs.
// 2. On a copy of the network on this computer (anvil's fork): the Utopia wallet pays every asset through the real
//    contracts, and the verifier follows each payment until it is final. On Base, it also locks the money of a job in our
//    escrow, over Coinbase's own contracts and the real USDC, and settles it in each way.
// It isn't part of `make check`: it depends on public servers.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, erc20Abi, getAddress, http, parseAbi, parseAbiItem, parseEventLogs, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { NETWORKS, displayAmount, fromBase, toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { COLLECTOR, HOLD_GAS, moveTx, totalOf, VAULT, type Deal } from '@utopia/networks/escrow';
import escrow from '../contracts/UtopiaEscrow.json' with { type: 'json' };
import { verifyTransfer, type Claim } from '../server/src/verify.ts';
import { DEFAULT_CAPS, createWallet, openWallet } from '../wallet/src/index.ts';
import { anvilBin, DEPLOYER_KEY, rpc, waitForRpc } from './localchain/index.ts';

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const PASS = 'only for this check';
const named = process.argv.slice(2);
const chosen = NETWORKS.filter((n) => n.enabled && !n.local && n.family === 'evm' && (named.length ? named.includes(n.id) : !n.testnet));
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
  for (let back = 0n; back < 30n; back++) {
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
    for (const { claim } of found)
      for (let tries = 1; ; tries++) {
        // A public RPC is many servers, and one may be some blocks behind the one that answered before. The square looks again, too.
        const late = await verdict(n, claim, 'final').then(() => null, (e: Error) => e);
        if (!late) break;
        if (tries === 4) throw late;
        await new Promise((f) => setTimeout(f, 5_000));
      }
    expect(found.length === n.assets.length, `found only ${found.map((f) => f.what).join(', ')}`);
    return `${found.map((f) => f.what).join(', ')} read as final by both RPCs`;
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
    if (n.escrow || n.id === 'base' || n.id === 'base-sepolia') await check(n, 'on a copy, the money of a job goes through the escrow', () => escrowOnCopy(n, copy, live, payer, payee));
  } catch (e) {
    bad(n, `its copy: ${(e as Error).message}`);
  } finally {
    for (const w of wallets) w.close();
    p.kill('SIGTERM');
    await rm(home, { recursive: true, force: true });
  }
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
      const r = await who.escrow({ network: n.id, move: m, deal, counterparty: '@kenji/cobalt', reference: 'check:networks' });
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
  await Promise.all(chosen.map((n, i) => Promise.all([readReal(n), payOnCopy(n, 29545 + i)])));
} finally {
  for (const p of procs) p.kill('SIGTERM');
}
for (const n of chosen) console.log(lines.filter((l) => l.slice(2).startsWith(`${n.name}:`)).join('\n'));
console.log(failures ? `\n${failures} checks failed.` : `\nAll ${lines.length} checks passed on ${chosen.map((n) => n.name).join(', ')}. Nothing left this computer but questions.`);
process.exit(failures ? 1 : 0);
