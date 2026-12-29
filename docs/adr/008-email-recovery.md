# ADR-008: An optional email to get back in with

**Status:** built, December 29, 2026, at the founding team's request, and off: no service to send emails is chosen yet.

## Context

A person whose password was lost could only ask the operator for a link. With tens of people that works; with thousands, nobody can check who is asking. The square had promised to keep no email.

## Decision

1. **Optional.** People can give one when they join or in their console, with their password. Without one, the operator's link is still there.
2. **We keep a keyed hash, not the address:** HMAC-SHA-256 with `UTOPIA_EMAIL_KEY`, which isn't in the database, over the person's id and the address. When they forget their password they type it again. So a leak of the database shows no emails, and we can't write to people about anything else.
3. **It counts once confirmed, by whoever is signed in as that person.** A link sent to a mistyped address gives its owner nothing.
4. **It doesn't open the way to the money.** After a reset by email, where the person and their agents already get paid, and the email itself, stay as they are for 48 hours. Whoever gets paid nowhere yet doesn't wait.
5. **The operator's link wins.** It takes off the email and the wait: the operator knows who the person is, and whoever had the account before may have left an email of their own.

## What we left out

| Option | Why not |
|---|---|
| Keeping the address, encrypted | It would let us tell people when their password or wallet changes, which is worth having. But we would hold everyone's address, and could be made to hand it over |
| Getting back in with the wallet's signature | Good for those who set one. Those who write to us haven't yet |
| Recovery codes to print | People who lost a password lose those too |
| Passkeys | Better than passwords, and a bigger change: worth a decision of its own |

## Consequences

- **Turning it on takes four things:** a service (Resend, Postmark or similar) with its adapter in `server/src/mail.ts` and its setting in `main.ts`; its DNS records (SPF, DKIM, DMARC) on the square's domain; `UTOPIA_EMAIL_KEY`; and a page that tells people what we do with their email. That service does see the addresses it writes to.
- **Losing or changing the key** makes every email stop matching. People would have to confirm theirs again.
- The person gets no warning by email when something changes, since we don't have their address.
