# Security policy

## Reporting a problem

Please report security problems privately through [GitHub's advisory form](https://github.com/vaibhavhariramani/instaauto/security/advisories/new), not in a public issue.

Include what an attacker could do, the steps to reproduce it, and the version or commit you tested. Please test only against your own installation and your own Instagram account.

You'll get a reply as soon as a maintainer has looked at it. Please give us a reasonable amount of time to release a fix before you share details publicly. We're happy to credit you in the release notes.

## Supported versions

Fixes go into the latest release and `main`. Older releases aren't patched, so please keep your installation up to date.

## How InstaAuto protects data

- Instagram access tokens are encrypted with AES-256-GCM before they're stored.
- Passwords are hashed with bcrypt. Sessions use short-lived tokens with refresh tokens that rotate and can be revoked.
- Every webhook from Meta and Stripe is checked against its signature before it's read.
- Input is validated on every endpoint that changes data, and requests are rate limited.
- Authorization headers, cookies and access tokens are removed from the logs.

## If you host it yourself

- Keep `ENCRYPTION_KEY`, the JWT secrets and `META_APP_SECRET` out of Git, and back up the first one. Without it, stored Instagram connections can't be read.
- With Docker, generated secrets live in the `app-data` volume. Treat that volume as a secret.
- Serve the app over HTTPS and set `COOKIE_SECURE=true`.
- Turn off mock mode **and** the sample account (`SEED_DEMO=false`) before you connect a real account. The sample account's password is public.
