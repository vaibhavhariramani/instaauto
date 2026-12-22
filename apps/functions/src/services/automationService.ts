import { ANY_MEDIA_ID, type AutomationInput, type UpdateAutomationInput } from '@instaauto/shared';
import {
  InstagramAccountStatus,
  NotificationType,
  type Automation,
  type MatchType,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../middleware/errors';
import { notificationService } from './notificationService';
import { instagramService } from './instagramService';
import { decryptAccountToken } from './instagramConnectService';
import { assertCanCreateAutomation } from './entitlementService';
import { logger } from '../lib/logger';

// Per-account cooldown so rapid repeat list loads (switching tabs, pull-to-refresh)
// don't each fire a fresh round of Graph API calls - lives only for this instance's
// lifetime, which is fine, it's just a rate-limit/latency guard, not correctness.
const lastThumbnailRefreshAt = new Map<string, number>();
const THUMBNAIL_REFRESH_COOLDOWN_MS = 5 * 60_000;

export async function listAutomations(userId: string) {
  const automations = await prisma.automation.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });
  // Reel thumbnail URLs are signed CDN links that expire - they do need refreshing
  // eventually - but doing that against the live Graph API in the request path made
  // every single list load pay a multi-second network round trip per connected
  // account. Return what's already in the DB immediately and let the refresh
  // happen in the background; the next load picks up the freshened URLs.
  void refreshStaleThumbnails(automations);
  return automations;
}

/**
 * Instagram's `thumbnail_url` is a signed CDN URL that expires within hours/days, but
 * automations store a snapshot of it at creation time — so older automations end up with dead
 * thumbnails. Refresh from the live Graph API per connected account and persist the refreshed
 * URL; best-effort, since a failed refresh (rate limit, revoked token, etc.) should never break
 * the automations list itself.
 */
async function refreshStaleThumbnails(automations: Automation[]): Promise<Automation[]> {
  const accountIds = [...new Set(automations.map((a) => a.instagramAccountId))].filter((id) => {
    const last = lastThumbnailRefreshAt.get(id);
    return !last || Date.now() - last > THUMBNAIL_REFRESH_COOLDOWN_MS;
  });
  if (accountIds.length === 0) return automations;
  for (const id of accountIds) lastThumbnailRefreshAt.set(id, Date.now());

  const accounts = await prisma.instagramAccount.findMany({
    where: { id: { in: accountIds }, status: InstagramAccountStatus.CONNECTED },
  });

  const thumbnailByReelId = new Map<string, string>();
  await Promise.all(
    accounts.map(async (account) => {
      try {
        const token = decryptAccountToken(account);
        // One call covers Reel and post automations alike - getMedia returns every media type.
        const media = await instagramService.getMedia(account.instagramBusinessId, token);
        for (const item of media) {
          if (item.thumbnailUrl) thumbnailByReelId.set(item.id, item.thumbnailUrl);
        }
      } catch (err) {
        logger.warn(
          { err, accountId: account.id },
          'Failed to refresh reel thumbnails for account',
        );
      }
    }),
  );
  if (thumbnailByReelId.size === 0) return automations;

  const updates: Promise<unknown>[] = [];
  const refreshed = automations.map((a) => {
    const fresh = thumbnailByReelId.get(a.reelId);
    if (!fresh || fresh === a.reelThumbnailUrl) return a;
    updates.push(
      prisma.automation
        .update({ where: { id: a.id }, data: { reelThumbnailUrl: fresh } })
        .catch(() => undefined),
    );
    return { ...a, reelThumbnailUrl: fresh };
  });
  if (updates.length > 0) await Promise.all(updates);

  return refreshed;
}

export async function getAutomation(userId: string, id: string) {
  const automation = await prisma.automation.findFirst({ where: { id, userId } });
  if (!automation) throw ApiError.notFound('Automation not found');
  return automation;
}

/** Account-wide automations have no single post, so any leftover selection is cleared. */
function normalizeTarget<T extends UpdateAutomationInput>(input: T): T {
  if (input.postType !== 'ANY') return input;
  return {
    ...input,
    reelId: ANY_MEDIA_ID,
    reelThumbnailUrl: null,
    reelPermalink: null,
    reelCaption: null,
  };
}

