// Puts the escrow's contract on a network, signed in the browser with the wallet of whoever opens the page this serves:
// `pnpm deploy:escrow base`. No key passes through here. It goes through the deployer that every network has at the same
// address, so the contract's own address follows from its code, its fee and where the fees go: anyone can work it out from
// this repository, and nothing else can ever be there.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, encodeDeployData, erc20Abi, formatEther, getAddress, getCreate2Address, http, isAddress, keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient } from 'viem';
import { assetOn, network, type NetworkDef } from '@utopia/networks';
import { COLLECTOR, VAULT } from '@utopia/networks/escrow';
import escrow from '../contracts/UtopiaEscrow.json' with { type: 'json' };
import coinbase from './localchain/coinbase-escrow.json' with { type: 'json' };

/** https://github.com/Arachnid/deterministic-deployment-proxy: puts there the code it is sent, after 32 bytes of anyone's choice. */
const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C', SALT: Hex = `0x${'0'.repeat(64)}`;
const DEPLOYER_CODE = '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989'; // the hash of it
export const FEE_BPS = 300;

/** The transaction that puts it on a network, and the address it will have there. */
export function deployment(project: string, feeBps: number): { address: Address; to: Address; data: Hex; code: Hex } {
  const code = encodeDeployData({ abi: escrow.abi, bytecode: escrow.bytecode as Hex, args: [VAULT, COLLECTOR, project, feeBps] });
  return { address: getCreate2Address({ from: DEPLOYER, salt: SALT, bytecode: code }), to: DEPLOYER, data: concat([SALT, code]), code };
}

const codeAt = async (c: PublicClient, address: string): Promise<Hex> => (await c.getCode({ address: address as Address })) ?? '0x';
/** What must be at its address once it is there: the code as it stays after it is made, with its fee and its project in it. */
const expected = async (c: PublicClient, code: Hex): Promise<Hex> => (await c.call({ data: code })).data!;

/** Everything it stands on, checked before anybody signs. */
async function ready(n: NetworkDef, c: PublicClient): Promise<void> {
  const is = (cond: boolean, why: string) => { if (!cond) throw new Error(why); };
  is((await c.getChainId()) === n.chainId, `This isn’t ${n.name}.`);
  is(keccak256(await codeAt(c, DEPLOYER)) === DEPLOYER_CODE, `The usual deployer isn’t on ${n.name}.`);
  for (const [at, code] of Object.entries(coinbase.code)) is((await codeAt(c, at)) === code, `What is at ${at} on ${n.name} isn’t Coinbase’s contract as we know it.`);
}

/** What goes in the registry once it is there. */
async function entry(n: NetworkDef, c: PublicClient, contract: Address, project: Address): Promise<string> {
  const usdc = { address: getAddress(assetOn(n.id, 'USDC').contract!), abi: [...erc20Abi, ...parseAbi(['function version() view returns (string)'])] } as const;
  const [name, version] = await Promise.all([c.readContract({ ...usdc, functionName: 'name' }), c.readContract({ ...usdc, functionName: 'version' })]);
  return `escrow: { contract: '${contract}', project: '${project}', feeBps: ${FEE_BPS}, asset: 'USDC', signs: { name: '${name}', version: '${version}' }, max: '20' },`;
}

