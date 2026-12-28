# syntax=docker/dockerfile:1

FROM node:24-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# The API installs @instaauto/shared from a packed tarball, so that is built first, on its own.
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
RUN cd packages/shared && npm install --no-audit --no-fund --no-package-lock && npm run build \
  && npm pack --pack-destination /tmp && rm -rf node_modules

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/functions/package.json apps/functions/
COPY apps/functions/prisma apps/functions/prisma
# The mobile app is not a workspace here: its dependencies are large and the server needs none.
RUN mv /tmp/instaauto-shared-*.tgz apps/functions/ \
  && npm pkg set --json 'workspaces=["apps/web","apps/functions","packages/shared"]' \
  && npm install --no-audit --no-fund --ignore-scripts \
  && npm run prisma:generate -w apps/functions

COPY apps/web apps/web
COPY apps/functions apps/functions

# Baked into the web app at build time. See apps/web/.env.example.
ARG VITE_GOOGLE_CLIENT_ID=
ARG VITE_INSTAGRAM_MOCK_MODE=true
RUN npm run build -w apps/web && npm run build -w apps/functions \
  && find apps/web/dist -name '*.map' -delete \
  && npm pkg set --json 'workspaces=["apps/functions","packages/shared"]' \
  && npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
  && npm run prisma:generate -w apps/functions

FROM node:24-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
  && mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=8080 WEB_DIST=/app/apps/web/dist

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared packages/shared
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/apps/functions apps/functions
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh

USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["sh", "/usr/local/bin/entrypoint.sh"]
