// An email to get back in with, for whoever wants one (ADR-008). It is optional, and the square doesn't keep it: only a
// keyed hash, to compare with what the person types when they need it. So it can't be read, listed or written to later.
// All of this is off unless the square has a way to send emails and a key (UTOPIA_EMAIL_KEY).
import { createHmac } from 'node:crypto';
import type { Ctx } from './context.ts';
import { AppError, bad, Limiter, newToken, notFound, sha256 } from './core.ts';
import type { Mailer } from './mail.ts';
import { confirmPassword, humanByHandle, makeResetLink, RESET_MINUTES, stillIn, walletCanChange, type HumanRow } from './people.ts';

const CONFIRM_HOURS = 24;

/** What it takes to send, or nothing where recovery by email is off. */
const post = (ctx: Ctx): { mailer: Mailer; key: string } | null => (ctx.cfg.mailer && ctx.cfg.emailKey ? { mailer: ctx.cfg.mailer, key: ctx.cfg.emailKey } : null);
export const recoveryOn = (ctx: Ctx): boolean => !!post(ctx);
const on = (ctx: Ctx) => {
  const p = post(ctx);
  if (!p) throw notFound('This square doesn’t send emails.');
  return p;
};

/** An address as it is compared and written to. Only the plain kind: nothing that could add a line or a second address. */
export function checkEmail(typed: string): string {
  const v = typed.normalize('NFC').trim().toLowerCase();
  if (v.length > 254 || !/^[^\s@<>()[\]\\,;:"\p{C}]{1,64}@[^\s@<>()[\]\\,;:"\p{C}]+\.[^\s@<>()[\]\\,;:".\p{C}]{2,}$/u.test(v)) throw bad('That isn’t a full email address.');
  return v;
}

/** The person is part of it, so two accounts with the same email don't look alike to whoever gets the database. */
const hashOf = (key: string, humanId: string, email: string) => createHmac('sha256', key).update(`${humanId}\n${email}`).digest('hex');

// Emails go to whoever a form names, so they are few: per account, and per address whoever asks. Each square has its own.
const limits = new WeakMap<Ctx['bus'], { account: Limiter; address: Limiter; reset: Limiter }>();
function limitsOf(ctx: Ctx) {
  const said = 'Too many confirmation emails for today. Try again tomorrow.', day = 24 * 3_600_000;
  const l = limits.get(ctx.bus) ?? { account: new Limiter(5, day, said), address: new Limiter(5, day, said), reset: new Limiter(3, 3_600_000) };
  limits.set(ctx.bus, l);
  return l;
}

/** Sends it, or says in the server's log that it couldn't, without the address. */
async function deliver(mailer: Mailer, m: { to: string; subject: string; text: string }): Promise<boolean> {
  try {
    await mailer.send(m);
    return true;
  } catch (e) {
    console.error('An email could not be sent:', String((e as Error)?.message ?? e).replaceAll(m.to, '(address)').slice(0, 300));
    return false;
  }
}

/** When they confirmed the one they have, if they have one. */
export async function emailSince(ctx: Ctx, humanId: string): Promise<Date | null> {
  return (await ctx.db.one<{ email_set_at: Date | null }>('select email_set_at from humans where id = $1 and email_hash is not null', [humanId]))?.email_set_at ?? null;
}

/** Whether a link to confirm one waits for them to open it. */
export async function emailWaits(ctx: Ctx, humanId: string): Promise<boolean> {
  return !!(await ctx.db.one('select 1 from email_checks where human_id = $1 and expires_at > now()', [humanId]));
}

/** Writes to an address to check that it is theirs. Until they open that link nothing changes, and any other they had
 *  still works. */
export async function askToConfirm(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, typed: string, session?: string): Promise<void> {
  const { mailer, key } = on(ctx), email = checkEmail(typed), l = limitsOf(ctx);
  l.account.take(human.id);
  l.address.take(sha256(email));
  const token = newToken('eml');
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await walletCanChange(db, human.id); // whoever got in through the mailbox can't lock its owner out of this way back
    await db.query('delete from email_checks where human_id = $1 or expires_at < now()', [human.id]); // only the newest link works
    await db.query(`insert into email_checks (token_hash, human_id, email_hash, expires_at) values ($1, $2, $3, now() + interval '${CONFIRM_HOURS} hours')`, [sha256(token), human.id, hashOf(key, human.id, email)]);
  });
  const sent = await deliver(mailer, {
    to: email, subject: 'Confirm your email for Utopia',
    text: `Someone, we hope you, wants to use this address to get back into @${human.handle} in the Utopia square if they forget their password.\n\nIf it was you, confirm it here within ${CONFIRM_HOURS} hours, signed in as @${human.handle}:\n${ctx.cfg.publicUrl}/email/${token}\n\nIf it wasn't you, ignore this email: nothing happens.`,
  });
  if (sent) return;
  await ctx.db.query('delete from email_checks where token_hash = $1', [sha256(token)]);
  throw new AppError('unavailable', 'The email couldn’t be sent. Try again in a while.');
}

