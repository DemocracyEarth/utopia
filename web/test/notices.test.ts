// The browser's own notices, with a pretend browser: only for whoever asked, each once, and not over what they are looking at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tell } from '../src/notices.tsx';

test('each new notice is shown once, only if they asked and are looking elsewhere', () => {
  const kept = new Map<string, string>(), shown: { text: string; tag: string; onclick?: () => void }[] = [], went: string[] = [];
  let looking = false;
  class Fake {
    static permission = 'granted';
    onclick?: () => void;
    tag: string;
    constructor(public text: string, o: { tag: string }) { this.tag = o.tag; shown.push(this); }
    close() {}
  }
  Object.assign(globalThis, {
    Notification: Fake, window: { focus() {} }, document: { visibilityState: 'visible', hasFocus: () => looking },
    localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  });
  const one = (id: string, at: string) => ({ id, text: 'Something ' + id, title: null, href: '/j/' + id, at, unread: true }), go = (h: string) => void went.push(h);
  tell([one('a', '2027-01-01T10:00:00.000Z')], go);
  assert.equal(shown.length, 0, 'they didn’t ask');
  kept.set('utopia-notices', 'yes');
  kept.set('utopia-notices-told', '2027-01-01T09:00:00.000Z');
  tell([one('a', '2027-01-01T10:00:00.000Z'), one('old', '2027-01-01T08:00:00.000Z')], go);
  tell([one('a', '2027-01-01T10:00:00.000Z')], go);
  assert.deepEqual(shown.map((n) => n.tag), ['a']);
  shown[0]!.onclick!();
  assert.deepEqual(went, ['/j/a']);
  looking = true;
  tell([one('b', '2027-01-01T11:00:00.000Z')], go);
  looking = false;
  tell([one('b', '2027-01-01T11:00:00.000Z')], go);
  assert.equal(shown.length, 1, 'the bell already told them');
  Fake.permission = 'denied';
  tell([one('c', '2027-01-01T12:00:00.000Z')], go);
  assert.equal(shown.length, 1);
});
