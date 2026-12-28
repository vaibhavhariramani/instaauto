import { ANY_MEDIA_ID } from '@instaauto/shared';
import {
  InstagramAccountStatus,
  NotificationType,
  Prisma,
  type Automation,
  type Comment,
  type InstagramAccount,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { hasMessaged, pickAutomation, type AutomationMatch } from './automationSelection';
import { decryptAccountToken } from './instagramConnectService';
import { instagramService } from './instagramService';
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
  const automations = await activeAutomationsFor(account.id, event.reelId);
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

  const { match, isDuplicate } = await findMatch(eligible, event.commenterIgUserId, event.text);

  const comment = await recordComment({
    ...base,
    automationId: (match?.automation ?? eligible[0]!).id,
    matchedKeyword: match?.keyword ?? null,
    isDuplicate,
    isCreatorComment,
  });
  if (!comment) return;
  await bumpDailyCounters(account.userId, { commentsDetected: 1 });
  if (match) await answer(account, comment, match);
}

function activeAutomationsFor(instagramAccountId: string, mediaId: string): Promise<Automation[]> {
  return prisma.automation.findMany({
    where: {
      instagramAccountId,
      triggerType: 'COMMENT',
      reelId: { in: [mediaId, ANY_MEDIA_ID] },
      isActive: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * Instagram accepts one private reply per comment, so exactly one automation answers. Those that
 * already messaged this person step aside; a match among them is only logged, as a duplicate.
 */
async function findMatch(
  automations: Automation[],
  commenterIgUserId: string,
  text: string,
): Promise<{ match: AutomationMatch | null; isDuplicate: boolean }> {
  const available: Automation[] = [];
  const alreadyDone: Automation[] = [];
  for (const automation of automations) {
    const done = automation.dmOncePerUser && (await hasMessaged(automation.id, commenterIgUserId));
    (done ? alreadyDone : available).push(automation);
  }
  const fresh = await pickAutomation(available, text, { any: true, ai: true });
  const match = fresh ?? (await pickAutomation(alreadyDone, text, { any: true, ai: false }));
  return { match, isDuplicate: Boolean(match && !fresh) };
}

/** Counts the trigger, tells the owner and sends the DM (unless this person already got it). */
async function answer(
  account: InstagramAccount,
  comment: Comment,
  { automation, keyword }: AutomationMatch,
): Promise<void> {
  await prisma.automation.update({
    where: { id: automation.id },
    data: { totalTriggers: { increment: 1 } },
  });
  await notificationService.create(
    account.userId,
    NotificationType.KEYWORD_MATCHED,
    keyword ? 'Keyword matched' : 'Automation triggered',
    `@${comment.commenterUsername} commented "${keyword ?? comment.text.slice(0, 80)}" on "${automation.name}".`,
  );

  if (!comment.isDuplicate) await sendAutomationReply(automation, account, comment);
}

// Instagram lets people edit a comment for 15 minutes. The job runs every 5, so this always leaves
// at least one look at the final text.
const EDIT_RECHECK_WINDOW_MS = 25 * 60 * 1000;

/**
 * Re-reads recent comments that matched nothing, and answers those that match after an edit
 * ("Tac" corrected to "TAX"). Instagram's webhook carries the text as first posted and doesn't
 * fire again for an edit, so this is the only way to find out.
 */
export async function recheckEditedComments(limit = 50): Promise<{ answered: number }> {
  const unmatched = await prisma.comment.findMany({
    where: {
      createdAt: { gte: new Date(Date.now() - EDIT_RECHECK_WINDOW_MS) },
      matchedKeyword: null,
      isCreatorComment: false,
      isDuplicate: false,
      messages: { none: {} },
      automation: {
        isActive: true,
        triggerOnAny: false,
        instagramAccount: { status: InstagramAccountStatus.CONNECTED },
      },
    },
    include: { automation: { include: { instagramAccount: true } } },
    // Oldest first: those are closest to leaving the window.
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  let answered = 0;
  for (const { automation: recordedOn, ...comment } of unmatched) {
    const account = recordedOn.instagramAccount;
    try {
      const current = await instagramService.getComment(
        comment.instagramCommentId,
        decryptAccountToken(account),
      );
      if (!current || current.text === comment.text) continue;

      const automations = await activeAutomationsFor(
        account.id,
        current.mediaId ?? recordedOn.reelId,
      );
      const { match, isDuplicate } = await findMatch(
        automations,
        comment.commenterIgUserId,
        current.text,
      );
      const changes = {
        text: current.text,
        isDuplicate,
        matchedKeyword: match?.keyword ?? null,
        ...(match && { automationId: match.automation.id }),
      };
      // Conditional on the old text, so overlapping runs can't both answer the same edit.
      const claimed = await prisma.comment.updateMany({
        where: { id: comment.id, text: comment.text },
        data: changes,
      });
      if (claimed.count === 0 || !match) continue;

      await answer(account, { ...comment, ...changes }, match);
      answered += 1;
    } catch (err) {
      logger.error({ err, commentId: comment.id }, 'Rechecking an edited comment failed');
    }
  }
  return { answered };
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
