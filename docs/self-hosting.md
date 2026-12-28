# Self-hosting guide

How to run your own InstaAuto with real Instagram accounts. To try it with sample data first, use the [Docker one-liner](../README.md#-docker-one-liner).

- [Docker](#docker)
- [Connect real Instagram accounts](#connect-real-instagram-accounts)
- [Settings](#settings)
- [Stripe billing](#stripe-billing-optional)
- [Deploy to Firebase](#deploy-to-firebase)

## Docker

`docker-compose.yml` starts the app and a Postgres database. Put your settings in a `.env` file next to it:

```bash
PORT=8080
FRONTEND_URL=https://insta.example.com
COOKIE_SECURE=true
INSTAGRAM_MOCK_MODE=false
SEED_DEMO=false
META_APP_ID=...
META_APP_SECRET=...
META_VERIFY_TOKEN=...
META_REDIRECT_URI=https://insta.example.com/api/instagram/oauth/callback
```

Then run `docker compose up -d`. A few things to know:

- **HTTPS is required.** Meta only sends webhooks to HTTPS addresses, so put a reverse proxy such as Caddy or nginx in front. The app listens on `127.0.0.1:8080`.
- **Start with an empty database.** If you tried the sample account first, run `docker compose down -v` before going live. That deletes everything in it. The sample account's password is public.
- **Back up both volumes.** `db-data` holds your data and `app-data` holds the generated secrets. Without the secrets, connected accounts can't be read.
- **Google sign-in and hiding "Simulate"** are decided when the image is built. Build your own with `docker build --build-arg VITE_GOOGLE_CLIENT_ID=... --build-arg VITE_INSTAGRAM_MOCK_MODE=false -t instaauto .` and pass the same ID as `GOOGLE_CLIENT_ID`. Email and password sign-in always works.
- **No plan limits.** `SELF_HOSTED=true` is the default here, so every account gets all features without billing.
- **Update** with `docker compose pull && docker compose up -d`. Database migrations run on start.

## Connect real Instagram accounts

1. Create a [Meta App](https://developers.facebook.com/apps) with the **Instagram** product (API
   with Instagram Login) and **Webhooks** added.
2. Add scopes: `instagram_business_basic`, `instagram_business_manage_comments`,
   `instagram_business_manage_messages`.
3. Submit for **App Review** for the above permissions (required for anything beyond your own
   test accounts).
4. Set a webhook subscription (`comments`, `messages` and `messaging_postbacks` fields; the last one
   delivers button taps, which every multi-step flow depends on; story replies and mentions arrive
   through `messages`) pointing at
   `https://<your-domain>/api/webhooks/instagram`, with a `META_VERIFY_TOKEN` of your choosing.
5. Set these for the server (`apps/functions/.env`, or the `.env` next to `docker-compose.yml`):
   ```
   INSTAGRAM_MOCK_MODE=false
   META_APP_ID=...
   META_APP_SECRET=...
   META_VERIFY_TOKEN=...
   META_REDIRECT_URI=https://<your-domain>/api/instagram/oauth/callback
   ```
   And set `VITE_INSTAGRAM_MOCK_MODE=false` in `apps/web/.env` too — the two flags are independent
   and both must be `false` together, or the frontend's mock-only "Simulate comment" affordance can
   still appear even though the backend is live.
6. Connect an Instagram **Professional** account via Instagram Login from the app's Instagram
   settings page.

## Stripe billing (optional)

1. Create products/prices in Stripe for each plan tier (Starter/Pro/Business × monthly/yearly).
2. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and the six `STRIPE_PRICE_*` env vars.
3. Point a Stripe webhook at `https://<your-domain>/api/webhooks/stripe` listening for
   `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`.

Until these are set, billing routes respond `503` with a clear message instead of crashing.

## Settings

**Backend — `apps/functions/.env`** (see `apps/functions/.env.example` for inline setup notes):

| Variable | Required | Description |
|---|---:|---|
| `NODE_ENV` | ✅ | `development` locally, `production` when deployed |
| `PORT` | ✅ | API port (default `4000`) |
| `FRONTEND_URL` | ✅ | Origin allowed by CORS (e.g. `http://localhost:5173`) |
| `COOKIE_DOMAIN` | Optional | Domain scope for auth cookies in production |
| `SELF_HOSTED` | Optional | `true` gives every account the Business plan, without billing |
| `COOKIE_SECURE` | Optional | Defaults to `true` in production. Set to `false` only when serving over plain HTTP |
| `DATABASE_URL` | ✅ | Pooled Postgres connection string (Neon/Supabase) |
| `DIRECT_URL` | ✅ | Direct (non-pooled) Postgres connection, used only by `prisma migrate` |
| `JWT_ACCESS_SECRET` | ✅ | Random secret for signing access tokens — generate with the command above |
| `JWT_REFRESH_SECRET` | ✅ | Random secret for signing refresh tokens |
| `ENCRYPTION_KEY` | ✅ | 32-byte hex key used for AES-256-GCM encryption of stored Instagram tokens |
| `GOOGLE_CLIENT_ID` | ✅ | Google OAuth Client ID (server-side verification) |
| `INSTAGRAM_MOCK_MODE` | ✅ | `true` to demo the full pipeline without a reviewed Meta App; `false` for real Instagram |
| `META_APP_ID` | Required for real IG | Instagram app ID from Meta Developer Console |
| `META_APP_SECRET` | Required for real IG | Instagram app secret for token exchange |
| `META_VERIFY_TOKEN` | Required for real IG | Any string you choose; must match the webhook subscription form |
| `META_REDIRECT_URI` | Required for real IG | OAuth redirect URI, must match Meta app settings exactly |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | Optional | Turn on AI coverage and Conversation. Any OpenAI-compatible chat-completions endpoint works |
| `STRIPE_SECRET_KEY` | Optional | Enables billing; routes return `503` until set |
| `STRIPE_WEBHOOK_SECRET` | Optional | Verifies incoming Stripe webhook signatures |
| `STRIPE_PRICE_*` (6 vars) | Optional | Price IDs for Starter/Pro/Business × monthly/yearly |

**Frontend — `apps/web/.env`** (see `apps/web/.env.example`):

| Variable | Required | Description |
|---|---:|---|
| `VITE_GOOGLE_CLIENT_ID` | ✅ | Same Google OAuth Client ID as the backend |
| `VITE_API_URL` | Optional | Override the API base URL; defaults to same-origin `/api` |
| `VITE_INSTAGRAM_MOCK_MODE` | ✅ | Must match the backend's `INSTAGRAM_MOCK_MODE` — controls the "Simulate comment" demo affordance |

**Security note:** never expose `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `META_APP_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, or `DATABASE_URL` in client-side code or commit them anywhere — they belong only in `.env` files (gitignored) or your host's secret manager.

## Deploy to Firebase

```bash
npm install -g firebase-tools
firebase login
firebase use --add          # select/create your Firebase project, update .firebaserc
```

Set production secrets on the Functions runtime (2nd-gen functions read `.env` files per
codebase, or use `firebase functions:secrets:set` for sensitive values):

```bash
firebase functions:secrets:set JWT_ACCESS_SECRET
firebase functions:secrets:set JWT_REFRESH_SECRET
firebase functions:secrets:set ENCRYPTION_KEY
firebase functions:secrets:set DATABASE_URL
# ...repeat for GOOGLE_CLIENT_ID, META_*, STRIPE_* as needed
```

Then build and deploy:

```bash
npm run build
firebase deploy --only hosting,functions
```

`firebase.json` rewrites `/api/**` to the `api` function and serves the SPA for everything else,
so frontend and backend share one domain in production — no CORS configuration needed.

**Database**: Cloud Functions are stateless/serverless, so point `DATABASE_URL` at a
connection-pooled managed Postgres (e.g. [Neon](https://neon.tech) or
[Supabase](https://supabase.com)) rather than a self-managed instance — the same one you set up
for local dev works fine, or create a separate production database. Run
`npm run prisma:deploy -w apps/functions` against production before your first deploy.