const PAGE = (n: NetworkDef) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>The escrow on ${n.name}</title>
<style>
  body { margin: 0; background: #f4f5f7; color: #14161a; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 560px; margin: 8vh auto; padding: 28px; background: #fff; border-radius: 16px; }
  h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.2; } p { margin: 0 0 16px; } small { color: #5b616b; }
  label { display: block; font-weight: 600; margin: 20px 0 6px; } input { width: 100%; box-sizing: border-box; padding: 11px 12px; border: 1px solid #c9cdd4; border-radius: 10px; font: 14px ui-monospace, monospace; }
  button { padding: 12px 18px; margin: 0 8px 8px 0; border: 0; border-radius: 10px; background: #14161a; color: #fff; font: 600 16px system-ui, sans-serif; cursor: pointer; } button:disabled { background: #c9cdd4; cursor: default; }
  code { overflow-wrap: anywhere; font-size: 14px; } [hidden] { display: none; } #say { margin: 16px 0 0; font-weight: 600; }
</style>
<main>
  <h1>Put the escrow on ${n.name}</h1>
  <p>You sign one transaction in your wallet. It puts the contract there, and moves no money: you pay only what the network charges, a few cents.</p>
  <div id="wallets"></div>
  <form id="go" hidden>
    <p id="who"></p>
    <label for="fees">Where the ${FEE_BPS / 100}% goes</label>
    <input id="fees" required autocomplete="off" spellcheck="false">
    <small>Pick one you will always have. Nobody can change it later, not even you.</small>
    <p style="margin-top:20px">The contract will be at<br><code id="at">…</code></p>
    <button id="deploy" disabled>Put it on ${n.name}</button>
  </form>
  <p id="say" role="status">Looking for a wallet in this browser…</p>
</main>
<script type="module">
const $ = (id) => document.getElementById(id), found = new Map(), chain = '${toHex(n.chainId!)}';
let wallet, account, plan;
const say = (text) => { $('say').textContent = text; };
const ask = async (path) => { const r = await fetch(path), b = await r.json(); if (!r.ok) throw new Error(b.error); return b; };
const why = (e) => (e.code === 4001 ? 'You cancelled in your wallet. Nothing was sent.' : e.message);
const list = () => {
  $('wallets').replaceChildren(...[...found.values()].map(({ name, provider }) => Object.assign(document.createElement('button'), { textContent: 'Connect ' + name, onclick: () => connect(provider) })));
  if (found.size) say('');
};
const look = async () => {
  $('deploy').disabled = true; $('at').textContent = '…'; plan = null;
  const fees = $('fees').value.trim();
  try {
    const p = await ask('/plan?fees=' + encodeURIComponent(fees) + '&from=' + account);
    if (fees !== $('fees').value.trim()) return;
    plan = p; $('at').textContent = p.address; $('who').textContent = 'Your wallet: ' + account + ', with ' + p.has + ' ETH there. This takes about ' + p.costs + '.';
    $('deploy').disabled = p.there || !p.enough;
    say(p.there ? 'It is already there, and it is the one in this repository.' : p.enough ? '' : 'This wallet needs a little more ETH on ${n.name} for the network’s charge.');
  } catch (e) { say(e.message); }
};
async function connect(provider) {
  try {
    [account] = await provider.request({ method: 'eth_requestAccounts' }); wallet = provider;
    $('wallets').hidden = true; $('go').hidden = false; $('fees').value ||= account; await look();
  } catch (e) { say(why(e)); }
}
$('fees').oninput = look;
$('go').onsubmit = async (e) => {
  e.preventDefault(); if (!plan) return;
  const { to, data, address } = plan, fees = $('fees').value.trim();
  $('deploy').disabled = $('fees').disabled = true;
  try {
    say('Your wallet asks you now.');
    try { await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain }] }); }
    catch (x) { if (x.code !== 4902) throw x; await wallet.request({ method: 'wallet_addEthereumChain', params: [${JSON.stringify({ chainId: toHex(n.chainId!), chainName: n.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [n.rpc[0]] })}] }); }
    await wallet.request({ method: 'eth_sendTransaction', params: [{ from: account, to, data, value: '0x0' }] });
    say('Sent. Waiting for ${n.name}…');
    await ask('/wait?fees=' + encodeURIComponent(fees));
    say('Done. It is at ' + address + ', and its code is the one in this repository. You can close this page.');
  } catch (x) { say(why(x)); $('fees').disabled = false; $('deploy').disabled = false; }
};
addEventListener('eip6963:announceProvider', ({ detail }) => { found.set(detail.info.uuid, { name: detail.info.name, provider: detail.provider }); list(); });
dispatchEvent(new Event('eip6963:requestProvider'));
setTimeout(() => { if (!found.size && window.ethereum) { found.set('', { name: 'your wallet', provider: window.ethereum }); list(); } if (!found.size) say('There is no wallet in this browser. Open this address in the one that has yours.'); }, 600);
</script></html>`;

/** Serves the page to this computer only. `rpc` is the network's, or a copy of it. */
export async function serve(n: NetworkDef, port: number, rpc = n.rpc[1]!): Promise<{ url: string; close(): void }> {
  const c = createPublicClient({ transport: http(rpc, { timeout: 20_000 }), cacheTime: 0 }) as PublicClient;
  await ready(n, c);
  const there = async (project: Address) => {
    const d = deployment(project, FEE_BPS), code = await codeAt(c, d.address);
    if (code !== '0x' && code !== (await expected(c, d.code))) throw new Error(`What is at ${d.address} isn’t this repository’s contract.`);
    return { ...d, there: code !== '0x' };
  };
  const answers: Record<string, (q: URLSearchParams, fees: Address) => Promise<object>> = {
    '/plan': async (q, fees) => {
      const d = await there(fees), from = getAddress(q.get('from') ?? '');
      const [has, price, gas] = await Promise.all([c.getBalance({ address: from }), c.getGasPrice(), d.there ? 0n : c.estimateGas({ account: from, to: d.to, data: d.data })]), costs = (gas * price * 3n) / 2n;
      return { address: d.address, to: d.to, data: d.data, there: d.there, has: Number(formatEther(has)).toFixed(6), costs: `${Number(formatEther(costs)).toFixed(6)} ETH`, enough: has >= costs };
    },
    '/wait': async (_, fees) => {
      for (let i = 0; i < 90; i++) {
        const d = await there(fees).catch(() => null); // a server that doesn't answer once says nothing of what was sent
        if (d?.there) return console.log(`\nIt is on ${n.name}, at ${d.address}, and its code is this repository’s. In networks/src/index.ts:\n\n    ${await entry(n, c, d.address, fees)}\n`), {};
        await new Promise((f) => setTimeout(f, 2_000));
      }
      throw new Error(`It isn’t on ${n.name} yet. Look at the transaction in your wallet, and load this page again.`);
    },
  };
  const server = createServer(async (req, res) => {
    const { pathname, searchParams: q } = new URL(req.url!, 'http://localhost'), answer = answers[pathname], fees = q.get('fees') ?? '';
    if (!answer) return void res.writeHead(pathname === '/' ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer' }).end(pathname === '/' ? PAGE(n) : '');
    const [status, body] = isAddress(fees) && BigInt(fees) ? await answer(q, getAddress(fees)).then((b) => [200, b], (e: Error) => [500, { error: (e as { shortMessage?: string }).shortMessage ?? e.message }]) : [400, { error: 'That isn’t an address: 0x and 40 more characters.' }];
    res.writeHead(status as number, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((f, no) => server.once('error', no).listen(port, '127.0.0.1', f));
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, close: () => void server.close() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const n = network(process.argv[2] ?? 'base'), { url } = await serve(n, Number(process.env.PORT ?? 9544), process.env.RPC);
  console.log(`Open ${url} in the browser that has your wallet. Ctrl+C when you are done.`);
}
