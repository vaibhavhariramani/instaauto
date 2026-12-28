# Changelog

Notable changes to InstaAuto. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [1.1.0] - 2026-12-22

### Added

- Automations that answer every story reply or one story, story mentions, and keywords in DMs.
- Comment automations for photos, carousels, everything you publish, or just your next post.
- Steps before the link: an opening message, a follow request, and questions for an email or phone number.
- One follow-up when nobody taps the link.
- Leads tab, link click counts, CSV export and one-click duplicate.
- Optional AI coverage and Conversation, with any OpenAI-compatible provider.
- Mobile app: automations for photos and carousels, and a filter by type.
- Docker image and Compose file, with a sample account.
- Web demo that runs entirely in the browser.
- Android APK attached to every release.

### Changed

- New automation editor with a live phone preview, and a new look across the web app.
- Moved to version 25.0 of Instagram's API.
- `npm run prisma:seed` creates one complete sample account and does nothing if it already exists.

### Fixed

- When two automations matched the same comment, only one of them could answer. The best match now wins.
- Retried DMs kept their text but lost their buttons.
- Some DMs weren't counted towards the plan's monthly limit.

### Security

- An automation can only use an Instagram account that belongs to the same user.
- Login and Instagram access tokens no longer appear in server logs.

## 1.0.0

First version: keyword automations on Reels, follow-gated DMs, inbox, templates, analytics, billing, and the web and mobile apps.

[Unreleased]: https://github.com/vaibhavhariramani/instaauto/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/vaibhavhariramani/instaauto/releases/tag/v1.1.0
