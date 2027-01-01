import jwt from 'jsonwebtoken';
import { IG_OAUTH_AUTHORIZE_URL } from '@instaauto/shared';
import { config, metaConfigured } from '../config/env';
import { prisma } from '../lib/prisma';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import { instagramService } from './instagramService';
import { notificationService } from './notificationService';
import { assertCanConnectInstagramAccount } from './entitlementService';
import { ApiError } from '../middleware/errors';
import { InstagramAccountStatus, MessageStatus, NotificationType } from '@prisma/client';
import type { InstagramAccount } from '@prisma/client';

// Scopes for the Instagram API with Instagram Login (direct business login, no Facebook Page).
const OAUTH_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_comments',
  'instagram_business_manage_messages',
].join(',');

export type OAuthReturnTo = 'onboarding' | 'settings';
// Which client initiated the connect flow - determines whether the callback redirects to the
// web app or straight into the native app via its custom URL scheme.
export type ConnectPlatform = 'web' | 'mobile';

export function getAuthorizationUrl(
  userId: string,
  returnTo: OAuthReturnTo = 'onboarding',
  platform: ConnectPlatform = 'web',
): string {
  if (!metaConfigured) {
    throw ApiError.serviceUnavailable(
      'Meta App is not configured on this server. Enable INSTAGRAM_MOCK_MODE for demo purposes, or set META_APP_ID/META_APP_SECRET.',
    );
  }
  const state = jwt.sign({ userId, returnTo, platform }, config.JWT_ACCESS_SECRET, {
    expiresIn: '10m',
  });
  const params = new URLSearchParams({
    client_id: config.META_APP_ID!,
    redirect_uri: config.META_REDIRECT_URI!,
    state,
    scope: OAUTH_SCOPES,
    response_type: 'code',
  });
  return `${IG_OAUTH_AUTHORIZE_URL}?${params.toString()}`;
}

export function verifyOAuthState(state: string): {
  userId: string;
  returnTo: OAuthReturnTo;
  platform: ConnectPlatform;
} {
  try {
    const payload = jwt.verify(state, config.JWT_ACCESS_SECRET) as {
      userId: string;
      returnTo?: OAuthReturnTo;
      platform?: ConnectPlatform;
    };
    return {
      userId: payload.userId,
      returnTo: payload.returnTo ?? 'onboarding',
      platform: payload.platform ?? 'web',
    };
  } catch {
    throw ApiError.badRequest('Invalid or expired OAuth state parameter');
  }
}

async function persistConnectedAccount(
  userId: string,
  igUserId: string,
  facebookPageId: string,
  accessToken: string,
  expiresInSeconds: number,
  profile: {
    username: string;
    name: string;
    profilePictureUrl: string | null;
    followersCount: number;
  },
): Promise<InstagramAccount> {
  return prisma.instagramAccount.upsert({
    where: { instagramBusinessId: igUserId },
    create: {
      userId,
      instagramBusinessId: igUserId,
      facebookPageId,
      username: profile.username,
      name: profile.name,
      profilePictureUrl: profile.profilePictureUrl,
      followersCount: profile.followersCount,
      accessTokenEncrypted: encryptSecret(accessToken),
      tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      status: InstagramAccountStatus.CONNECTED,
    },
    update: {
      // Reassign ownership to whoever just completed OAuth for this Instagram business account —
      // without this, reconnecting an account that was ever linked to a different InstaAuto user
      // (e.g. during earlier testing) silently updates that old row while staying invisible to
      // the current user's account list, even though the backend reports success.
      userId,
      username: profile.username,
      name: profile.name,
      profilePictureUrl: profile.profilePictureUrl,
      followersCount: profile.followersCount,
      accessTokenEncrypted: encryptSecret(accessToken),
      tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      status: InstagramAccountStatus.CONNECTED,
      disconnectedAt: null,
      accessLostAt: null,
      lastSyncedAt: new Date(),
    },
  });
}

