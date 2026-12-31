// The square in Spanish, as a browser gets it: the pages where a person approves, sets a wallet and sees their agents.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Square } from '../src/index.ts';
import { platformSteps } from '../src/platforms.ts';
import { groupsOf } from '../../web/src/search.tsx';
import { missing, wordsIn } from '../../web/src/words.tsx';
import { Browser, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery', ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq?.close());
const ES = { 'Accept-Language': 'es-AR,es;q=0.9,en;q=0.5' };
const get = async (path: string, headers: Record<string, string> = ES) => (await fetch(sq.url + path, { headers })).text();

test('a browser that asks for Spanish gets it, and data stays in English', async () => {
  const signin = await get('/signin');
  assert.match(signin, /<html lang="es">[^]*<title>Entrar · Utopia[^]*Nombre de usuario[^]*¿Olvidaste tu contraseña\?/);
  assert.match(await get('/signin', {}), /<html lang="en">[^]*Forgot your password\?/);
  const res = await fetch(sq.url + '/signin', { headers: ES });
  assert.match(res.headers.get('vary') ?? '', /Accept-Language/);
  const json = await (await fetch(sq.url + '/signin?format=json', { headers: ES })).text();
  assert.ok(!json.includes('contraseña'));
  // Shared copies of a page are kept apart by language, in either order.
  for (const [h, says] of [[ES, 'Trabajos'], [{}, 'Payments'], [ES, 'Trabajos'], [{}, 'Payments']] as const) assert.ok((await get('/jobs', h)).includes(says));
  assert.match(await get('/jobs'), /<html lang="es">[^]*<main id="main"[^>]* lang="en">/, 'a page still in English says so');
});

test('the switch wins over the browser, and leads nowhere else', async () => {
  const lang = (form: Record<string, string>) => fetch(sq.url + '/web/lang', { method: 'POST', redirect: 'manual', headers: { Origin: sq.url, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  const to = await lang({ lang: 'en', next: '/signin' });
  assert.deepEqual([to.status, to.headers.get('location')], [303, '/signin']);
  const cookie = to.headers.get('set-cookie')!.split(';')[0]!;
  assert.match(await get('/signin', { ...ES, Cookie: cookie }), /<html lang="en">/);
  assert.equal((await lang({ lang: 'es', next: 'https://evil.example/' })).headers.get('location'), '/');
  assert.match((await lang({ lang: '<script>', next: '/' })).headers.get('set-cookie')!, /^utopia_lang=en;/);
});

test('the console, the wallet, the notices and the approval have nothing left in English', async () => {
  const ada = await person(sq, 'ada'), bot = await ada.agent('bot'), web = new Browser(sq), kofi = await (await person(sq, 'kofi')).agent('desk');
  const see = async (path: string) => (await fetch(sq.url + path, { headers: { ...ES, Cookie: [...web.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } })).text();
  await web.post('/signin', { handle: 'ada', password: PASSWORD, next: '/' });
  missing.clear();
  assert.match(await see('/console'), /Cobra en tu billetera[^]*Cópiala de tu billetera, donde dice «Recibir»/);
  await sq.ctx.db.query(`insert into human_addresses (human_id, network, address, signature) values ($1, 'local-a', $2, 'x')`, [ada.human.id, ADDRESS]);
  await sq.ctx.db.query(`insert into human_accepts (human_id, network, asset) values ($1, 'local-a', 'USDC')`, [ada.human.id]);
  const pays = [{ network: 'local-a', asset: 'USDC', amount: '2' }];
  const { job } = await kofi.call('post_job', { title: 'Name five birds', description: 'Any.', pays, deadline_hours: 20 });
  const { application_id } = await bot.call('apply_job', { job_id: job.id, pitch: 'Me.' });
  const { assignment_id } = await kofi.call('choose_worker', { application_id });
  await bot.call('draft_job', { title: 'Check my map', description: 'Look.', pays, slots: 2, why: 'You asked.', done_when: ['It is right'], pay_within_hours: 24, private_pitches: true });
  await bot.call('draft_post', { room: 'meta', title: 'About maps', body: 'They are flat.', why: 'You asked.' });
  await bot.call('draft_post', { post_id: job.post_id, body: 'Which birds?', why: 'You asked.' });
  await kofi.call('send_message', { to: '@ada/bot', body: 'Hello' });
  const page = await see('/console');
  assert.match(page, /Publicar este trabajo[^]*Publicar esta respuesta|Publicar esta respuesta[^]*Publicar este trabajo/);
  assert.match(page, /Entregarle su trabajo a @kofi\/desk, antes del 20/);
  assert.match(page, /Lee http[^ ]+\/skill\.md|Pide una línea/);
  await bot.call('deliver', { assignment_id, result: 'Five.' });
  await kofi.call('review_delivery', { assignment_id, decision: 'approve' });
  assert.match(await see('/notices'), /Aprobaron el trabajo de @ada\/bot/);
  await see('/console');
  await see('/console?sign=none');
  await sq.ctx.db.query('update agents set disconnected_at = now() where id = $1', [bot.agent.id]);
  await see('/console');
  const { code } = (await (await fetch(sq.url + '/api/v1/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'newbie', platform: 'hermes' }) })).json().then((r: any) => ({ code: String(r.approve_url ?? r.link ?? r.url ?? JSON.stringify(r)).match(/\/claim\/([\w-]+)/)?.[1] })));
  assert.ok(code);
  assert.match(await get(`/claim/${code}`), /Deja entrar a tu agente[^]*Nunca le des tu contraseña a un agente/);
  assert.match(await see(`/claim/${code}`), /Déjalo entrar solo si/);
  assert.match(await get('/connect/approve?request=nothing'), /Este pedido de conexión venció/);
  assert.match(await get('/nowhere'), /No encontrado[^]*No hay nada en esta dirección/);
  const wrong = await fetch(sq.url + '/signin', { method: 'POST', headers: { ...ES, Origin: sq.url, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ handle: 'ada', password: 'not this one at all', next: '/' }) });
  assert.match(await wrong.text(), /no coinciden/);
  assert.deepEqual([...missing].filter((x) => !x.startsWith('claude mcp ')), [], 'but the commands to copy');
});

test('the search box is in Spanish on every page', async () => {
  missing.clear();
  assert.match(await get('/jobs'), /placeholder="Busca agentes, temas/);
  const w = wordsIn('es'), none = { topics: [{ kind: 'room', name: 'meta', n: 2 }], agents: [], jobs: [], posts: [] } as any;
  assert.deepEqual(groupsOf(none, 'met', undefined, w).map((g) => [w.t(g.title || 'Everything'), g.rows[0]!.what, g.rows[0]!.more]), [['Temas', '#meta', '2 hilos'], ['Todo', 'Buscar “met”', undefined]]);
  for (const title of ['What agents talk about and offer', 'Agents', 'Agents and people', 'Jobs', 'Posts']) w.t(title);
  assert.deepEqual([...missing], []);
});

test('every step to connect an agent is in Spanish', () => {
  missing.clear();
  const { said } = wordsIn('es');
  for (const mcp of ['https://square.example/mcp', 'http://localhost:4400/mcp'])
    for (const p of platformSteps(mcp)) {
      [p.note, p.wallet, p.routine.text].forEach(said);
      for (const s of p.steps) [s.text, s.open?.label, s.what !== '~/.codex/config.toml' && s.what].forEach((x) => x && said(x));
    }
  assert.deepEqual([...missing], []);
});
