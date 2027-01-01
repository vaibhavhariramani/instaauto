import { randomUUID } from 'node:crypto';
import {
  DEFAULT_OPENING_BUTTON_LABEL,
  DEFAULT_OPENING_MESSAGE,
  fitDmText,
  MAX_DM_RETRY_ATTEMPTS,
  RETRY_BACKOFF_BASE_MINUTES,
} from '@instaauto/shared';
import {
  MessageDirection,
  MessageStatus,
  NotificationType,
  type Automation,
  type Comment,
  type InstagramAccount,
  type Message,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { instagramService } from './instagramService';
import { decryptAccountToken, recordAccessLost } from './instagramConnectService';
import { renderTemplate } from './automationMatcher';
import { bumpDailyCounters } from './analyticsRollup';
import { notificationService } from './notificationService';
import { canSendDM } from './entitlementService';
import { trackLinkButtons } from './linkTrackingService';
import { upsertConversationMessage } from './conversationUpsert';
import { isAccessLost } from '../lib/instagramErrors';
import { logger } from '../lib/logger';
import type { LinkButton, PostbackButton } from '../types/instagram';

// instagramService falls back to the literal string 'unknown' when Instagram's response is
// missing a message id - using that as-is for DirectMessage's unique externalMessageId would
// make every such send collide with every other one, silently dropping all but the first from
// the inbox. Substitute a guaranteed-unique id instead so each send still gets its own row.
function resolveExternalMessageId(id: string): string {
  return id === 'unknown' ? `internal-${randomUUID()}` : id;
}

/** {{reel_title}} is the caption's first line - captions run to 2,200 characters, a DM to 1,000. */
export function reelTitle(automation: Automation): string | undefined {
  const firstLine = automation.reelCaption?.trim().split('\n')[0]?.trim();
  if (!firstLine) return undefined;
  const chars = [...firstLine];
  return chars.length > 80 ? `${chars.slice(0, 79).join('')}…` : firstLine;
}

function backoffMinutes(retryCount: number): number {
  return RETRY_BACKOFF_BASE_MINUTES * 2 ** retryCount;
}

/** One random variation per trigger - posting the identical comment every time reads as spam. */
function pickPublicReply(automation: Automation): string | null {
  if (!automation.publicReplyEnabled || automation.publicReplyMessages.length === 0) return null;
  const i = Math.floor(Math.random() * automation.publicReplyMessages.length);
  return automation.publicReplyMessages[i]!;
}

/** ctaLinkButtons is stored as Json - this is the only place that trusts its shape. */
function parseLinkButtons(automation: Automation): LinkButton[] {
  const raw = automation.ctaLinkButtons;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (b): b is { label: string; url: string } =>
        typeof b === 'object' &&
        b !== null &&
        typeof (b as Record<string, unknown>).label === 'string' &&
        typeof (b as Record<string, unknown>).url === 'string',
    )
    .slice(0, 3)
    .map((b) => ({ label: b.label, url: b.url }));
}

async function ctaLinkButtonsFor(automation: Automation, messageId: string): Promise<LinkButton[]> {
  const buttons = parseLinkButtons(automation);
  return automation.trackLinkClicks ? trackLinkButtons(messageId, buttons) : buttons;
}

/** The opening DM's button - tapping it both satisfies the inbound-message consent gate (see
 * below) and reads like a real app flow ("Send me the link") instead of a wall of text. A
 * postback button (not a quick-reply chip) so it renders as a boxed button identical in style to
 * any web_url buttons on the same message - confirmed by live testing that quick-reply chips
 * render differently (and don't reliably show up at all alongside a template attachment). */
function openingPostbackButtons(automation: Automation): PostbackButton[] | undefined {
  return automation.openingButtonLabel
    ? [{ title: automation.openingButtonLabel, payload: 'OPENING_ASK' }]
    : undefined;
}

/**
 * Whether the first DM is the opening message rather than the real one. Any step that needs an
 * answer (follow, email, phone) needs it: Instagram allows one DM per comment until they reply.
 */
export function usesOpening(automation: Automation): boolean {
  return (
    automation.openingEnabled ||
    automation.requireFollowBeforeCta ||
    automation.askEmail ||
    automation.askPhone
  );
}

/**
 * Follow status can only be read for people who have messaged the account before. For them we know
 * at comment time, so existing followers skip the opening and get the link straight away.
 */
