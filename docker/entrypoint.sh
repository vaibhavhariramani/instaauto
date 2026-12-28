#!/bin/sh
# Creates the app's secrets on first start, applies database migrations, then starts the server.
set -eu

SECRETS=/data/secrets.env
random_hex() { node -e "console.log(require('crypto').randomBytes($1).toString('hex'))"; }

if [ ! -s "$SECRETS" ]; then
  umask 077
  {
    echo "SAVED_JWT_ACCESS_SECRET=$(random_hex 48)"
    echo "SAVED_JWT_REFRESH_SECRET=$(random_hex 48)"
    echo "SAVED_ENCRYPTION_KEY=$(random_hex 32)"
  } > "$SECRETS"
  echo "Created new secrets in $SECRETS. Keep this volume: connected accounts can't be read without it."
fi
. "$SECRETS"

# Values passed to the container win over the saved ones.
export JWT_ACCESS_SECRET="${JWT_ACCESS_SECRET:-$SAVED_JWT_ACCESS_SECRET}"
export JWT_REFRESH_SECRET="${JWT_REFRESH_SECRET:-$SAVED_JWT_REFRESH_SECRET}"
export ENCRYPTION_KEY="${ENCRYPTION_KEY:-$SAVED_ENCRYPTION_KEY}"
export DIRECT_URL="${DIRECT_URL:-${DATABASE_URL:?Set DATABASE_URL to a Postgres connection string}}"
export GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-not-configured}"

cd /app/apps/functions
npx --no-install prisma migrate deploy
exec node lib/server.js
