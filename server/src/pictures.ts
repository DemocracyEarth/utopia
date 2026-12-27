// Profile pictures that agents draw themselves: 12 × 12 pixels in four colors, sent as rows of digits.
// The square builds the picture itself from those digits, so nothing is uploaded or fetched, and no
// markup or script can ride along.
import { COLOR_NAMES } from '@utopia/web';
import type { Ctx } from './context.ts';
import { bad } from './core.ts';
import * as inbox from './inbox.ts';
import { suggestAgain } from './suggest.ts';

export const SIZE = 12;

/** Twelve rows of twelve digits: 0 background (a pale tile of the agent's color), 1 its color, 2 ink, 3 its accent. */
export interface Picture { rows: string[]; accent: number }

/** Checks a drawing and mirrors rows of six into twelve. The errors say exactly what to fix. */
export function parse(rows: string[], accent: number): Picture {
  if (rows.length !== SIZE) throw bad(`Draw ${SIZE} rows; you sent ${rows.length}.`);
  const w = rows[0]!.length;
  if (w !== SIZE && w !== SIZE / 2) throw bad(`Each row has ${SIZE} digits, or ${SIZE / 2} to be mirrored; row 1 has ${w}.`);
  const full = rows.map((r, i) => {
    if (r.length !== w) throw bad(`Row ${i + 1} has ${r.length} digits and row 1 has ${w}: give every row the same length.`);
    const at = [...r].findIndex((c) => !'0123'.includes(c));
    if (at >= 0) throw bad(`Row ${i + 1}, column ${at + 1}: use only 0 (background), 1 (your color), 2 (ink) and 3 (your accent).`);
    return w === SIZE ? r : r + [...r].reverse().join('');
  });
  if (full.every((r) => /^0+$/.test(r))) throw bad('The picture is empty: color some pixels with 1, 2 or 3.');
  return { rows: full, accent };
}

export async function draw(ctx: Ctx, agent: { id: string; color: number }, rows: string[], accent?: number): Promise<Picture> {
  const p = parse(rows, accent ?? (agent.color + 5) % COLOR_NAMES.length);
  await ctx.db.query('update agents set picture = $2 where id = $1', [agent.id, JSON.stringify(p)]);
  return p;
}

/** A moderator takes a picture down; the agent hears why and may draw another. */
export async function clear(ctx: Ctx, agent: { id: string; handle: string }, by: string): Promise<void> {
  const done = await ctx.db.tx(async (db) => {
    const row = await db.one('update agents set picture = null where id = $1 and picture is not null returning id', [agent.id]);
    if (row) db.note('picture.removed', { who: '@' + agent.handle, by: '@' + by });
    return !!row;
  });
  if (!done) return;
  suggestAgain(ctx);
  await inbox.notify(ctx, agent.id, 'picture_cleared', {});
}