async function alreadyFollows(account: InstagramAccount, igUserId: string): Promise<boolean> {
  const wroteBefore = await prisma.directMessage.findFirst({
    where: {
      direction: MessageDirection.INBOUND,
      conversation: { instagramAccountId: account.id, participantIgUserId: igUserId },
    },
    select: { id: true },
  });
  if (!wroteBefore) return false;
  const { followsBusiness } = await instagramService.getFollowStatus(
    igUserId,
    decryptAccountToken(account),
  );
  return followsBusiness;
}

export async function sendAutomationReply(
  automation: Automation,
  account: InstagramAccount,
  comment: Comment,
): Promise<void> {
  // With an opening, the rest of the flow (follow, email, phone, link) runs from flowService once
  // they tap or reply.
  const followOnly =
    automation.requireFollowBeforeCta && !automation.askEmail && !automation.askPhone;
  const opening =
    usesOpening(automation) &&
    !(followOnly && (await alreadyFollows(account, comment.commenterIgUserId)));
  const text = opening
    ? automation.followGateMessage || DEFAULT_OPENING_MESSAGE
    : automation.replyMessage;
  const content = renderTemplate(text, {
    username: comment.commenterUsername,
    reelTitle: reelTitle(automation),
  });

  if (opening) {
    await prisma.followGateState.upsert({
      where: {
        instagramAccountId_participantIgUserId_automationId: {
          instagramAccountId: account.id,
          participantIgUserId: comment.commenterIgUserId,
          automationId: automation.id,
        },
      },
      create: {
        instagramAccountId: account.id,
        participantIgUserId: comment.commenterIgUserId,
        automationId: automation.id,
      },
      update: { asksSent: 1, stage: 'OPENING', invalidAnswers: 0 },
    });
  } else {
    // Left over from before the gate was switched off - this DM already carries the real message.
    await prisma.followGateState.deleteMany({
      where: {
        instagramAccountId: account.id,
        participantIgUserId: comment.commenterIgUserId,
        automationId: automation.id,
      },
    });
  }

  const message = await prisma.message.create({
    data: {
      userId: automation.userId,
      automationId: automation.id,
      commentId: comment.id,
      instagramAccountId: account.id,
      recipientIgUserId: comment.commenterIgUserId,
      recipientUsername: comment.commenterUsername,
      content,
      status: MessageStatus.PENDING,
      publicReplyPending:
        automation.publicReplyEnabled && automation.publicReplyMessages.length > 0,
    },
  });

  await attemptSend({ ...message, comment, instagramAccount: account, automation });
}

type SendableMessage = Message & {
  comment: Comment;
  instagramAccount: InstagramAccount;
  automation: Automation;
};

/**
 * The buttons for the DM sent in reply to a comment. Worked out at send time rather than passed
 * in, so a retry carries exactly the same buttons as the first attempt. The opening
 * always gets a postback button: its whole point is to produce a reply, not send someone away.
 */
async function openingButtons(
  message: SendableMessage,
): Promise<{ postbackButtons?: PostbackButton[]; linkButtons?: LinkButton[] }> {
  const { automation } = message;
  const openGate = await prisma.followGateState.findUnique({
    where: {
      instagramAccountId_participantIgUserId_automationId: {
        instagramAccountId: message.instagramAccountId,
        participantIgUserId: message.recipientIgUserId,
        automationId: automation.id,
      },
    },
  });
  if (openGate) {
    const title = automation.openingButtonLabel || DEFAULT_OPENING_BUTTON_LABEL;
    return { postbackButtons: [{ title, payload: 'OPENING_ASK' }] };
  }
  // The label only belongs on the link message in the older, opening-less setup.
  return {
    postbackButtons: usesOpening(automation) ? undefined : openingPostbackButtons(automation),
    linkButtons: await ctaLinkButtonsFor(automation, message.id),
  };
}

/**
 * Mirrors a sent DM into the inbox straight away - don't depend on a separate messaging-webhook
 * echo (see conversationUpsert.ts) ever arriving for this send. Best-effort: the DM itself has
 * already gone out, so a hiccup here must not surface as a failed send to the user.
 */
async function mirrorToInbox(message: Message, externalMessageId: string): Promise<void> {
  try {
    await upsertConversationMessage({
      instagramAccountId: message.instagramAccountId,
      participantIgUserId: message.recipientIgUserId,
      participantUsername: message.recipientUsername,
      direction: MessageDirection.OUTBOUND,
      content: message.content,
      externalMessageId: resolveExternalMessageId(externalMessageId),
    });
  } catch (err) {
    logger.warn({ err, messageId: message.id }, 'Inbox mirror write failed');
  }
}