async function assertOwnsAccount(userId: string, instagramAccountId: string): Promise<void> {
  const account = await prisma.instagramAccount.findFirst({
    where: { id: instagramAccountId, userId, status: InstagramAccountStatus.CONNECTED },
  });
  if (!account) throw ApiError.badRequest('Select a connected Instagram account');
}

async function assertOwnsTemplate(userId: string, templateId: string): Promise<void> {
  const template = await prisma.template.findFirst({ where: { id: templateId, userId } });
  if (!template) throw ApiError.badRequest('Template not found');
}

export async function createAutomation(userId: string, rawInput: AutomationInput) {
  const input = normalizeTarget(rawInput);
  await assertOwnsAccount(userId, input.instagramAccountId);
  if (input.templateId) await assertOwnsTemplate(userId, input.templateId);
  // Only paused/inactive automations are exempt - they don't consume the "active automations" quota.
  if (input.isActive) await assertCanCreateAutomation(userId);

  const automation = await prisma.automation.create({
    data: {
      userId,
      instagramAccountId: input.instagramAccountId,
      name: input.name,
      postType: input.postType,
      reelId: input.reelId,
      reelThumbnailUrl: input.reelThumbnailUrl,
      reelPermalink: input.reelPermalink,
      reelCaption: input.reelCaption,
      triggerKeywords: input.triggerKeywords,
      matchType: input.matchType as MatchType,
      replyMessage: input.replyMessage,
      templateId: input.templateId || null,
      publicReplyEnabled: input.publicReplyEnabled,
      publicReplyMessages: input.publicReplyEnabled ? input.publicReplyMessages : [],
      requireFollowBeforeCta: input.requireFollowBeforeCta,
      followGateMessage: input.requireFollowBeforeCta ? input.followGateMessage : null,
      followButtonLabel: input.requireFollowBeforeCta ? input.followButtonLabel || null : null,
      sendCtaIfNeverFollows: input.sendCtaIfNeverFollows,
      openingButtonLabel: input.openingButtonLabel || null,
      ctaLinkButtons: input.ctaLinkButtons,
      trackLinkClicks: input.trackLinkClicks,
      dmOncePerUser: input.dmOncePerUser,
      ignoreCreatorComments: input.ignoreCreatorComments,
      isActive: input.isActive,
    },
  });

  if (input.templateId) {
    await prisma.template
      .update({
        where: { id: input.templateId },
        data: { usageCount: { increment: 1 } },
      })
      .catch(() => undefined);
  }

  if (automation.isActive) {
    await notificationService.create(
      userId,
      NotificationType.AUTOMATION_STARTED,
      'Automation activated',
      `"${automation.name}" is now live and watching for comments.`,
    );
  }

  return automation;
}

export async function updateAutomation(userId: string, id: string, input: UpdateAutomationInput) {
  const existing = await getAutomation(userId, id);
  // Both ids come straight from the request body. Without these checks, pointing an automation at
  // someone else's account would send DMs from it with their token.
  if (input.instagramAccountId && input.instagramAccountId !== existing.instagramAccountId) {
    await assertOwnsAccount(userId, input.instagramAccountId);
  }
  if (input.templateId && input.templateId !== existing.templateId) {
    await assertOwnsTemplate(userId, input.templateId);
  }
  // Reactivating a paused automation consumes quota the same as creating a new one - toggling
  // isActive true->true or leaving it unset isn't a reactivation, so only check on the transition.
  if (input.isActive && !existing.isActive) await assertCanCreateAutomation(userId);
  const automation = await prisma.automation.update({
    where: { id },
    data: normalizeTarget(input) as Prisma.AutomationUpdateInput,
  });
  return automation;
}

export async function deleteAutomation(userId: string, id: string): Promise<void> {
  await getAutomation(userId, id);
  await prisma.automation.delete({ where: { id } });
}

/** Copies are created paused, so they never use up plan quota or fire before being edited. */
export async function duplicateAutomation(userId: string, id: string) {
  const original = await getAutomation(userId, id);
  return prisma.automation.create({
    data: {
      ...original,
      // undefined lets Prisma fill in fresh values.
      id: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      ctaLinkButtons: original.ctaLinkButtons as Prisma.InputJsonValue,
      name: `${original.name.slice(0, 113)} (Copy)`,
      isActive: false,
      totalTriggers: 0,
      totalDMsSent: 0,
      totalLinkClicks: 0,
    },
  });
}
