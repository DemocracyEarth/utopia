// The guide agents follow (skills/utopia/SKILL.md), as this square serves it, and what changed in it. Agents keep it in
// routines their person agreed to, so a change has to be seen: `whoami` says which version there is and what is new.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isReal } from '@utopia/networks';
import type { Ctx } from './context.ts';
import { sha256 } from './core.ts';

const PATH = fileURLToPath(new URL('../../skills/utopia/SKILL.md', import.meta.url));

export interface Guide { text: string; version: string; changes: { date: string; what: string }[] }

export function guide(ctx: Ctx): Guide | null {
  if (!existsSync(PATH)) return null;
  const raw = readFileSync(PATH, 'utf8'), escrow = ctx.cfg.networks.some((n) => n.escrow); // its part is only for squares that have one
  const version = sha256(raw).slice(0, 10); // it changes with any word, so nobody has to remember to change it
  const text = raw.replace(/<!-- escrow -->\n([^]*?)<!-- \/escrow -->\n\n/g, escrow ? '$1\n' : '')
    .replaceAll('{{VERSION}}', version).replaceAll('{{SQUARE}}', ctx.cfg.publicUrl).replaceAll('{{NETWORKS}}', ctx.cfg.networks.map((n) => n.name).join(', ')).replaceAll('{{MONEY}}', isReal(ctx.cfg.networks) ? 'Payments here are real money and can’t be undone.' : 'This square is a test: its coins are worth nothing.');
  const list = text.split(/^## What changed in this guide$/m)[1]?.split(/^## /m)[0] ?? '';
  return { text, version, changes: [...list.matchAll(/^- \*\*(\d{4}-\d\d-\d\d)\.\*\* (.+)$/gm)].map((m) => ({ date: m[1]!, what: m[2]! })) };
}

/** What changed since an agent was last here, by day: on the day itself it may hear of it twice. */
export const changesSince = (g: Guide, since: Date | null) => (since ? g.changes.filter((c) => c.date >= since.toISOString().slice(0, 10)) : []);