export async function handleOAuthCallback(code: string, state: string): Promise<InstagramAccount> {
  const { userId } = verifyOAuthState(state);

  const shortLived = await instagramService.exchangeCodeForToken(code, config.META_REDIRECT_URI!);
  if (!shortLived.igUserId) {
    throw ApiError.badRequest('Instagram did not return a business account id for this login.');
  }
  const longLived = await instagramService.getLongLivedToken(shortLived.accessToken);

  // getInstagramProfile self-corrects to the id Instagram actually uses in webhook payloads,
  // which can differ from the id returned by the token exchange above — always trust this one.
  const profile = await instagramService.getInstagramProfile(
    shortLived.igUserId,
    longLived.accessToken,
  );
  const igUserId = profile.igUserId;

  // Only a genuinely new connection (or one being reassigned from a different/disconnected owner)
  // counts against the plan's account limit - refreshing a token on an account this user already
  // has CONNECTED must never be blocked or double-counted.
  const existingAccount = await prisma.instagramAccount.findUnique({
    where: { instagramBusinessId: igUserId },
  });
  const isNewForThisUser =
    !existingAccount ||
    existingAccount.userId !== userId ||
    existingAccount.status !== InstagramAccountStatus.CONNECTED;
  if (isNewForThisUser) await assertCanConnectInstagramAccount(userId);

  await instagramService.subscribePageToWebhooks(igUserId, longLived.accessToken);

  const account = await persistConnectedAccount(
    userId,
    igUserId,
    igUserId, // no Facebook Page under direct Instagram Login; store the IG id as its own reference
    longLived.accessToken,
    longLived.expiresIn,
    {
      username: profile.username,
      name: profile.name,
      profilePictureUrl: profile.profilePictureUrl,
      followersCount: profile.followersCount,
    },
  );

  await resumeWaitingMessages(account.id);

  await notificationService.create(
    userId,
    NotificationType.AUTOMATION_STARTED,
    'Instagram connected',
    `@${profile.username} is now connected and ready for automations.`,
  );

  return account;
}

/**
 * Notes that Instagram rejected the account's token, and tells the owner once. The account stays
 * CONNECTED so comments are still matched and their replies wait for the reconnect.
 */
export async function recordAccessLost(
  account: Pick<InstagramAccount, 'id' | 'userId' | 'username'>,
): Promise<void> {
  const { count } = await prisma.instagramAccount.updateMany({
    where: { id: account.id, accessLostAt: null },
    data: { accessLostAt: new Date() },
  });
  if (count === 0) return;
  await notificationService.create(
    account.userId,
    NotificationType.INSTAGRAM_DISCONNECTED,
    'Reconnect Instagram',
    `Instagram cancelled access to @${account.username}, so replies and DMs can't be sent. Reconnect it on the Instagram page and the waiting ones go out.`,
  );
}

// Instagram accepts a DM in reply to a comment for 7 days.
const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Hands messages that were waiting for a reconnect to the next run of the retry job. */
export async function resumeWaitingMessages(instagramAccountId: string): Promise<void> {
  const waiting = { instagramAccountId, status: MessageStatus.RETRYING, nextRetryAt: null };
  const oldest = new Date(Date.now() - PRIVATE_REPLY_WINDOW_MS);
  await prisma.message.updateMany({
    where: { ...waiting, createdAt: { lt: oldest } },
    data: {
      status: MessageStatus.FAILED,
      errorMessage: 'Instagram was reconnected more than 7 days after the comment',
    },
  });
  await prisma.message.updateMany({
    where: { ...waiting, createdAt: { gte: oldest } },
    data: { nextRetryAt: new Date() },
  });
}

export async function connectMockAccount(userId: string): Promise<InstagramAccount> {
  // Deterministic per user — instagramBusinessId is globally unique, so a random id here would
  // both create a fresh duplicate row on every click and risk two different users' mock connects
  // colliding onto the same row (persistConnectedAccount's upsert never reassigns userId).
  const igUserId = `mock-ig-${userId}`;
  const profile = await instagramService.getInstagramProfile(igUserId, 'mock-token');
  const longLived = await instagramService.getLongLivedToken('mock-short');

  return persistConnectedAccount(
    userId,
    igUserId,
    'mock-fb-page-100000000000000',
    longLived.accessToken,
    longLived.expiresIn,
    profile,
  );
}

export async function disconnectAccount(userId: string, accountId: string): Promise<void> {
  const account = await prisma.instagramAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) throw ApiError.notFound('Instagram account not found');

  await prisma.instagramAccount.update({
    where: { id: accountId },
    data: { status: InstagramAccountStatus.DISCONNECTED, disconnectedAt: new Date() },
  });
  await prisma.automation.updateMany({
    where: { instagramAccountId: accountId },
    data: { isActive: false },
  });

  await notificationService.create(
    userId,
    NotificationType.INSTAGRAM_DISCONNECTED,
    'Instagram disconnected',
    `@${account.username} was disconnected. Related automations were paused.`,
  );
}

export async function listAccounts(userId: string) {
  return prisma.instagramAccount.findMany({
    where: { userId, status: InstagramAccountStatus.CONNECTED },
    orderBy: { connectedAt: 'desc' },
  });
}

export function decryptAccountToken(account: InstagramAccount): string {
  return decryptSecret(account.accessTokenEncrypted);
}