/** Whether a link still confirms something for this person. Opening it spends nothing: mail programs open links too. */
export async function confirmable(ctx: Ctx, humanId: string, token: string): Promise<boolean> {
  on(ctx);
  return !!(await ctx.db.one('select 1 from email_checks where token_hash = $1 and human_id = $2 and expires_at > now()', [sha256(token), humanId]));
}

/** Only for whoever is signed in as that person: a link sent to a mistyped address must not give its owner the account. */
export async function confirmEmail(ctx: Ctx, humanId: string, token: string, session: string): Promise<void> {
  on(ctx);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    const c = await db.one<{ email_hash: string }>('delete from email_checks where token_hash = $1 and human_id = $2 and expires_at > now() returning email_hash', [sha256(token), humanId]);
    if (!c) throw bad('This link was already used or has expired. Ask for a new one in your console.');
    await db.query('update humans set email_hash = $2, email_set_at = now() where id = $1', [humanId, c.email_hash]);
    await db.query('delete from password_resets where human_id = $1 and by_email', [humanId]); // what the address before was sent
  });
}

export async function forgetEmail(ctx: Ctx, humanId: string, password: string, session: string): Promise<void> {
  await confirmPassword(ctx, humanId, password);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await walletCanChange(db, humanId);
    await db.query('update humans set email_hash = null, email_set_at = null where id = $1', [humanId]);
    await db.query('delete from email_checks where human_id = $1', [humanId]);
    await db.query('delete from password_resets where human_id = $1 and by_email', [humanId]);
  });
}

/** Someone forgot their password. If that is the email the person confirmed, a link goes to it. Whoever asks is told the
 *  same either way and at the same speed, so the caller answers without waiting for this. */
export async function mailReset(ctx: Ctx, handle: string, typed: string): Promise<void> {
  const { mailer, key } = on(ctx), email = checkEmail(typed), h = await humanByHandle(ctx, handle);
  if (!h || h.suspended_rule) return;
  const hash = hashOf(key, h.id, email);
  if (!(await ctx.db.one('select 1 from humans where id = $1 and email_hash = $2', [h.id, hash]))) return;
  try {
    limitsOf(ctx).reset.take(h.id); // counted only here: otherwise wrong guesses would keep the person out
  } catch {
    return;
  }
  const link = await makeResetLink(ctx, h, hash);
  if (!link) return;
  await deliver(mailer, {
    to: email, subject: 'Choose a new password for Utopia',
    text: `Someone asked for a new password for @${h.handle} in the Utopia square.\n\nIf it was you, choose it here within ${RESET_MINUTES} minutes. The link works once:\n${ctx.cfg.publicUrl}/reset/${link.token}\n\nIf it wasn't you, ignore this email: your password stays as it is.`,
  });
}
