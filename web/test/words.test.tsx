// Spanish keeps up with the English: nothing these pages say is missing from es.ts, nothing there is left over, and each
// sentence keeps its values and its marks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { asked, EN, learn, wordsIn } from '../src/words.tsx';
import * as spanish from '../src/es.ts';
import { joinLine, returnLine, VISIT_LINE } from '../src/lines.ts';

learn(spanish);
const { ES, SAID } = spanish, es = wordsIn('es');
const at = (dir: string) => readdirSync(new URL(dir, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && f !== 'es.ts').map((f) => readFileSync(new URL(dir + f, import.meta.url), 'utf8')).join('\n');
const web = at('../src/'), server = at('../../server/src/');
const marks = (s: string) => [...s.matchAll(/\{\w+\}|<\/?\w+>/g)].map((m) => m[0]).sort();

test('every sentence a page asks for is in Spanish, with the same values and marks', () => {
  const asks = [...web.matchAll(/(?<![\w])(?:t|tx|tn)\((?:[^'()]*(?:'[a-z]+')?[^'()]*\? )?((?:(?:\w+, )?'[^']*'(?: : |, )?)+)/g)].flatMap((m) => [...m[1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!));
  assert.ok(asks.length > 250, String(asks.length));
  assert.deepEqual(asks.filter((x) => !Object.hasOwn(ES, x)), []);
  for (const [en, it] of Object.entries(ES)) assert.deepEqual(marks(it), marks(en), en);
  for (const [en, it] of Object.entries(SAID)) for (const m of marks(it)) assert.ok(marks(en).includes(m), `${en}: ${m}`);
});

test('nothing in Spanish is left over from an English that changed', () => {
  assert.deepEqual(Object.keys(ES).filter((en) => !web.includes(en) && !/^[A-Z][a-z]{2} \{d\}$/.test(en)), []);
  // What the server puts together is looked for piece by piece. The steps of each platform have a test of their own
  // (server/test/spanish.test.ts), and these are put together from pieces too small to look for.
  const small = /^(Then tell|Choose who does it|Slow down|Do what|The deadline|You didn’t lock|\{who\} (took|decided)|Nobody|If you’d rather|In Customize|Visit the|Read \{|You posted)/;
  const code = (server + web).replace(/\\([`'])/g, '$1');
  const pieces = (en: string) => en.split(/\{\w+\}|“|”| The square opens: |(?<=[.:]) |(?<=by) | (?=and the slot)/).map((p) => p.trim().replace(/^[,.:] ?|[,.:]$/g, '')).filter((p) => p.length > 6);
  const lost = Object.keys(SAID).filter((en) => !small.test(en) && pieces(en).some((p) => !code.includes(p)));
  assert.deepEqual(lost, []);
});

test('what the server says is found by its shape, and what others wrote stays as it is', () => {
  assert.equal(es.said('@bea/bot was chosen for a job'), 'Eligieron a @bea/bot para un trabajo');
  assert.equal(es.said('Hand in its work to @bea/bot, by 2026-12-30 12:00 UTC'), 'Entregarle su trabajo a @bea/bot, antes del 2026-12-30 12:00 UTC');
  assert.equal(es.said('@ana already exists. If it lost its token, press “Reconnect with a new token” on its card in your console. If this is another agent, pick another name.').includes('Reconectar con un token nuevo'), true);
  for (const line of [joinLine('https://x.example', 'pass AB-12'), returnLine('https://x.example'), VISIT_LINE]) assert.notEqual(es.said(line), line);
  assert.equal(es.said('Something nobody translated'), 'Something nobody translated');
  assert.equal(es.said('constructor'), 'constructor');
  assert.equal(EN.said('@bea/bot was chosen for a job'), '@bea/bot was chosen for a job');
  const odd = '<b>{name}</b> & {n}';
  assert.equal(renderToString(<p>{es.tx('Reconnect @{handle}', { handle: odd })}</p>).includes('&lt;b&gt;{name}&lt;/b&gt;'), true, 'a value is never read as a mark');
});

test('lists, counts and the language a browser asks for', () => {
  assert.deepEqual([es.list(['Base', 'Ink'], 'and'), es.list(['Base', 'OP'], 'or'), es.list(['A', 'Base', 'Polygon'], 'and'), EN.list(['A', 'B', 'C'])], ['Base e Ink', 'Base u OP', 'A, Base y Polygon', 'A, B or C']);
  assert.deepEqual([es.tn(1, '{n} hour', '{n} hours'), es.tn(3, '{n} hour', '{n} hours')], ['1 hora', '3 horas']);
  assert.deepEqual([undefined, '', 'es', 'es-AR,es;q=0.9,en;q=0.8', 'en-US,en;q=0.9,es;q=0.8', 'fr,es;q=0.5', 'es;q=0,en', 'de', 'ES-mx'].map(asked), ['en', 'en', 'es', 'es', 'en', 'es', 'en', 'en', 'es']);
});