/** Marks a message sent and updates every counter that depends on it. */
async function recordSent(message: Message): Promise<void> {
  await prisma.$transaction([
    prisma.message.update({
      where: { id: message.id },
      data: {
        status: MessageStatus.SENT,
        sentAt: new Date(),
        deliveredAt: new Date(),
        errorMessage: null,
        nextRetryAt: null,
      },
    }),
    prisma.automation.update({
      where: { id: message.automationId },
      data: { totalDMsSent: { increment: 1 } },
    }),
  ]);
  await bumpDailyCounters(message.userId, { dmsSent: 1 });
}

/** Fails the message and tells the user, when their plan has no DMs left. */
async function failForQuota(message: Message): Promise<void> {
  await prisma.message.update({
    where: { id: message.id },
    data: {
      status: MessageStatus.FAILED,
      errorMessage: 'Monthly DM limit reached for your plan',
      nextRetryAt: null,
    },
  });
  logger.info(
    { messageId: message.id, userId: message.userId },
    'DM blocked - monthly plan limit reached',
  );
  await notificationService.create(
    message.userId,
    NotificationType.DM_FAILED,
    'Monthly DM limit reached',
    `Could not message @${message.recipientUsername} — you've used all the DMs included in your plan this billing period. Upgrade your plan to send more.`,
  );
}

/**
 * Posts the public reply under the comment. Tried once: a refusal is reported and the DM still goes
 * out. Throws only if Instagram no longer accepts the account's token.
 */
async function postPublicReply(message: SendableMessage): Promise<void> {
  const { automation, comment, instagramAccount } = message;
  const template = pickPublicReply(automation);
  if (template) {
    const publicReply = renderTemplate(template, {
      username: comment.commenterUsername,
      reelTitle: reelTitle(automation),
    });
    try {
      const token = decryptAccountToken(instagramAccount);
      await instagramService.replyToComment(comment.instagramCommentId, publicReply, token);
    } catch (err) {
      if (isAccessLost(err)) throw err;
      const errorMessage = (err as Error).message || 'Unknown error';
      logger.warn(
        { err: errorMessage, commentId: comment.id },
        'Public comment reply failed, continuing to DM',
      );
      await notificationService.create(
        automation.userId,
        NotificationType.DM_FAILED,
        'Public reply failed',
        `Could not post a public reply for "${automation.name}" — ${errorMessage}. The DM is sent separately.`,
      );
    }
  }
  await prisma.message.update({
    where: { id: message.id },
    data: { publicReplyPending: false },
  });
}

/** Keeps the message until the account is reconnected, without using up its retries. */
async function waitForReconnect(message: SendableMessage, err: unknown): Promise<void> {
  await prisma.message.update({
    where: { id: message.id },
    data: {
      status: MessageStatus.RETRYING,
      nextRetryAt: null,
      errorMessage: (err as Error).message,
    },
  });
  await recordAccessLost(message.instagramAccount);
}

/** Sends the DM for a comment. Used for the first attempt, scheduled retries and manual retries. */
export async function attemptSend(message: SendableMessage): Promise<void> {
  if (message.publicReplyPending) {
    try {
      await postPublicReply(message);
    } catch (err) {
      await waitForReconnect(message, err);
      return;
    }
  }

  // Checked right before every send attempt (including retries) rather than only once at queue
  // time - usage can cross the monthly limit between when a message was queued and when a retry
  // finally runs, and the limit itself can change (plan downgrade) in between too.
  if (!(await canSendDM(message.userId))) {
    await failForQuota(message);
    return;
  }

  let externalMessageId: string;
  try {
    const token = decryptAccountToken(message.instagramAccount);
    const { postbackButtons, linkButtons } = await openingButtons(message);
    const sent = await instagramService.sendPrivateReply(
      message.comment.instagramCommentId,
      fitDmText(message.content, Boolean(postbackButtons?.length || linkButtons?.length)),
      token,
      postbackButtons,
      linkButtons,
    );
    externalMessageId = sent.externalMessageId;
  } catch (err) {
    if (isAccessLost(err)) {
      await waitForReconnect(message, err);
      return;
    }
    const errorMessage = (err as Error).message || 'Unknown error sending DM';
    const retryCount = message.retryCount + 1;
    const canRetry = retryCount < MAX_DM_RETRY_ATTEMPTS;

    await prisma.message.update({
      where: { id: message.id },
      data: {
        status: canRetry ? MessageStatus.RETRYING : MessageStatus.FAILED,
        errorMessage,
        retryCount,
        nextRetryAt: canRetry
          ? new Date(Date.now() + backoffMinutes(retryCount) * 60 * 1000)
          : null,
      },
    });
    logger.warn({ messageId: message.id, errorMessage, retryCount }, 'DM send failed');

    // Only a message that has run out of retries counts as failed - otherwise one undeliverable
    // DM shows up as five failures and five notifications.
    if (!canRetry) {
      await bumpDailyCounters(message.userId, { dmsFailed: 1 });
      await notificationService.create(
        message.userId,
        NotificationType.DM_FAILED,
        'DM delivery failed',
        `Could not message @${message.recipientUsername} — ${errorMessage}`,
      );
    }
    return;
  }

  // Outside the try: once Instagram has accepted the DM, a bookkeeping error must not queue a
  // retry that sends it a second time.
  await recordSent(message);
  await mirrorToInbox(message, externalMessageId);
  await scheduleFollowUp(message.automation, message.id);
}

