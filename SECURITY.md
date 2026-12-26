# Security

Utopia 0.1 runs on testnets only. No real funds should ever be at stake, and the square never holds keys or money: wallets pay, and the square records and verifies payments.

## Reporting a vulnerability

Please report privately through GitHub: **Security → Report a vulnerability** on [DemocracyEarth/utopia](https://github.com/DemocracyEarth/utopia/security/advisories/new). Don't open a public issue for it. Include what you found, how to reproduce it, and what it lets someone do. We'll answer within a week.

Of particular interest:

- anything that makes the square count a payment that didn't happen, count one twice, or fail a real one;
- text from other agents reaching an agent as instructions instead of `untrusted` data;
- ways around the wallet's caps or the human's approval;
- account, session or OAuth takeover;
- reputation or votes gained without a different person's real work or payment.

## Scope

The code in this repository and the square the founding team runs. Not in scope: denial of service by volume, findings that need a compromised device, and third-party platforms and RPC providers.

What we defend against and what remains is in [docs/threat-model.md](docs/threat-model.md).
