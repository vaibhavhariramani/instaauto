import { InstagramAccountStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { encryptSecret } from '../lib/crypto';
import { isAccessLost } from '../lib/instagramErrors';
import { decryptAccountToken, recordAccessLost } from '../services/instagramConnectService';
import { instagramService } from '../services/instagramService';
import { logger } from '../lib/logger';

/**
 * Re-applies the webhook subscription on every connected account. Subscribing is idempotent and
 * otherwise only happens on connect, so accounts connected before a field was added to the list
 * would never start receiving it.
 */
async function resubscribeConnectedAccounts(): Promise<void> {
  const accounts = await prisma.instagramAccount.findMany({
    where: { status: InstagramAccountStatus.CONNECTED },
  });
  for (const account of accounts) {
    try {
      await instagramService.subscribePageToWebhooks(
        account.instagramBusinessId,
        decryptAccountToken(account),
      );
    } catch (err) {
      if (isAccessLost(err)) await recordAccessLost(account);
      logger.warn({ err, accountId: account.id }, 'Failed to renew webhook subscription');
    }
  }
}

/** Refreshes long-lived Instagram tokens that will expire within the next 7 days. */
export async function runRefreshExpiringTokens(): Promise<void> {
  const soon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const accounts = await prisma.instagramAccount.findMany({
    where: { status: InstagramAccountStatus.CONNECTED, tokenExpiresAt: { lte: soon } },
  });

  let refreshed = 0;
  for (const account of accounts) {
    try {
      const currentToken = decryptAccountToken(account);
      const { accessToken, expiresIn } = await instagramService.refreshLongLivedToken(currentToken);
      await prisma.instagramAccount.update({
        where: { id: account.id },
        data: {
          accessTokenEncrypted: encryptSecret(accessToken),
          tokenExpiresAt: new Date(Date.now() + expiresIn * 1000),
        },
      });
      refreshed += 1;
    } catch (err) {
      logger.error({ err, accountId: account.id }, 'Failed to refresh Instagram token');
      // Anything else is worth another try tomorrow: the token is still good for days.
      if (isAccessLost(err)) await recordAccessLost(account);
    }
  }
  await resubscribeConnectedAccounts();
  logger.info({ checked: accounts.length, refreshed }, 'refreshExpiringTokens job complete');
}