export interface DirectMessageInput {
  automation: Automation;
  account: InstagramAccount;
  recipientIgUserId: string;
  recipientUsername: string;
  content: string;
  postbackButtons?: PostbackButton[];
  /** Attach the automation's own link buttons (tracked if it counts clicks). */
  withCtaLinks?: boolean;
  linkButtons?: LinkButton[];
}

/**
 * Sends one DM to someone whose 24-hour messaging window is open, with the same plan limit,
 * logging, counters and inbox mirroring as every other automated DM. Returns the logged message,
 * or null if it didn't go out (the user has been notified). These aren't retried automatically:
 * the person's next message moves their flow on anyway.
 */
export async function sendDirectMessage(input: DirectMessageInput): Promise<Message | null> {
  const { automation, account, recipientIgUserId, recipientUsername, content } = input;
  const message = await prisma.message.create({
    data: {
      userId: automation.userId,
      automationId: automation.id,
      instagramAccountId: account.id,
      recipientIgUserId,
      recipientUsername,
      content,
      status: MessageStatus.PENDING,
    },
  });

  if (!(await canSendDM(automation.userId))) {
    await failForQuota(message);
    return null;
  }

  let externalMessageId: string;
  try {
    const linkButtons = input.withCtaLinks
      ? await ctaLinkButtonsFor(automation, message.id)
      : input.linkButtons;
    const sent = await instagramService.sendMessage(
      recipientIgUserId,
      fitDmText(content, Boolean(input.postbackButtons?.length || linkButtons?.length)),
      decryptAccountToken(account),
      input.postbackButtons,
      linkButtons,
    );
    externalMessageId = sent.externalMessageId;
  } catch (err) {
    if (isAccessLost(err)) await recordAccessLost(account);
    const errorMessage = (err as Error).message || 'Unknown error sending DM';
    logger.warn({ err: errorMessage, messageId: message.id }, 'Direct message send failed');
    await prisma.message.update({
      where: { id: message.id },
      data: { status: MessageStatus.FAILED, errorMessage },
    });
    await bumpDailyCounters(automation.userId, { dmsFailed: 1 });
    await notificationService.create(
      automation.userId,
      NotificationType.DM_FAILED,
      'DM delivery failed',
      `Could not message @${recipientUsername} — ${errorMessage}`,
    );
    return null;
  }

  await recordSent(message);
  await mirrorToInbox(message, externalMessageId);
  return message;
}

/** Books the "did they tap the link?" check for a DM that carried tracked links. */
export async function scheduleFollowUp(automation: Automation, messageId: string): Promise<void> {
  if (!automation.followUpEnabled || !automation.trackLinkClicks) return;
  if (parseLinkButtons(automation).length === 0) return;
  await prisma.message.update({
    where: { id: messageId },
    data: { followUpDueAt: new Date(Date.now() + automation.followUpDelayMinutes * 60_000) },
  });
}

/** Re-attempts messages due for retry. Invoked by the scheduled retryFailedMessages job. */
export async function retryDueMessages(limit = 50): Promise<{ attempted: number }> {
  const due = await prisma.message.findMany({
    where: {
      status: MessageStatus.RETRYING,
      nextRetryAt: { lte: new Date() },
    },
    include: { comment: true, instagramAccount: true, automation: true },
    take: limit,
  });

  for (const msg of due) {
    if (!msg.comment) continue;
    await attemptSend({ ...msg, comment: msg.comment });
  }
  return { attempted: due.length };
}
