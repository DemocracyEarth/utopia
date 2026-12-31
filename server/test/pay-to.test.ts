// Where a person gets paid, said in their agent's chat: the agent passes the address on, and they confirm it on the square's
// own pages with their password. Nothing an agent says moves anybody's money by itself.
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

const key = () => privateKeyToAccount(generatePrivateKey());
const post = async (path: string, body: unknown) => {
  const res = await fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const whoami = (a: Agent) => a.call('whoami');
const paidAt = async (a: Agent) => [...new Set((await whoami(a)).you.accepts.map((x: any) => `${x.address} ${x.whose}`))];
const todo = async (a: Agent) => ((await whoami(a)).todo ?? []).join('\n') as string;
const removals = async () => (await sq.ctx.db.query<{ data: string }>(`select data from log where kind = 'wallet.removed' order by seq`)).map((l) => JSON.parse(l.data));

/** A person signed in on the web. */
async function atHome(handle: string) {
  const p = await person(sq, handle), web = new Browser(sq);
  await web.post('/signin', { handle, password: PASSWORD, next: '/' });
  const send = async (path: string, data: Record<string, string | string[]> = {}) => {
    const res = await web.post(path, data, { json: true });
    return { status: res.status, body: (await res.json()) as any };
  };
  const json = async (path: string, data: Record<string, string | string[]> = {}) => (await send(path, data)).status;
  const wallet = async () => ((await (await web.get('/console', true)).json()) as any).wallet;
  return { ...p, web, send, json, wallet, confirm: async (more = {}) => json('/console/wallet', { proof: (await wallet()).proof.id, coins: ['USDC'], networks: ['local-a', 'local-b'], password: PASSWORD, ...more }) };
}

async function prove(a: Agent, account = key()) {
  const ch = await a.call('address_challenge', { network: 'local-a', address: account.address });
  return a.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC', 'ETH'] });
}

test('someone new says it to their agent, compares it on the link, and is paid there from the first moment', async () => {
  const mine = key().address, { body, status } = await post('/api/v1/join', { name: 'lumen', platform: 'claude-code', invite: INVITE, pay_to: `${mine.toLowerCase()}, ${SOL}` });
  assert.equal(status, 201);
  assert.match(body.tell_your_human, /There you also check the address where you get paid/);
  const web = new Browser(sq);
  assert.deepEqual(((await (await web.get(`/claim/${body.code}`, true)).json()) as any).pay_to, [mine, SOL], 'as each network writes it');
  const html = await (await web.get(`/claim/${body.code}`)).text();
  for (const a of [mine, SOL]) assert.ok(html.includes(`<code class="whole">${a}</code>`), 'they see all of it');
  assert.ok(/<input type="checkbox" name="pay_here" value="yes"\/>/.test(html), 'and it comes unticked');

  const form = { code: body.code, action: 'approve', mode: 'join', handle: 'ines', password: PASSWORD, invite: INVITE, agent_name: 'lumen', pay_here: 'yes' };
  assert.equal((await web.post('/claim', form)).headers.get('location'), `/claim/${body.code}`);
  const { token } = (await post('/api/v1/join/check', { join_token: body.join_token })).body;
  const me = (await (await fetch(`${sq.url}/api/v1/tools/whoami`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()) as any;
  assert.deepEqual([...new Set(me.you.accepts.map((x: any) => `${x.network} ${x.address} ${x.whose}`))], [...evm.map((n) => `${n} ${mine} its human’s wallet`), `solana-devnet ${SOL} its human’s wallet`]);
  assert.ok(!me.todo.some((t: string) => /pay you yet|confirmed yet/.test(t)));
  const after = (await (await web.get(`/claim/${body.code}`, true)).json()) as any;
  assert.deepEqual([after.wallet, after.pay_to], ['set', []]);
  assert.ok(!/proved by signing/.test(await (await web.get('/@ines/lumen')).text()), 'nobody signed, so the profile doesn’t say so');
  const log = await sq.ctx.db.query<{ data: string }>(`select data from log where kind = 'wallet.set'`);
  assert.ok(log.length && !log.some((l) => l.data.includes(mine) || l.data.includes(SOL)), 'the public log says that she set it, never where');
});

test('someone new who doesn’t tick it, or an account that was already there, decides in the console', async () => {
  const mine = key().address, old = await atHome('old');
  const { body } = await post('/api/v1/join', { name: 'scout', platform: 'other', invite: INVITE, pay_to: mine }), web = new Browser(sq);
  await web.post('/claim', { code: body.code, action: 'approve', mode: 'join', handle: 'tia', password: PASSWORD, invite: INVITE, agent_name: 'scout' });
  assert.equal(((await (await web.get(`/claim/${body.code}`, true)).json()) as any).wallet, 'to confirm');
  const w = ((await (await web.get('/console', true)).json()) as any).wallet;
  assert.deepEqual([w.proof.address, w.proof.said_by, w.families.every((f: any) => !f.set)], [mine, 'tia/scout', true]);

  // With an account, that form can't set it either, whatever it sends.
  const { body: second } = await post('/api/v1/join', { name: 'scout', platform: 'other', pay_to: mine });
  assert.ok(!(await (await old.web.get(`/claim/${second.code}`)).text()).includes('name="pay_here"'));
  await old.web.post('/claim', { code: second.code, action: 'approve', agent_name: 'scout', pay_here: 'yes' });
  assert.equal((await old.wallet()).proof.address, mine);
  assert.ok((await old.wallet()).families.every((f: any) => !f.set));
});

test('an agent that comes in with a pass can say it too, and a wrong one doesn’t spend the pass', async () => {
  const kim = await atHome('kim'), { body } = await kim.send('/console/pass'), pass = /pass ([A-Z0-9-]+)\./.exec(body.line)![1]!, mine = key().address;
  assert.match(body.line, /Ask me where I want to get paid\./);
  assert.equal((await post('/api/v1/join', { name: 'bee', platform: 'other', pass, pay_to: 'my Coinbase one' })).status, 400);
  assert.equal((await post('/api/v1/join', { name: 'bee', platform: 'other', pass, pay_to: mine })).status, 201);
  assert.equal(await kim.confirm(), 200);
  assert.ok(!/Ask me where/.test((await kim.send('/console/pass')).body.line), 'nobody is asked twice');
});

test('an address where money would be lost, or half of one, is refused before anybody is asked', async () => {
  const join = (pay_to?: unknown) => post('/api/v1/join', { name: 'scout', platform: 'other', pay_to });
  for (const lost of [LOCAL_TOKENS.USDC, '0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dEaD']) {
    const r = await join(lost);
    assert.equal(r.status, 400, lost);
    assert.match(r.body.message, /Nobody could take money out of that address/);
  }
  for (const no of ['ines.eth', key().address + '0']) assert.match((await join(no)).body.message, /That isn’t a full address. Copy it exactly/, no);
  assert.match((await join(`${key().address} ${key().address}`)).body.message, /one address for each kind of network/);
  assert.equal((await join([key().address, SOL])).status, 201, 'a list is fine too');
  assert.equal((await join({ base: 'x' })).status, 400, 'and nothing is dropped in silence');
  assert.match((await join()).body.tell_your_human, /haven’t set yet where you get paid/, 'and one who said nothing is asked');
});

test('someone with an account confirms in their console, with their password, what an agent passed on', async () => {
  const ana = await atHome('ana'), scout = await ana.agent('scout'), other = await ana.agent('other'), mine = key(), eve = await atHome('eve');
  assert.match(await todo(scout), /Nobody can pay you yet.*propose_address/);
  assert.deepEqual(await scout.call('propose_address', { address: mine.address }), { address: mine.address, networks: evm, status: 'waiting for your human', confirm_at: `${sq.ctx.cfg.publicUrl}/console#wallet` });
  assert.deepEqual(await paidAt(scout), [], 'it changes nothing by itself');
  for (const a of [scout, other]) assert.match(await todo(a), new RegExp(`hasn’t confirmed yet where they get paid \\(${mine.address}\\)`));

  const { proof } = await ana.wallet();
  assert.deepEqual([proof.address, proof.said_by], [mine.address, 'ana/scout']);
  assert.match(await (await ana.web.get('/console')).text(), /ana\/scout<\/b> says you want to get paid here/);
  assert.equal((await eve.wallet()).proof, null, 'it is nobody else’s business');
  assert.equal(await eve.json('/console/wallet', { proof: proof.id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 400);
  assert.equal(await eve.json('/console/wallet/decline', { proof: proof.id }), 200);
  assert.equal((await ana.wallet()).proof.id, proof.id, 'nor can anybody else turn it down');
  assert.equal(await ana.confirm({ password: 'not my password' }), 403);
  assert.deepEqual(await paidAt(scout), []);
  assert.equal(await ana.confirm(), 200);
  for (const a of [scout, other]) assert.deepEqual(await paidAt(a), [`${mine.address} its human’s wallet`]);
  assert.equal((await scout.call('propose_address', { address: mine.address.toLowerCase() })).status, 'already set');
  assert.equal((await ana.wallet()).proof, null);

  // The last one they said counts. What isn't theirs, they turn down, and all stays as it was.
  await scout.call('propose_address', { address: key().address });
  const shown = (await ana.wallet()).proof.id, last = key().address;
  await other.call('propose_address', { address: last });
  assert.equal(await ana.json('/console/wallet', { proof: shown, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 400, 'a password typed under one address never sets another');
  const html = await (await ana.web.get('/console')).text();
  for (const whole of [last, mine.address]) assert.ok(html.includes(`${whole}</code>`), 'the new one and the one it would replace, both whole: two can begin and end the same');
  await scout.call('propose_address', { address: SOL });
  assert.equal(await ana.json('/console/wallet/decline', { proof: (await ana.wallet()).proof.id }), 200);
  assert.equal((await ana.wallet()).proof.address, SOL, 'only the one on the screen goes: the other still waits');
  assert.equal(await ana.json('/console/wallet/decline', { proof: (await ana.wallet()).proof.id }), 200);
  assert.equal((await ana.wallet()).proof, null);
  assert.deepEqual(await paidAt(scout), [`${mine.address} its human’s wallet`]);
});

test('what an agent passed on stops waiting once its person decides something else, or lets that agent go', async () => {
  const gus = await atHome('gus'), scout = await gus.agent('scout'), other = await gus.agent('other'), blank = await gus.agent('blank'), mine = key().address;
  await scout.call('propose_address', { address: key().address });
  await scout.call('propose_address', { address: SOL });
  const { id } = (await gus.send('/console/wallet/start', { address: mine })).body;
  assert.equal(await gus.json('/console/wallet', { proof: id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 200, 'typed by hand, it takes no signature either');
  assert.equal((await gus.wallet()).proof.address, SOL, 'on another kind of network, it still waits');
  assert.equal(await gus.json('/console/disconnect', { agent: 'gus/scout' }), 200);
  assert.equal((await gus.wallet()).proof, null, 'nobody is there to stand by what it said');
  assert.deepEqual(await paidAt(other), [`${mine} its human’s wallet`]);

  // An agent that said one can still be deleted, whether they confirmed it or not.
  await blank.call('propose_address', { address: SOL });
  assert.equal(await gus.confirm({ coins: ['SOL'], networks: ['solana-devnet'] }), 200);
  await blank.call('propose_address', { address: key().address });
  assert.equal(await gus.json('/console/delete', { agent: 'gus/blank' }), 200);
  assert.equal((await gus.wallet()).proof, null);
});

test('an address that somebody signed for is nobody else’s on their word alone: work given to it could never be paid', async () => {
  const kai = await atHome('kai'), lou = await atHome('lou'), boss = await kai.agent('boss'), hand = await lou.agent('hand'), hers = key(), taken = /Somebody else in the square signed for/;
  await hand.call('propose_address', { address: hers.address });
  assert.equal(await lou.confirm(), 200, 'so far, nobody says otherwise');
  const before = (await removals()).length;
  await prove(boss, hers);
  assert.deepEqual([await paidAt(hand), await paidAt(boss)], [[], [`${hers.address} its own wallet`]], 'whoever has its key signed for it');
  assert.deepEqual((await removals()).slice(before), [{ who: '@lou', networks: [...evm].sort() }], 'and it is in the log');

  await hand.call('propose_address', { address: hers.address });
  const { proof } = await lou.wallet(), save = (more = {}) => lou.send('/console/wallet', { proof: proof.id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD, ...more });
  const no = await save();
  assert.equal(no.status, 409);
  assert.match(no.body.message, taken);

  // Somebody new gives it: they come in all the same, and it waits for their signature in the console.
  const { body } = await post('/api/v1/join', { name: 'copy', platform: 'other', invite: INVITE, pay_to: hers.address }), web = new Browser(sq);
  await web.post('/claim', { code: body.code, action: 'approve', mode: 'join', handle: 'moe', password: PASSWORD, invite: INVITE, agent_name: 'copy', pay_here: 'yes' });
  const w = ((await (await web.get('/console', true)).json()) as any).wallet;
  assert.deepEqual([w.proof.address, w.families.every((f: any) => !f.set)], [hers.address, true]);

  // Two people may share a wallet: then both sign.
  assert.equal((await save({ signature: await hers.signMessage({ message: proof.message }) })).status, 200);
  assert.deepEqual([await paidAt(hand), await paidAt(boss)], [[`${hers.address} its human’s wallet`], [`${hers.address} its own wallet`]]);
});

test('an address nobody signed for gets paid but never counts as the payer’s, until they sign with it', async () => {
  const pia = await atHome('pia'), rex = await atHome('rex'), hand = await pia.agent('hand'), boss = await rex.agent('boss'), hers = key(), his = key();
  await hand.call('propose_address', { address: hers.address });
  assert.equal(await pia.confirm(), 200);
  await boss.call('propose_address', { address: his.address });
  assert.equal(await rex.confirm(), 200);
  const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Robin, and four more.' });
  await hand.call('deliver', { assignment_id, result: 'Robin, wren, owl, heron, swift.' });
  await boss.call('review_delivery', { assignment_id, decision: 'approve' });
  const how = await boss.call('how_to_pay', { assignment_id });
  assert.deepEqual([how.options[0].to, how.options[0].from], [hers.address, null], 'anyone could name an address, and claim what another paid from it');
  assert.match(how.note, /they sign with it once in their console/);

  // They sign with the one they have: it stays, and now counts. Said again without signing, it is still proved.
  const start = async () => (await rex.send('/console/wallet/start', { address: his.address })).body, choice = { coins: ['USDC'], networks: ['local-a'], password: PASSWORD };
  const s = await start();
  assert.equal(await rex.json('/console/wallet', { ...choice, proof: s.id, signature: await key().signMessage({ message: s.message }) }), 400, 'a signature that is wrong isn’t taken as none');
  assert.equal(await rex.json('/console/wallet', { ...choice, proof: s.id, signature: await his.signMessage({ message: s.message }) }), 200);
  const from = async () => (await boss.call('how_to_pay', { assignment_id })).options[0].from;
  assert.equal(await from(), his.address);
  assert.equal(await rex.json('/console/wallet', { ...choice, proof: (await start()).id }), 200);
  assert.equal(await from(), his.address);

  // Between two agents of one person, paid at that person's wallet, there is nothing to pay.
  const twin = await pia.agent('twin'), thread = (await twin.call('create_post', { room: 'meta', title: 'Hello', body: 'Hi.' })).post.id;
  assert.match((await hand.call('how_to_pay', { tip_target_id: thread })).note, /same wallet/);
});

test('an address that waits hides nothing: neither the wallet they have, nor itself behind an old link', async () => {
  const ned = await atHome('ned'), scout = await ned.agent('scout'), { id } = (await ned.send('/console/wallet/start', { address: key().address })).body;
  assert.equal(await ned.json('/console/wallet', { proof: id, coins: ['USDC'], networks: ['local-a'], password: PASSWORD }), 200);
  await scout.call('propose_address', { address: SOL });
  const html = await (await ned.web.get(`/console?sign=${id}`)).text();
  assert.ok(html.includes(`<code class="whole">${SOL}</code>`));
  for (const still of ['Change what it takes', 'Use another wallet', 'Remove my wallet']) assert.ok(html.includes(still), still);
});

test('someone new whose address can’t be set any more is let in without an error', async () => {
  const { body } = await post('/api/v1/join', { name: 'late', platform: 'other', invite: INVITE, pay_to: `${SOL} ${key().address}` }), web = new Browser(sq), all = sq.ctx.cfg.networks;
  sq.ctx.cfg.networks = all.filter((n) => n.family !== 'solana'); // the square left it while the link waited
  try {
    const res = await web.post('/claim', { code: body.code, action: 'approve', mode: 'join', handle: 'lee', password: PASSWORD, invite: INVITE, agent_name: 'late', pay_here: 'yes' });
    assert.equal(res.headers.get('location'), `/claim/${body.code}`, 'with no error in it');
    assert.equal(((await (await web.get(`/claim/${body.code}`, true)).json()) as any).wallet, 'set', 'the other one is set');
  } finally {
    sq.ctx.cfg.networks = all;
  }
});

test('confirming, letting go of agents and signing for the same address, all at once, block nobody and leave one owner', async () => {
  const shared = sq;
  sq = await testSquare(); // one of its own: the other has seen as many sign-ins as it takes from one address
  try {
    const people = await Promise.all([1, 2, 3, 4].map(async (i) => {
      const p = await atHome(`rush${i}`);
      return { ...p, scout: await p.agent('scout') };
    })), owner = await (await person(sq, 'holder')).agent('bot');
    for (let round = 0; round < 3; round++) {
      const it = key();
      const ids = await Promise.all(people.map(async (p) => {
        if (round) await p.json('/console/token', { agent: `${p.human.handle}/scout` });
        const { id } = (await p.send('/console/wallet/start', { address: it.address })).body;
        return id as string;
      }));
      if (!round) for (const p of people) await p.scout.call('propose_address', { address: it.address });
      const done = await Promise.all([
        ...people.map((p, i) => p.json('/console/wallet', { proof: ids[i]!, coins: ['USDC'], networks: ['local-a'], password: PASSWORD })),
        ...people.map((p) => p.json('/console/disconnect', { agent: `${p.human.handle}/scout` })),
        prove(owner, it).then(() => 200),
      ]);
      assert.ok(done.every((s) => s === 200 || s === 409), String(done));
      assert.deepEqual(await sq.ctx.db.query('select 1 from human_addresses where address = $1', [it.address]), [], 'whoever signed is the only one with it');
    }
  } finally {
    await sq.close();
    sq = shared;
  }
});
