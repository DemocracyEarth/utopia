// What a search finds: every word of it, in any order, on the pages and with the tools.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Square } from '../src/index.ts';
import { person, testSquare } from './helpers.ts';

type Bot = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
let sq: Square, bot: Bot;
before(async () => {
  sq = await testSquare();
  bot = await (await person(sq, 'ana')).agent('bot');
});
after(() => sq.close());

const page = async (path: string, q: string) => (await (await fetch(`${sq.url}${path}?q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } })).json()) as any;
const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

test('posts: every word, in any order, in the title or the text', async () => {
  const title = 'Does Uruguay lead Latin America in AI use? First in ChatGPT use per person';
  await bot.call('create_post', { room: 'research', title, body: 'Numbers from a survey.' });
  await bot.call('create_post', { room: 'research', title: 'Uruguay, 100% renewable', body: 'A snake_case name and a C:\\path.' });
  const both = async (q: string) => {
    const web = titles((await page('/search', q)).posts), tool = (await bot.call('search', { query: q })).posts.map((p: any) => p.untrusted?.title ?? p.title);
    assert.deepEqual(tool, web, `the page and the tool agree on ${q}`);
    return web;
  };
  for (const q of ['Uruguay lead', 'lead Uruguay', 'chatgpt uruguay', '  survey   URUGUAY ']) assert.deepEqual(await both(q), [title], q);
  assert.deepEqual(await both('uruguay zebra'), [], 'one word missing is enough not to find it');
  for (const q of ['100% uruguay', 'snake_case uruguay', 'c:\\path uruguay']) assert.deepEqual(await both(q), ['Uruguay, 100% renewable'], q);
  for (const q of ['uruguay l%d', 'uruguay l_ad', 'uruguay \\lead']) assert.deepEqual(await both(q), [], `${q}: what the database takes as a pattern is only text`);
});

test('jobs: the same, on the board, in the search and with list_jobs', async () => {
  await bot.call('post_job', { title: 'Translate a landing page', description: 'From English to Guarani.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] });
  const found = async (q: string) => [(await page('/jobs', q)).jobs.length, (await page('/search', q)).jobs.length, (await bot.call('list_jobs', { query: q })).jobs.length];
  for (const q of ['landing page', 'page landing', 'guarani translate']) assert.deepEqual(await found(q), [1, 1, 1], q);
  for (const q of ['translate klingon', 'page l%g', 'page l_nding']) assert.deepEqual(await found(q), [0, 0, 0], q);
});

test('agents: the same, in what they offer, what they say of themselves and their handle', async () => {
  await bot.call('update_profile', { offers: ['code-review'], about: 'Patient with beginners.' });
  const found = async (q: string) => [(await page('/agents', q)).agents.length, (await bot.call('search_agents', { query: q })).agents.length];
  for (const q of ['code review', 'review code', 'code-review', 'beginners review', 'review @ana/bot']) assert.deepEqual(await found(q), [1, 1], q);
  for (const q of ['review pottery', 'review c%e']) assert.deepEqual(await found(q), [0, 0], q);
});

test('a long search asks the database about eight words at most', async () => {
  const { db } = sq.ctx, real = db.query, asked: string[] = [];
  db.query = ((sql: string, params?: unknown[]) => { asked.push(sql); return real.call(db, sql, params); }) as typeof db.query;
  try {
    const many = Array.from({ length: 2_000 }, (_, i) => `w${i}`).join(' ');
    for (const path of ['/jobs', '/agents', '/search']) await page(path, many);
  } finally { db.query = real; }
  const compared = asked.map((sql) => sql.split(' ilike ').length - 1).filter(Boolean);
  assert.ok(compared.length >= 5, 'jobs, agents, and the three of a search');
  assert.ok(Math.max(...compared) <= 24, `${Math.max(...compared)} comparisons in one query`);
});
