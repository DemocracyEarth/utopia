// The wallet's own files when things go wrong around them: a process that dies with the lock, or takes too long with it,
// and a line that the disk cut short.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdir, readFile, readdir, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { appendLine, withLock } from '../src/files.ts';
import { tempHome } from './helpers.ts';

async function folder(t: TestContext, name = 'home') {
  const { home, cleanup } = await tempHome();
  t.after(cleanup);
  await mkdir(join(home, name), { recursive: true });
  return join(home, name);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GONE = `${spawnSync(process.execPath, ['-e', '']).pid}\n`; // a process that isn't there any more

test('only one gets in at a time, also when several find the lock of a process that died', async (t) => {
  // Each spelling of the folder waits in a line of its own, as each process does.
  const trial = async (i: number) => {
    const home = await folder(t, String(i));
    await writeFile(join(home, 'wallet.lock'), GONE);
    let inside = 0, most = 0;
    await Promise.all(Array.from({ length: 8 }, async (_, k) => {
      await wait(Math.random() * 4);
      await withLock(home + '/'.repeat(k), async (held) => {
        most = Math.max(most, ++inside);
        await wait(5);
        assert.ok(await held());
        inside--;
      });
    }));
    assert.deepEqual(await readdir(home), [], 'and it leaves nothing behind');
    return most;
  };
  assert.deepEqual(await Promise.all(Array.from({ length: 40 }, (_, i) => trial(i))), Array(40).fill(1));
  // Nor does one that died as it was taking such a lock away keep the others out.
  const home = await folder(t), before = new Date(Date.now() - 6_000);
  await writeFile(join(home, 'wallet.lock'), GONE);
  await writeFile(join(home, 'wallet.lock.clearing'), '');
  await utimes(join(home, 'wallet.lock.clearing'), before, before);
  assert.equal(await withLock(home, async () => 'in'), 'in');
  assert.deepEqual(await readdir(home), []);
});

test('one that is late to take a dead process’s lock away leaves alone whoever took it in the meantime', async (t) => {
  const home = await folder(t), lock = join(home, 'wallet.lock'), theirs = `${process.pid} another\n`, { open } = fs;
  await writeFile(lock, GONE);
  let late = false, inside = false;
  t.mock.method(fs, 'open', async (...file: Parameters<typeof open>) => {
    if (String(file[0]).endsWith('.clearing') && !late) {
      late = true;
      await writeFile(lock, theirs);
    }
    return open(...file);
  });
  syncBuiltinESMExports();
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  const next = withLock(home, async () => void (inside = true));
  await wait(400);
  assert.deepEqual([late, inside, await readFile(lock, 'utf8')], [true, false, theirs]);
  await unlink(lock);
  await next;
  assert.ok(inside);
});

test('one that takes ten minutes loses its lock to the next, knows it, and leaves the other’s alone', async (t) => {
  const home = await folder(t), lock = join(home, 'wallet.lock');
  let next: Promise<void> | undefined, letGo = () => {};
  await withLock(home, async (held) => {
    assert.ok(await held());
    const { mtimeMs } = await stat(lock), at = (minutes: number) => utimes(lock, new Date(mtimeMs), new Date(mtimeMs - minutes * 60_000));
    let theirs = false;
    next = withLock(home + '/', async () => ((theirs = true), new Promise<void>((r) => (letGo = r))));
    await at(9);
    await wait(400);
    assert.deepEqual([theirs, await held()], [false, true]);
    await at(11);
    for (let i = 0; i < 100 && !theirs; i++) await wait(20);
    assert.deepEqual([theirs, await held()], [true, false]);
  });
  assert.ok(await readFile(lock, 'utf8'), 'the one that has it now still does');
  letGo();
  await next;
});

test('a line that was cut short takes no other with it', async (t) => {
  const file = join(await folder(t), 'lines');
  await appendLine(file, 'one');
  await writeFile(file, '{"id":"cut', { flag: 'a' });
  await appendLine(file, 'two');
  await appendLine(file, 'three');
  assert.equal(await readFile(file, 'utf8'), 'one\n{"id":"cut\ntwo\nthree\n');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});
