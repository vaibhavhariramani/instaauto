# Contributing to InstaAuto

Thank you for helping! Bug reports, documentation fixes and features are all welcome.

## Before you start

- **Small fix?** Open a pull request straight away.
- **Bigger change?** [Open an issue](https://github.com/vaibhavhariramani/instaauto/issues/new/choose) first, so we can agree on the approach before you spend time on it.
- **Security problem?** Follow [SECURITY.md](SECURITY.md) instead of opening an issue.

InstaAuto only uses Instagram's official API. Scraping, browser automation and unofficial endpoints won't be merged, because they get people's accounts banned.

## Set up

You need Node.js 20 or newer and a Postgres database. The [README](README.md#-build-from-source) has the full steps. In short:

```bash
git clone https://github.com/vaibhavhariramani/instaauto.git && cd instaauto
npm run setup                                    # installs everything
cp apps/functions/.env.example apps/functions/.env   # then fill in the database and secrets
cp apps/web/.env.example apps/web/.env
npm run prisma:migrate && npm run prisma:seed
npm run dev
```

Mock mode is on by default, so you don't need an Instagram account or a Meta app. Use **Simulate** on any automation to send a pretend comment, story reply or DM through the real pipeline.

## Where things live

| Folder | What's in it |
| --- | --- |
| `apps/web` | React web app |
| `apps/functions` | Express API, database schema and scheduled jobs |
| `apps/mobile` | Expo app for iOS and Android |
| `packages/shared` | Validation schemas and types used by all three |

After changing `packages/shared`, run `npm run sync:shared` so the API picks it up.

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm run test
```

The tests that cover the DM pipeline need a local Postgres and are skipped without one. If you changed the mobile app, also run `npx tsc --noEmit` in `apps/mobile`, because CI doesn't.

A few things reviewers look for:

- **Tests** for new behaviour, next to the code as `*.test.ts`.
- **Migrations** that keep existing data. Create one with `npm run prisma:migrate`.
- **Additive API changes.** Mobile apps that are already installed keep calling older versions.
- **No secrets and no real people** in code, fixtures or screenshots.

Keep each pull request to one topic, and describe what changes for the person using the app.

## Updating the demo and the screenshots

Both come from the sample account in `apps/functions/src/demo/seedDemo.ts`:

```bash
docker compose up -d --build
node scripts/record-demo.mjs                          # data for the web demo
npx -y -p playwright node scripts/screenshots.mjs     # docs/screenshots
```

## Releasing (maintainers)

1. Move the "Unreleased" notes in [CHANGELOG.md](CHANGELOG.md) under the new version.
2. Push a tag, for example `git tag v1.2.0 && git push origin v1.2.0`.

The tag publishes a GitHub release with the Android APK and a Docker image on GHCR.

By contributing, you agree that your work is released under the [MIT License](LICENSE), and that you'll follow the [Code of Conduct](CODE_OF_CONDUCT.md).
