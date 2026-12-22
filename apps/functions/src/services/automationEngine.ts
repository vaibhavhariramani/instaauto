import { ANY_MEDIA_ID } from '@instaauto/shared';
import { NotificationType, Prisma, type Automation, type Comment } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { hasMessaged, pickAutomation } from './automationSelection';
import { bindNextPostAutomations } from './nextPostService';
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

  await bindNextPostAutomations(account, event.reelId);
  const automations = await prisma.automation.findMany({
    where: {
      instagramAccountId: account.id,
      triggerType: 'COMMENT',
      reelId: { in: [event.reelId, ANY_MEDIA_ID] },
      isActive: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  if (automations.length === 0) return;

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

  // Instagram accepts one private reply per comment, so exactly one automation answers. Those that
  // already messaged this person step aside; a match among them is only logged, as a duplicate.
  const available: Automation[] = [];
  const alreadyDone: Automation[] = [];
  for (const automation of eligible) {
    const done =
      automation.dmOncePerUser && (await hasMessaged(automation.id, event.commenterIgUserId));
    (done ? alreadyDone : available).push(automation);
  }
  const fresh = await pickAutomation(available, event.text, { any: true, ai: true });
  const match = fresh ?? (await pickAutomation(alreadyDone, event.text, { any: true, ai: false }));
  const isDuplicate = Boolean(match && !fresh);

  const comment = await recordComment({
    ...base,
    automationId: (match?.automation ?? eligible[0]!).id,
    matchedKeyword: match?.keyword ?? null,
    isDuplicate,
    isCreatorComment,
  });
  if (!comment) return;
  await bumpDailyCounters(account.userId, { commentsDetected: 1 });
  if (!match) return;

  const { automation, keyword } = match;
  await prisma.automation.update({
    where: { id: automation.id },
    data: { totalTriggers: { increment: 1 } },
  });
  await notificationService.create(
    account.userId,
    NotificationType.KEYWORD_MATCHED,
    keyword ? 'Keyword matched' : 'Automation triggered',
    `@${event.commenterUsername} commented "${keyword ?? event.text.slice(0, 80)}" on "${automation.name}".`,
  );

  if (!isDuplicate) await sendAutomationReply(automation, account, comment);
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
