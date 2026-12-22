import { ANY_MEDIA_ID } from '@instaauto/shared';
import { NotificationType, Prisma, type Automation, type Comment } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { matchKeyword } from './automationMatcher';
import { sendAutomationReply } from './dmService';
import { bumpDailyCounters } from './analyticsRollup';
import { notificationService } from './notificationService';
import { logger } from '../lib/logger';

export interface CommentEvent {
  instagramAccountId: string; // internal InstagramAccount.id
  reelId: string; // Instagram media id
  instagramCommentId: string;
  commenterIgUserId: string;
  commenterUsername: string;
  text: string;
  isReply?: boolean; // a reply under another comment, rather than a top-level comment
}

/**
 * Core automation pipeline: takes one inbound comment event (from a real Meta webhook or the
 * mock simulate-comment endpoint) and applies matching, dedupe, ignore-creator, and DM dispatch.
 */
export async function processCommentEvent(event: CommentEvent): Promise<void> {
  const existing = await prisma.comment.findUnique({
    where: { instagramCommentId: event.instagramCommentId },
  });
  if (existing) {
    logger.info(
      { instagramCommentId: event.instagramCommentId },
      'Comment already processed, skipping',
    );
    return;
  }

  const account = await prisma.instagramAccount.findUnique({
    where: { id: event.instagramAccountId },
  });
  if (!account || account.status !== 'CONNECTED') {
    logger.warn({ event }, 'No connected Instagram account for comment event');
    return;
  }

  const candidates = await prisma.automation.findMany({
    where: {
      instagramAccountId: account.id,
      reelId: { in: [event.reelId, ANY_MEDIA_ID] },
      isActive: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  if (candidates.length === 0) return;
  // An automation set up for this exact post beats an account-wide one.
  const automations = [
    ...candidates.filter((a) => a.reelId !== ANY_MEDIA_ID),
    ...candidates.filter((a) => a.reelId === ANY_MEDIA_ID),
  ];

  const base = {
    instagramCommentId: event.instagramCommentId,
    commenterIgUserId: event.commenterIgUserId,
    commenterUsername: event.commenterUsername,
    text: event.text,
    processedAt: new Date(),
  };

  const isCreatorComment = event.commenterIgUserId === account.instagramBusinessId;
  // The creator's own replies are never a trigger, whatever the setting: our public replies come
  // back through this webhook, and one containing its own keyword would answer itself forever.
  const eligible = isCreatorComment
    ? automations.filter((a) => !a.ignoreCreatorComments && !event.isReply)
    : automations;
  if (eligible.length === 0) {
    await recordComment({ ...base, automationId: automations[0]!.id, isCreatorComment: true });
    return;
  }

  // Instagram accepts one private reply per comment, so exactly one automation answers: the first
  // match that hasn't already messaged this person.
  let match: { automation: Automation; keyword: string; isDuplicate: boolean } | null = null;
  for (const automation of eligible) {
    const keyword = matchKeyword(event.text, automation.triggerKeywords, automation.matchType);
    if (!keyword) continue;
    const isDuplicate =
      automation.dmOncePerUser && (await hasMessaged(automation.id, event.commenterIgUserId));
    if (!match || !isDuplicate) match = { automation, keyword, isDuplicate };
    if (!isDuplicate) break;
  }

  const comment = await recordComment({
    ...base,
    automationId: (match?.automation ?? eligible[0]!).id,
    matchedKeyword: match?.keyword ?? null,
    isDuplicate: match?.isDuplicate ?? false,
    isCreatorComment,
  });
  if (!comment) return;
  await bumpDailyCounters(account.userId, { commentsDetected: 1 });
  if (!match) return;

  const { automation, keyword, isDuplicate } = match;
  await prisma.automation.update({
    where: { id: automation.id },
    data: { totalTriggers: { increment: 1 } },
  });
  await notificationService.create(
    account.userId,
    NotificationType.KEYWORD_MATCHED,
    'Keyword matched',
    `@${event.commenterUsername} commented "${keyword}" on "${automation.name}".`,
  );

  if (!isDuplicate) await sendAutomationReply(automation, account, comment);
}

async function hasMessaged(automationId: string, recipientIgUserId: string): Promise<boolean> {
  const prior = await prisma.message.findFirst({
    where: {
      automationId,
      recipientIgUserId,
      status: { in: ['PENDING', 'SENT', 'DELIVERED', 'RETRYING'] },
    },
  });
  return Boolean(prior);
}

/** Null means another delivery of the same webhook got there first and is handling the comment. */
async function recordComment(data: Prisma.CommentUncheckedCreateInput): Promise<Comment | null> {
  try {
    return await prisma.comment.create({ data });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}
