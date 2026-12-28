import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApp } from './app';
import { config } from './config/env';
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemo } from './demo/seedDemo';
import { runRefreshExpiringTokens } from './jobs/refreshExpiringTokens.job';
import { runResolveStaleFollowGates } from './jobs/resolveStaleFollowGates.job';
import { runRetryFailedMessages } from './jobs/retryFailedMessages.job';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';

/**
 * Single-process entry point for self-hosting (see the Dockerfile). Does the three jobs Firebase
 * does in the hosted version: serves the web app, serves the API, and runs the scheduled work.
 */
const MINUTE = 60_000;

function every(ms: number, name: string, job: () => Promise<void>): void {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    job()
      .catch((err) => logger.error({ err }, `${name} failed`))
      .finally(() => {
        running = false;
      });
  }, ms);
}

async function main() {
  if (process.env.SEED_DEMO === 'true') {
    if (!config.INSTAGRAM_MOCK_MODE) {
      // The demo password is public, so it must never open a door into a real installation.
      throw new Error('SEED_DEMO only works together with INSTAGRAM_MOCK_MODE=true.');
    }
    await seedDemo(prisma);
    logger.info(`Demo account ready: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  }

  const api = createApp();
  const server = express();
  server.set('trust proxy', 1);
  server.disable('x-powered-by');
  server.use((req, res, next) =>
    /^\/(api|health)(\/|$)/.test(req.path) ? api(req, res, next) : next(),
  );

  const webDist = path.resolve(process.env.WEB_DIST ?? path.join(__dirname, '../../web/dist'));
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    server.use(
      '/assets',
      express.static(path.join(webDist, 'assets'), { immutable: true, maxAge: '1y' }),
    );
    server.use(express.static(webDist));
    server.get('*', (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  } else {
    logger.warn(`No web build found in ${webDist}, serving the API only`);
  }

  every(5 * MINUTE, 'retryFailedMessages', runRetryFailedMessages);
  every(60 * MINUTE, 'resolveStaleFollowGates', runResolveStaleFollowGates);
  every(24 * 60 * MINUTE, 'refreshExpiringTokens', runRefreshExpiringTokens);

  const listener = server.listen(config.PORT, () => {
    logger.info(`InstaAuto is running on ${config.FRONTEND_URL}`);
  });
  const stop = () => {
    listener.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  logger.error({ err }, 'InstaAuto could not start');
  process.exit(1);
});
