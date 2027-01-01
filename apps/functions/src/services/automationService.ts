import {
  ANY_MEDIA_ID,
  NEXT_MEDIA_ID,
  type AutomationCapabilitiesDto,
  type AutomationInput,
  type AutomationInsightsDto,
  type UpdateAutomationInput,
} from '@instaauto/shared';
import {
  InstagramAccountStatus,
  NotificationType,
  type Automation,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../middleware/errors';
import { notificationService } from './notificationService';
import { instagramService } from './instagramService';
import { decryptAccountToken } from './instagramConnectService';
import {
  assertCanCreateAutomation,
  dmUsageThisPeriod,
  getEffectivePlan,
  getEffectiveTier,
} from './entitlementService';
import { aiConfigured } from '../config/env';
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

/** Only comment and story-reply automations can be tied to one post; the rest cover everything. */
function targetFor(automation: Pick<Automation, 'triggerType' | 'postType'>) {
  const { triggerType, postType } = automation;
  const noPost = { reelThumbnailUrl: null, reelPermalink: null, reelCaption: null };
  if (triggerType === 'COMMENT' && postType === 'NEXT') {
    return { postType, reelId: NEXT_MEDIA_ID, ...noPost };
  }
  const isSpecific =
    triggerType === 'COMMENT'
      ? postType !== 'ANY' && postType !== 'STORY'
      : triggerType === 'STORY_REPLY' && postType === 'STORY';
  return isSpecific ? {} : { postType: 'ANY' as const, reelId: ANY_MEDIA_ID, ...noPost };
}

/** Checked on the merged automation, so it also holds after a partial update. */
function assertHasTrigger(automation: Pick<Automation, 'triggerOnAny' | 'triggerKeywords'>): void {
  if (!automation.triggerOnAny && automation.triggerKeywords.length === 0) {
    throw ApiError.badRequest('Add at least one trigger keyword');
  }
}

async function assertCanUseConversation(userId: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (getEffectivePlan(user) === 'STARTER') {
    throw ApiError.forbidden('Conversation is included in the Pro plan. Upgrade to turn it on.');
  }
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

export async function createAutomation(userId: string, input: AutomationInput) {
  assertHasTrigger(input);
  await assertOwnsAccount(userId, input.instagramAccountId);
  if (input.templateId) await assertOwnsTemplate(userId, input.templateId);
  // Only paused/inactive automations are exempt - they don't consume the "active automations" quota.
  if (input.isActive) await assertCanCreateAutomation(userId);
  if (input.conversationEnabled) await assertCanUseConversation(userId);

  const automation = await prisma.automation.create({
    data: {
      ...input,
      ...targetFor(input),
      userId,
      templateId: input.templateId || null,
      publicReplyMessages: input.publicReplyEnabled ? input.publicReplyMessages : [],
      followButtonLabel: input.requireFollowBeforeCta ? input.followButtonLabel || null : null,
      openingButtonLabel: input.openingButtonLabel || null,
      // The follow-up can only tell who didn't tap if clicks are counted.
      trackLinkClicks: input.trackLinkClicks || input.followUpEnabled,
      nextPostSince: input.postType === 'NEXT' ? new Date() : null,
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
      `"${automation.name}" is now live.`,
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
  if (input.conversationEnabled && !existing.conversationEnabled) {
    await assertCanUseConversation(userId);
  }
  const merged = { ...existing, ...input };
  assertHasTrigger(merged);
  const startsWaitingForNextPost =
    merged.postType === 'NEXT' &&
    (existing.postType !== 'NEXT' || (merged.isActive && !existing.isActive));

  return prisma.automation.update({
    where: { id },
    data: {
      ...input,
      ...targetFor(merged),
      ...(merged.followUpEnabled ? { trackLinkClicks: true } : {}),
      ...(startsWaitingForNextPost ? { nextPostSince: new Date() } : {}),
    } as Prisma.AutomationUpdateInput,
  });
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

export async function getCapabilities(userId: string): Promise<AutomationCapabilitiesDto> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return {
    aiAvailable: aiConfigured,
    conversationIncluded: getEffectivePlan(user) !== 'STARTER',
  };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** What the editor's Stats and Deliverability tabs show. */
export async function getInsights(userId: string, id: string): Promise<AutomationInsightsDto> {
  const automation = await getAutomation(userId, id);
  const lastWeek = { automationId: id, createdAt: { gte: new Date(Date.now() - WEEK_MS) } };
  const [user, account, people, leads, waiting, sent, failed, lastFailure] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.instagramAccount.findUniqueOrThrow({ where: { id: automation.instagramAccountId } }),
    prisma.message.groupBy({
      by: ['recipientIgUserId'],
      where: { automationId: id, status: 'SENT' },
    }),
    prisma.lead.count({ where: { automationId: id } }),
    prisma.followGateState.count({ where: { automationId: id } }),
    prisma.message.count({ where: { ...lastWeek, status: 'SENT' } }),
    prisma.message.count({ where: { ...lastWeek, status: 'FAILED' } }),
    prisma.message.findFirst({
      where: { ...lastWeek, errorMessage: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { errorMessage: true },
    }),
  ]);
  return {
    triggers: automation.totalTriggers,
    dmsSent: automation.totalDMsSent,
    peopleReached: people.length,
    linkClicks: automation.totalLinkClicks,
    leads,
    waiting,
    accountConnected: account.status === InstagramAccountStatus.CONNECTED && !account.accessLostAt,
    tokenExpiresAt: account.tokenExpiresAt?.toISOString() ?? null,
    sentLast7Days: sent,
    failedLast7Days: failed,
    lastError: lastFailure?.errorMessage ?? null,
    dmsUsedThisPeriod: await dmUsageThisPeriod(user),
    dmLimit: getEffectiveTier(user).dmLimitPerMonth,
  };
}
