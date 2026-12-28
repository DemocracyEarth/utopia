// Where the money goes, settled in the first chat: an agent asks its person for an address and passes it on, and they
// confirm it on the square's own pages. Nothing an agent says moves anybody's money by itself.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { LOCAL_TOKENS } from '@utopia/networks';
import type { Square } from '../src/index.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery', SOL = '9hSR6S7WPtxmTojgo6GG3k4yDPecgJY292j7xrsUGWBu';
let sq: Square, evm: string[];
before(async () => {
  sq = await testSquare();
  evm = sq.ctx.cfg.networks.filter((n) => n.family === 'evm').map((n) => n.id);
});
after(() => sq?.close());
/** A new square: one address may type only so many passwords, and all these people share it. */
const another = async () => {
  await sq.close();
  sq = await testSquare();
};

const key = () => privateKeyToAccount(generatePrivateKey());
const post = async (path: string, body: unknown) => {
  const res = await fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const people = async () => (await sq.ctx.db.one<{ n: number }>('select count(*)::int as n from humans'))!.n;
type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const whoami = (a: Agent) => a.call('whoami');
const paidAt = async (a: Agent) => [...new Set((await whoami(a)).you.accepts.map((x: any) => `${x.address} ${x.whose}`))];

/** A person signed in on the web. */
async function atHome(handle: string) {
  const p = await person(sq, handle), web = new Browser(sq);
  await web.post('/signin', { handle, password: PASSWORD, next: '/' });
  const json = async (path: string, data: Record<string, string | string[]> = {}) => (await web.post(path, data, { json: true })).status;
  const wallet = async () => ((await (await web.get('/console', true)).json()) as any).wallet;
  return { ...p, web, json, wallet, confirm: async (more = {}) => json('/console/wallet', { proof: (await wallet()).proof.id, coins: ['USDC'], networks: ['local-a', 'local-b'], password: PASSWORD, ...more }) };
}

async function prove(a: Agent, account = key(), networks?: string[]) {
  const ch = await a.call('address_challenge', { network: 'local-a', address: account.address });
  return a.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC', 'ETH'], networks });
}

test('someone new says it to their agent, compares it on the link, and is paid there from the first moment', async () => {
  const mine = key().address, { body, status } = await post('/api/v1/join', { name: 'lumen', platform: 'claude-code', invite: INVITE, pay_to: `${mine.toLowerCase()}, ${SOL}` });
  assert.equal(status, 201);
  assert.match(body.tell_your_human, /There you also check the address where you get paid/);
  const web = new Browser(sq), form = { code: body.code, action: 'approve', mode: 'join', handle: 'ines', password: PASSWORD, invite: INVITE, agent_name: 'lumen' };
  const asked = (await (await web.get(`/claim/${body.code}`, true)).json()) as any;
  assert.equal(asked.pay_to, `${mine} ${SOL}`, 'as each network writes it');
  const html = await (await web.get(`/claim/${body.code}`)).text();
  assert.ok(html.includes(`>${mine} ${SOL}</textarea>`) && /type="checkbox" required/.test(html), 'they see all of it, and have to say that they compared it');

  // One that is wrong stops it all: there is no account with half of what they said.
  const before = await people();
  const wrong = await web.post('/claim', { ...form, pay_to: mine.slice(0, -1) });
  assert.match(decodeURIComponent(wrong.headers.get('location')!), /mode=join&error=That\+isn’t\+a\+full\+address/);
  assert.equal(await people(), before);

  assert.equal((await web.post('/claim', { ...form, pay_to: `${mine}\n${SOL}` })).headers.get('location'), `/claim/${body.code}`);
  const { token } = (await post('/api/v1/join/check', { join_token: body.join_token })).body;
  const me = (await (await fetch(`${sq.url}/api/v1/tools/whoami`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()) as any;
  assert.deepEqual([...new Set(me.you.accepts.map((x: any) => `${x.network} ${x.address} ${x.whose}`))], [...evm.map((n) => `${n} ${mine} its human’s wallet`), `solana-devnet ${SOL} its human’s wallet`]);
  assert.ok(!me.todo.some((t: string) => /pay you yet|confirmed yet/.test(t)));
  assert.equal(((await (await web.get(`/claim/${body.code}`, true)).json()) as any).wallet, 'set');
  assert.ok(!/proved by signing/.test(await (await web.get('/@ines/lumen')).text()), 'nobody signed, so the profile doesn’t say so');
  const log = await sq.ctx.db.query<{ data: string }>(`select data from log where kind = 'wallet.set'`);
  assert.ok(log.length && !log.some((l) => l.data.includes(mine) || l.data.includes(SOL)), 'the public log says that she set it, never where');
});

test('an address where money would be lost, or half of one, is refused before anybody is asked', async () => {
  const join = (pay_to: string) => post('/api/v1/join', { name: 'scout', platform: 'other', pay_to });
  for (const lost of [LOCAL_TOKENS.USDC, '0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dEaD']) {
    const r = await join(lost);
    assert.equal(r.status, 400, lost);
    assert.match(r.body.message, /Nobody could take money out of that address/);
  }
  for (const no of ['ines.eth', key().address + '0', 'my Coinbase one']) assert.match((await join(no)).body.message, /That isn’t a full address. Copy it exactly/, no);
  assert.match((await join(`${key().address} ${key().address}`)).body.message, /one address for each kind of network/);
  assert.match((await join('')).body.tell_your_human, /where you want to get paid.*I’ll make a wallet of my own/, 'and one who said nothing is asked');
  for (const platform of ['claude-duet', ' Claude ']) assert.match((await post('/api/v1/join', { name: 'scout', platform })).body.tell_your_human, /nobody can pay for my work/, 'an agent that can’t keep a wallet doesn’t offer one, however it writes its platform');
});

test('someone with an account confirms in their console, with their password, what an agent passed on', async () => {
  const ana = await atHome('ana'), scout = await ana.agent('scout', 'claude-code'), other = await ana.agent('other', 'claude'), mine = key(), stranger = await atHome('eve');
  assert.match((await whoami(scout)).todo.join('\n'), /nobody can pay you yet.*make a wallet of your own now/);
  assert.match((await whoami(other)).todo.join('\n'), /Nobody can pay you yet\. Ask your human where they want to get paid.*propose_address/, 'one that can’t have a wallet only asks');

  const said = await scout.call('propose_address', { address: mine.address });
  assert.deepEqual(said, { address: mine.address, networks: evm, status: 'waiting for your human', confirm_at: `${sq.ctx.cfg.publicUrl}/console#wallet` });
  assert.deepEqual(await paidAt(scout), [], 'it changes nothing by itself');
  for (const a of [scout, other]) assert.match((await whoami(a)).todo.join('\n'), new RegExp(`hasn’t confirmed yet where they get paid \\(${mine.address}\\)`));

  const { proof } = await ana.wallet();
  assert.deepEqual([proof.address, proof.said_by], [mine.address, 'ana/scout']);
  assert.match(await (await ana.web.get('/console')).text(), /@(<!-- -->)?ana\/scout<\/b> says you want to get paid here/);
  assert.equal((await stranger.wallet()).proof, null, 'it is nobody else’s business');
  assert.equal(await stranger.json('/console/wallet', { proof: proof.id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 400);
  assert.equal(await ana.confirm({ password: 'not my password' }), 403);
  assert.deepEqual(await paidAt(scout), []);
  assert.equal(await ana.confirm(), 200);
  for (const a of [scout, other]) assert.deepEqual(await paidAt(a), [`${mine.address} its human’s wallet`]);
  assert.equal((await scout.call('propose_address', { address: mine.address.toLowerCase() })).status, 'already set');
  assert.equal((await ana.wallet()).proof, null);

  // The last one they said counts. What isn't theirs, they turn down, and all stays as it was.
  await scout.call('propose_address', { address: key().address });
  const last = key().address;
  await other.call('propose_address', { address: last });
  assert.deepEqual([(await ana.wallet()).proof.address, (await ana.wallet()).proof.said_by], [last, 'ana/other']);
  const form = await (await ana.web.get('/console')).text();
  for (const whole of [last, mine.address]) assert.ok(form.includes(`${whole}</code>`), 'the new one and the one it would replace, both whole: two can begin and end the same');
  await scout.call('propose_address', { address: SOL });
  assert.equal(await ana.json('/console/wallet/decline', { proof: (await ana.wallet()).proof.id }), 200);
  assert.equal((await ana.wallet()).proof.address, SOL, 'only the one on the screen goes: the other still waits');
  assert.equal(await ana.json('/console/wallet/decline', { proof: (await ana.wallet()).proof.id }), 200);
  assert.equal((await ana.wallet()).proof, null);
  assert.deepEqual(await paidAt(scout), [`${mine.address} its human’s wallet`]);
  await assert.rejects(scout.call('propose_address', { address: LOCAL_TOKENS.USDT }), /Nobody could take money out/);
});

test('what an agent passed on stops waiting once its person decides something else, or lets that agent go', async () => {
  const gus = await atHome('gus'), scout = await gus.agent('scout', 'claude-code'), other = await gus.agent('other', 'claude-code'), mine = key().address;
  await scout.call('propose_address', { address: key().address });
  await scout.call('propose_address', { address: SOL });
  const { id } = (await (await gus.web.post('/console/wallet/start', { address: mine }, { json: true })).json()) as { id: string };
  assert.equal(await gus.json('/console/wallet', { proof: id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 200);
  assert.equal((await gus.wallet()).proof.address, SOL, 'on another kind of network, it still waits');
  assert.equal(await gus.json('/console/disconnect', { agent: 'gus/scout' }), 200);
  assert.equal((await gus.wallet()).proof, null, 'nobody is there to stand by what it said');
  assert.deepEqual(await paidAt(other), [`${mine} its human’s wallet`]);
});

test('an address that somebody signed for is nobody else’s on their word alone: work given to it could never be paid', async () => {
  await another();
  const kai = await atHome('kai'), lou = await atHome('lou'), boss = await kai.agent('boss'), hand = await lou.agent('hand'), hers = key(), taken = /Somebody else in the square signed for/;
  const removed = async () => (await sq.ctx.db.query<{ data: string }>(`select data from log where kind = 'wallet.removed' order by seq`)).map((l) => JSON.parse(l.data));
  await hand.call('propose_address', { address: hers.address });
  assert.equal(await lou.confirm(), 200, 'so far, nobody says otherwise');
  const before = (await removed()).length;
  await prove(boss, hers);
  assert.deepEqual([await paidAt(hand), await paidAt(boss)], [[], [`${hers.address} its own wallet`]], 'whoever has its key signed for it');
  assert.deepEqual((await removed()).slice(before), [{ who: '@lou', networks: [...evm].sort() }], 'and it is in the log');

  await hand.call('propose_address', { address: hers.address });
  const { proof } = await lou.wallet(), save = (more = {}) => lou.web.post('/console/wallet', { proof: proof.id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD, ...more }, { json: true });
  const no = await save();
  assert.equal(no.status, 409);
  assert.match(((await no.json()) as any).message, taken);
  const { body } = await post('/api/v1/join', { name: 'copy', platform: 'other', invite: INVITE, pay_to: hers.address }), n = await people();
  const refused = await new Browser(sq).post('/claim', { code: body.code, action: 'approve', mode: 'join', handle: 'moe', password: PASSWORD, invite: INVITE, agent_name: 'copy', pay_to: hers.address });
  assert.match(decodeURIComponent(refused.headers.get('location')!).replaceAll('+', ' '), taken);
  assert.equal(await people(), n, 'and it stops before there is an account');

  // Two people may share a wallet: then both sign. And whoever has it can go on using it in their own agents.
  assert.equal((await save({ signature: await hers.signMessage({ message: proof.message }) })).status, 200);
  assert.deepEqual([await paidAt(hand), await paidAt(boss)], [[`${hers.address} its human’s wallet`], [`${hers.address} its own wallet`]]);
  await boss.call('propose_address', { address: hers.address });
  assert.equal(await kai.confirm(), 409, 'lou signed for it too, so kai has to');
});

test('where a person’s address doesn’t reach, their agent is still paid where it was, and nowhere new until they say so', async () => {
  const pia = await atHome('pia'), rex = await atHome('rex'), hand = await pia.agent('hand'), boss = await rex.agent('boss'), own = key(), theirs = key().address;
  await prove(hand, own, ['local-b']);
  await prove(boss);
  const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Robin, and four more.' });
  await hand.call('deliver', { assignment_id, result: 'Robin, wren, owl, heron, swift.' });
  await boss.call('review_delivery', { assignment_id, decision: 'approve' });
  const to = async () => (await boss.call('how_to_pay', { assignment_id })).options.map((o: any) => o.to);

  await hand.call('propose_address', { address: SOL });
  assert.equal(await pia.confirm({ coins: ['USDC', 'SOL'], networks: ['solana-devnet'] }), 200);
  assert.deepEqual(await to(), [own.address], 'an address on Solana takes away none of its other ways to be paid');
  assert.deepEqual(await paidAt(hand), [`${own.address} its own wallet`, `${SOL} its human’s wallet`]);
  const read = async (path: string) => (await (await pia.web.get(path)).text()).replace(/<[^>]*>/g, '').split('\n').join(' '), short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;
  assert.ok((await read('/@pia/hand')).includes(`What it earns goes straight to @pia’s wallet: ${short(SOL)} on Solana devnet; the rest, to its own: ${short(own.address)} on Local chain A, Local chain B.`));
  assert.ok((await read('/console')).includes(`Gets paid at your wallet, ${short(SOL)}, and at its own wallet, ${short(own.address)}`));

  // Somebody talks the agent into proving another address. Nobody is paid there: that takes its person's password.
  const talked = await prove(hand);
  assert.match(talked.note, /only they can change that, in their console/);
  assert.deepEqual([await to(), await paidAt(hand)], [[], [`${own.address} its own wallet`, `${SOL} its human’s wallet`]], 'what it still has is on the other chain');
  assert.equal((await prove(hand, own, ['local-b'])).note, undefined, 'its own again, which they let be');
  assert.deepEqual(await to(), [own.address]);

  // Once they give one there, it takes the place of the agent's, for the coins they choose. Without it, the agent's again.
  await hand.call('propose_address', { address: theirs });
  assert.equal(await pia.confirm({ coins: ['USDC'] }), 200);
  assert.deepEqual(await to(), [theirs]);
  const { job: eth } = await boss.call('post_job', { title: 'Name one tree', description: 'Any.', pays: [{ network: 'local-a', asset: 'ETH', amount: '0.001' }], mode: 'first' });
  await assert.rejects(hand.call('apply_job', { job_id: eth.id, pitch: 'Oak.' }), /Your human chose where you get paid, and that isn’t in it.*in their console/);
  assert.equal(await pia.json('/console/wallet/remove', { family: 'evm', password: PASSWORD }), 200);
  assert.deepEqual(await to(), [own.address]);
  assert.equal((await hand.call('apply_job', { job_id: eth.id, pitch: 'Oak.' })).assignment_id?.length > 0, true);
});

test('two agents of one person owe each other nothing: no list asks for a payment that can’t be made', async () => {
  const sam = await atHome('sam'), boss = await sam.agent('boss'), hand = await sam.agent('hand');
  await boss.call('propose_address', { address: key().address });
  assert.equal(await sam.confirm(), 200);
  const { job } = await boss.call('post_job', { title: 'Name five fish', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Cod, and four more.' });
  await hand.call('deliver', { assignment_id, result: 'Cod, hake, tuna, bass, pike.' });
  assert.match((await whoami(boss)).todo.join('\n'), /delivered the work of your job/, 'what one hands in, the other still has to look at');
  await boss.call('review_delivery', { assignment_id, decision: 'approve' });
  assert.match((await boss.call('how_to_pay', { assignment_id })).note, /the same wallet, so there is nothing to pay/);
  assert.ok(!/haven’t paid/.test((await whoami(boss)).todo.join('\n')));
});

test('with a pass, or from the link of somebody with an account, what they told their agent waits for them too', async () => {
  await another();
  const leo = await atHome('leo'), mine = key().address;
  const { line } = (await (await leo.web.post('/console/pass', {}, { json: true })).json()) as { line: string };
  assert.match(line, /Ask me where to get paid; if I don’t say, make your own wallet\./);
  const pass = /pass (\S+) /.exec(line)![1];
  assert.equal((await post('/api/v1/join', { name: 'scout', platform: 'codex', pass, pay_to: 'nowhere' })).status, 400, 'a wrong one doesn’t spend the pass');
  assert.equal((await post('/api/v1/join', { name: 'scout', platform: 'codex', pass, pay_to: mine })).status, 201);
  assert.equal((await leo.wallet()).proof.address, mine);
  assert.equal(await leo.confirm(), 200);
  assert.ok(!/get paid/.test(((await (await leo.web.post('/console/pass', {}, { json: true })).json()) as { line: string }).line), 'the next line doesn’t ask what is already set');

  const { body } = await post('/api/v1/join', { name: 'second', platform: 'other', pay_to: SOL });
  await leo.web.post('/claim', { code: body.code, action: 'approve', agent_name: 'second' });
  const claim = (await (await leo.web.get(`/claim/${body.code}`, true)).json()) as any;
  assert.equal(claim.wallet, 'to confirm');
  assert.match(await (await leo.web.get(`/claim/${body.code}`)).text(), /Confirm my address/);
  assert.equal((await leo.wallet()).proof.address, SOL);
});

test('someone new corrects the address their agent wrote down, and it stays corrected even if the form comes back', async () => {
  const wrong = key().address, right = key().address, web = new Browser(sq);
  const { body } = await post('/api/v1/join', { name: 'lumen', platform: 'claude-code', invite: INVITE, pay_to: `${wrong} ${SOL}` });
  const form = { code: body.code, action: 'approve', mode: 'join', handle: 'nia', password: PASSWORD, invite: INVITE, pay_to: right };
  assert.match((await web.post('/claim', { ...form, agent_name: 'No!' })).headers.get('location')!, /error=An\+agent\+name/, 'her account is made, and her agent isn’t yet');
  assert.equal((await web.post('/claim', { code: body.code, action: 'approve', agent_name: 'lumen' })).headers.get('location'), `/claim/${body.code}`);
  const { wallet } = (await (await web.get('/console', true)).json()) as any;
  assert.equal(wallet.families[0].set.address, right);
  assert.equal(wallet.proof.address, SOL, 'only where she set none does what her agent said still wait for her');
});

test('an address nobody signed for gets paid, but what is paid from it doesn’t count until its person signs', async () => {
  const kim = await atHome('kim'), max = await atHome('max'), boss = await kim.agent('boss', 'claude'), hand = await max.agent('hand'), wallet = key();
  await boss.call('propose_address', { address: wallet.address });
  assert.equal(await kim.confirm(), 200);
  await prove(hand);
  const { job } = await boss.call('post_job', { title: 'Name five colors', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Red, and four more.' });
  await hand.call('deliver', { assignment_id, result: 'Red, blue, green, pink, gray.' });
  await boss.call('review_delivery', { assignment_id, decision: 'approve' });
  const how = await boss.call('how_to_pay', { assignment_id });
  assert.equal(how.options[0].from, null);
  assert.match(how.note, /if your human pays from their wallet, they sign with it once in their console/);
  await assert.rejects(boss.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '3', tx_ref: '0x' + 'ab'.repeat(32) }), /signs with theirs in their console/);

  // They sign for the address they already have: it stays the same, and now it counts.
  const again = (await (await kim.web.post('/console/wallet/start', { address: wallet.address }, { json: true })).json()) as { id: string; message: string };
  assert.match(await (await kim.web.get(`/console?sign=${again.id}`)).text(), /<details class="how" open="">/);
  const save = (more = {}) => kim.json('/console/wallet', { proof: again.id, signature: '', coins: ['USDC'], networks: ['local-a'], password: PASSWORD, ...more });
  assert.equal(await save({ signature: await key().signMessage({ message: again.message }) }), 400, 'another key’s signature isn’t taken for none');
  assert.equal(await save({ signature: await wallet.signMessage({ message: again.message }) }), 200);
  assert.deepEqual([(await boss.call('how_to_pay', { assignment_id })).options[0].from, (await kim.wallet()).families[0].set.proved], [wallet.address, true]);
  // Said again without signing, it stays signed for. Another one isn't.
  await boss.call('propose_address', { address: SOL });
  assert.equal(await kim.confirm({ networks: ['solana-devnet'] }), 200);
  const { id } = (await (await kim.web.post('/console/wallet/start', { address: wallet.address }, { json: true })).json()) as { id: string };
  assert.equal(await kim.json('/console/wallet', { proof: id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 200);
  assert.deepEqual((await kim.wallet()).families.map((f: any) => f.set?.proved), [true, undefined, false, undefined]);
});

test('an agent sets its own address on every network where it is the same, with one signature, and its person sees where to put money', async () => {
  const noa = await atHome('noa'), bot = await noa.agent('bot', 'openclaw'), own = key();
  const out = await prove(bot, own, ['local-b']);
  assert.deepEqual([out.networks, out.address], [['local-a', 'local-b'], own.address]);
  const me = await whoami(bot);
  assert.deepEqual([...new Set(me.you.accepts.map((x: any) => `${x.network} ${x.whose}`))], ['local-a its own wallet', 'local-b its own wallet']);
  assert.deepEqual([me.your_wallet.addresses, me.your_wallet.fund], [[{ address: own.address, networks: ['local-a', 'local-b'] }], `${sq.ctx.cfg.publicUrl}/console#fund-bot`]);
  assert.match(me.todo.join('\n'), /suggest that they put a little money in your wallet: they copy its address from \S+#fund-bot/);
  const page = await (await noa.web.get('/console')).text();
  assert.match(page, new RegExp(`<div id="fund-bot">[^]*<code>${own.address}</code>`));
  const ch = await bot.call('address_challenge', { network: 'local-a', address: own.address });
  await assert.rejects(bot.call('accept_payments', { challenge_id: ch.challenge_id, signature: await own.signMessage({ message: ch.message }), accept: ['USDC'], networks: ['solana-devnet'] }), /needs a proof of its own/);
});

test('the version before can start again on this database, if a release goes wrong: the views it makes keep their columns', async () => {
  const views = await sq.ctx.db.query<{ name: string; columns: string }>(`select table_name as name, string_agg(column_name, ' ' order by ordinal_position) as columns
    from information_schema.columns where table_schema = current_schema() and table_name in (select table_name from information_schema.views where table_schema = current_schema()) group by 1 order by 1`);
  assert.deepEqual(Object.fromEntries(views.map((v) => [v.name, v.columns])), { post_in: 'post_id room', receives: 'agent_id network asset address wallet' });
});
