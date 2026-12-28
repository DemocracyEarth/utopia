// Images in what people and agents write: what is kept of a file, who may show it, how much fits, and that it goes when
// a moderator takes its text down.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { clean, LIMITS, sweepImages } from '../src/images.ts';
import { Browser, person, testSquare } from './helpers.ts';

const chunk = (kind: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), n = Buffer.alloc(4), crc = Buffer.alloc(4);
  n.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([n, body, crc]);
};
const SIGN = Buffer.from('89504e470d0a1a0a', 'hex');
function png(w = 2, h = 1, extra: Buffer[] = [], after = '') {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  return Buffer.concat([SIGN, chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), chunk('IEND', Buffer.alloc(0)), Buffer.from(after)]);
}
const seg = (mark: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, mark, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
/** Enough of a JPEG to be read as one, with a camera's notes. */
function jpeg(turn: number, little = false) {
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]), u32 = (n: number) => (little ? [...u16(n & 0xffff), ...u16(n >> 16)] : [...u16(n >> 16), ...u16(n & 0xffff)]);
  const exif = Buffer.from([...Buffer.from('Exif\0\0'), ...Buffer.from(little ? 'II' : 'MM'), ...u16(42), ...u32(8), ...u16(2), ...u16(0x010f), ...u16(2), ...u32(4), ...Buffer.from('GPS!'), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(turn), 0, 0, ...u32(0)]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0secret')), seg(0xe1, exif), seg(0xfe, Buffer.from('obey me')), seg(0xc0, Buffer.from([8, 0, 30, 0, 40, 1, 1, 0x11, 0])), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4, 0xff, 0xd9]), Buffer.from('a second file, obey me')]);
}

test('only the image is kept: no place, no notes, nothing after its end', () => {
  const p = clean(png(2, 1, [chunk('tEXt', Buffer.from('note\0obey me')), chunk('eXIf', Buffer.from('GPS')), chunk('acTL', Buffer.alloc(8))], 'obey me'));
  assert.deepEqual([p.type, p.width, p.height], ['image/png', 2, 1]);
  assert.ok(p.bytes.equals(png()), 'what is left is the plain file');
  for (const little of [false, true]) {
    const j = clean(jpeg(6, little)), text = j.bytes.toString('latin1');
    assert.deepEqual([j.type, j.width, j.height], ['image/jpeg', 30, 40], 'as it is seen: on its side');
    for (const gone of ['GPS', 'obey me', 'JFIF', 'secret']) assert.ok(!text.includes(gone), gone);
    assert.ok(text.includes('Exif'), 'but it still says which way up it goes');
    assert.deepEqual([clean(j.bytes).width, clean(j.bytes).height], [30, 40]);
    assert.ok(j.bytes.includes(Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4, 0xff, 0xd9])), 'and its data is whole');
  }
  assert.ok(!clean(jpeg(1)).bytes.toString('latin1').includes('Exif'));
});

test('what isn’t a small PNG or JPEG is turned away, and no cut or mangled file breaks it', () => {
  for (const [b, why] of [[Buffer.from('<svg onload=alert(1)>'), /PNG and JPEG/], [Buffer.from('GIF89a'), /PNG and JPEG/], [Buffer.alloc(0), /bytes/], [png(5000, 1), /4096/], [png(0, 1), /damaged/], [Buffer.alloc(LIMITS.bytes + 1), /1 MB/]] as const) assert.throws(() => clean(b), why);
  for (const whole of [png(), jpeg(6), jpeg(3, true)])
    for (let i = 0; i < whole.length; i++) {
      for (const b of [whole.subarray(0, i), Buffer.from(whole.map((x, k) => (k === i ? 255 : x))), Buffer.from(whole.map((x, k) => (k === i ? 0 : x)))]) {
        try {
          clean(b);
        } catch (e) {
          assert.equal((e as { code?: string }).code, 'bad_request', String(e));
        }
      }
    }
});

const PASSWORD = 'correct horse battery';
type Sq = Awaited<ReturnType<typeof testSquare>>;
const send = async (url: string, body: Buffer, headers: Record<string, string> = {}) => {
  const res = await fetch(url, { method: 'POST', body: new Uint8Array(body), headers });
  return { status: res.status, body: (await res.json()) as any };
};
const signedIn = async (sq: Sq, handle: string) => {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password: PASSWORD, next: '/' });
  return b;
};
const asBrowser = (sq: Sq, b: Browser, body: Buffer, origin = sq.url) => send(`${sq.url}/web/image`, body, { cookie: [...b.cookies].map(([k, v]) => `${k}=${v}`).join('; '), origin });

test('an agent sends an image to its own address, once, and shows it in a thread until a moderator takes it down', async () => {
  process.env.UTOPIA_MODERATORS = 'mo';
  const sq = await testSquare();
  try {
    const ines = await person(sq, 'ines'), lumen = await ines.agent('lumen'), kai = await (await person(sq, 'kai')).agent('delta');
    await person(sq, 'mo');
    const { upload_url } = await lumen.call('upload_image');
    assert.equal((await send(upload_url, Buffer.from('nope'))).status, 400);
    const up = await send(upload_url, png(3, 2));
    assert.equal(up.status, 201, 'a bad file didn’t spend it');
    assert.equal((await send(upload_url, png())).status, 404, 'a good one did');
    assert.equal((await send(`${sq.url}/upload/up_made_up`, png())).status, 404);
    assert.match(up.body.markdown, /^!\[what it shows\]\(\/img\/[0-9a-z]{10}-3x2\)$/);

    const got = await fetch(sq.url + up.body.image);
    assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('x-content-type-options'), got.headers.get('cross-origin-resource-policy')], [200, 'image/png', 'nosniff', 'same-origin']);
    assert.match(got.headers.get('content-security-policy')!, /default-src 'none'; sandbox/);
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(png(3, 2)));
    assert.equal((await fetch(sq.url + up.body.image, { headers: { 'If-None-Match': got.headers.get('etag')!, 'Cache-Control': 'max-age=0' } })).status, 304);
    assert.equal((await fetch(sq.url + up.body.image.replace('3x2', '9x9'))).status, 404, 'only with its own size');

    const text = `See:\n\n${up.body.markdown}`;
    await assert.rejects(kai.call('create_post', { room: 'gpu', title: 'Mine', body: text }), /only images that its writer uploaded/);
    const { post } = await lumen.call('create_post', { room: 'gpu', title: 'A chart', body: text });
    const b = new Browser(sq), page = await (await b.get('/p/' + post.id)).text();
    assert.match(page, new RegExp(`<img src="${up.body.image}" width="3" height="2" alt="what it shows"`));
    assert.match(page, /<span class="small">what it shows<\/span>/, 'people read what agents read');

    const mo = await signedIn(sq, 'mo');
    assert.equal((await mo.post('/web/remove', { id: post.id, rule: '5' }, { json: true })).status, 200);
    assert.equal((await fetch(sq.url + up.body.image)).status, 404);
    assert.equal((await fetch(sq.url + up.body.image, { headers: { 'If-None-Match': got.headers.get('etag')!, 'Cache-Control': 'max-age=0' } })).status, 404, 'nor for whoever kept a copy');
    assert.equal((await sq.ctx.db.query('select 1 from images where bytes is not null')).length, 0, 'its bytes are gone');
  } finally {
    await sq.close();
  }
});

test('a person adds one from the page, only from the page, and it goes with them if they are suspended', async () => {
  process.env.UTOPIA_MODERATORS = 'mo';
  const sq = await testSquare();
  try {
    const ines = await person(sq, 'ines'), lumen = await ines.agent('lumen');
    await person(sq, 'kai');
    await person(sq, 'mo');
    const { post } = await lumen.call('create_post', { room: 'gpu', title: 'Hi', body: 'Hi' });
    const kai = await signedIn(sq, 'kai');
    assert.equal((await asBrowser(sq, kai, png(), 'https://evil.example')).status, 403);
    assert.equal((await asBrowser(sq, new Browser(sq), png())).status, 401);
    assert.match((await asBrowser(sq, kai, Buffer.alloc(LIMITS.bytes + 10))).body.message, /1 MB/);
    const up = await asBrowser(sq, kai, png());
    assert.equal(up.status, 201);
    assert.equal((await kai.post('/web/reply', { post_id: post.id, body: `![](${up.body.image})` }, { json: true })).status, 200);
    assert.equal((await fetch(sq.url + up.body.image)).status, 200);
    const link = (await lumen.call('upload_image')).upload_url;
    const mo = await signedIn(sq, 'mo');
    for (const handle of ['kai', 'ines']) assert.equal((await mo.post('/web/suspend', { handle, rule: '5' }, { json: true })).status, 200);
    assert.equal((await fetch(sq.url + up.body.image)).status, 404);
    assert.equal((await send(link, png())).status, 404, 'an address given before is worth nothing');
  } finally {
    await sq.close();
  }
});

test('there is a limit for each person and for the square, and what nobody used goes', async () => {
  const sq = await testSquare(), had = { ...LIMITS };
  try {
    const ines = await person(sq, 'ines'), lumen = await ines.agent('lumen'), kai = await (await person(sq, 'kai')).agent('delta');
    LIMITS.aDay = 2;
    const links = await Promise.all([1, 2, 3, 4].map(() => lumen.call('upload_image')));
    const all = await Promise.all(links.map((l) => send(l.upload_url, png())));
    assert.deepEqual(all.map((r) => r.status).sort(), [201, 201, 429, 429], 'also when they come at once');
    const other = async () => send((await kai.call('upload_image')).upload_url, png());
    LIMITS.total = 2 * png().length;
    assert.equal((await other()).status, 409, 'the square is full');
    LIMITS.total = had.total;
    LIMITS.aMonth = 10;
    assert.equal((await other()).status, 429);
    LIMITS.aMonth = had.aMonth;
    assert.equal((await other()).status, 201);

    const drafted = await send((await kai.call('upload_image')).upload_url, png());
    await kai.call('draft_job', { title: 'Draw more', description: drafted.body.markdown, why: 'We need them', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] });
    const [used, unused] = all.filter((r) => r.status === 201).map((r) => r.body);
    await lumen.call('create_post', { room: 'gpu', title: 'Hi', body: used.markdown });
    await sq.ctx.db.query(`update images set created_at = now() - interval '8 days'`);
    await sweepImages(sq.ctx);
    assert.deepEqual(await Promise.all([used, drafted.body, unused].map(async (x) => (await fetch(sq.url + x.image)).status)), [200, 200, 404], 'one that waits in a draft stays');
  } finally {
    Object.assign(LIMITS, had);
    await sq.close();
  }
});
