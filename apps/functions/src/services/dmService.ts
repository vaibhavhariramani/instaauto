import { randomUUID } from 'node:crypto';
import { fitDmText, MAX_DM_RETRY_ATTEMPTS, RETRY_BACKOFF_BASE_MINUTES } from '@instaauto/shared';
import {
  InstagramAccountStatus,
  MessageDirection,
  MessageStatus,
  NotificationType,
  type Automation,
  type Comment,
  type FollowGateState,
  type InstagramAccount,
  type Message,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { instagramService } from './instagramService';
import { decryptAccountToken } from './instagramConnectService';
import { renderTemplate } from './automationMatcher';
import { bumpDailyCounters } from './analyticsRollup';
import { notificationService } from './notificationService';
import { canSendDM } from './entitlementService';
import { trackLinkButtons } from './linkTrackingService';
import { upsertConversationMessage } from './conversationUpsert';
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
function reelTitle(automation: Automation): string | undefined {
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

// The pre-check message is only useful if they answer it, so it gets a button even when the
// automation has no label of its own (the label field is hidden once link buttons are added).
const DEFAULT_GATE_BUTTON_LABEL = 'Send me the link';

// Distinct from the automation's own followGateMessage - re-sending the identical ask verbatim
// on every reply reads as a broken bot repeating itself. This one is deliberately generic/fixed
// rather than a second per-automation text field to configure.
const FOLLOW_REMINDER_MESSAGE =
  "Hey! It seems you're not following me yet 👋 Would love it if you could check out my profile and hit follow 😊";

// Fixed system button, not per-automation config (same reasoning as FOLLOW_REMINDER_MESSAGE
// above) - tapping it fires a `postback` webhook event (handled in webhookService), which
// re-triggers resolveFollowGatesForParticipant and rechecks follow status, closing the "keep
// asking until they follow" loop. Renders alongside the automation's own followButtonLabel (a
// real web_url button to the creator's profile) in the same button-template card.
const FOLLOW_RECHECK_POSTBACK: PostbackButton = {
  title: "I'm following ✅",
  payload: 'FOLLOW_RECHECK',
};

export async function sendAutomationReply(
  automation: Automation,
  account: InstagramAccount,
  comment: Comment,
): Promise<void> {
  // Instagram won't let us check follow status until this person has sent an inbound DM (a
  // comment/our own private reply doesn't establish that consent window) - so the CTA can't be
  // gated on the very first message. Send the follow-ask instead; conversationService resolves
  // the gate (and sends the real replyMessage) once they reply, or the hourly sweep force-resolves
  // it per the automation's sendCtaIfNeverFollows policy.
  const gated = automation.requireFollowBeforeCta && automation.followGateMessage;
  const content = renderTemplate(gated ? automation.followGateMessage! : automation.replyMessage, {
    username: comment.commenterUsername,
    reelTitle: reelTitle(automation),
  });

  if (gated) {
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
      update: { asksSent: 1 },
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

  const publicReplyTemplate = pickPublicReply(automation);
  if (publicReplyTemplate) {
    const publicReply = renderTemplate(publicReplyTemplate, {
      username: comment.commenterUsername,
      reelTitle: reelTitle(automation),
    });
    try {
      const token = decryptAccountToken(account);
      await instagramService.replyToComment(comment.instagramCommentId, publicReply, token);
    } catch (err) {
      const errorMessage = (err as Error).message || 'Unknown error';
      logger.warn(
        { err: errorMessage, commentId: comment.id },
        'Public comment reply failed, continuing to DM',
      );
      // Previously silent — the DM below still sends, but the user had no way to find out the
      // public reply never posted short of checking server logs they don't have access to.
      await notificationService.create(
        automation.userId,
        NotificationType.DM_FAILED,
        'Public reply failed',
        `Could not post a public reply for "${automation.name}" — ${errorMessage}. The DM was still sent.`,
      );
    }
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
 * in, so a retry carries exactly the same buttons as the first attempt. The gated pre-check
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
    const title = automation.openingButtonLabel || DEFAULT_GATE_BUTTON_LABEL;
    return { postbackButtons: [{ title, payload: 'OPENING_ASK' }] };
  }
  return {
    postbackButtons: openingPostbackButtons(automation),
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

/** Sends the DM for a comment. Used for the first attempt, scheduled retries and manual retries. */
export async function attemptSend(message: SendableMessage): Promise<void> {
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
}

/**
 * Sends the final CTA (clearing the gate) or the follow-reminder (incrementing asksSent) for one
 * open gate. Shared by the reply-triggered path (resolveFollowGatesForParticipant) and the hourly
 * sweep (resolveStaleFollowGates) so both resolve a gate identically.
 */
async function resolveOneGate(
  gate: FollowGateState & { automation: Automation },
  accountUsername: string,
  participantUsername: string,
  accessToken: string,
  followsBusiness: boolean,
  forceResolve: boolean,
): Promise<void> {
  const { automation, participantIgUserId } = gate;
  const sendCta = followsBusiness || forceResolve;

  const content = sendCta
    ? renderTemplate(automation.replyMessage, {
        username: participantUsername,
        reelTitle: reelTitle(automation),
      })
    : FOLLOW_REMINDER_MESSAGE;

  const message = await prisma.message.create({
    data: {
      userId: automation.userId,
      automationId: automation.id,
      instagramAccountId: gate.instagramAccountId,
      recipientIgUserId: participantIgUserId,
      recipientUsername: participantUsername,
      content,
      status: MessageStatus.PENDING,
    },
  });

  // Back to "waiting for a reply": the sweep skips the gate instead of failing on it every hour,
  // and the person still gets their link the next time they write or tap.
  const parkGate = () =>
    prisma.followGateState.update({ where: { id: gate.id }, data: { asksSent: 1 } });

  if (!(await canSendDM(automation.userId))) {
    await failForQuota(message);
    if (forceResolve) await parkGate();
    return;
  }

  let externalMessageId: string;
  try {
    const linkButtons = sendCta
      ? await ctaLinkButtonsFor(automation, message.id)
      : automation.followButtonLabel
        ? [{ label: automation.followButtonLabel, url: `https://instagram.com/${accountUsername}` }]
        : undefined;
    const postbackButtons = sendCta ? undefined : [FOLLOW_RECHECK_POSTBACK];
    const sent = await instagramService.sendMessage(
      participantIgUserId,
      fitDmText(content, Boolean(postbackButtons?.length || linkButtons?.length)),
      accessToken,
      postbackButtons,
      linkButtons,
    );
    externalMessageId = sent.externalMessageId;
  } catch (err) {
    const errorMessage = (err as Error).message || 'Unknown error sending DM';
    logger.warn({ err: errorMessage, gateId: gate.id }, 'Follow-gate message send failed');
    await prisma.message.update({
      where: { id: message.id },
      data: { status: MessageStatus.FAILED, errorMessage },
    });
    if (forceResolve) await parkGate();
    await bumpDailyCounters(automation.userId, { dmsFailed: 1 });
    await notificationService.create(
      automation.userId,
      NotificationType.DM_FAILED,
      'DM delivery failed',
      `Could not message @${participantUsername} — ${errorMessage}`,
    );
    return;
  }

  if (sendCta) {
    await prisma.followGateState.deleteMany({ where: { id: gate.id } });
  } else {
    await prisma.followGateState.update({
      where: { id: gate.id },
      data: { asksSent: { increment: 1 } },
    });
  }
  await recordSent(message);
  await mirrorToInbox(message, externalMessageId);
}

/**
 * Called from conversationService.processMessagingEvent for every INBOUND message — this is the
 * only point Instagram lets us check is_user_follow_business (see sendAutomationReply). Resolves
 * every open follow-gate for this participant: sends the real CTA if they now follow, otherwise
 * resends the follow-reminder. Never force-resolves on its own — that's the hourly sweep's job
 * (resolveStaleFollowGates), gated on each automation's sendCtaIfNeverFollows policy.
 */
export async function resolveFollowGatesForParticipant(
  instagramAccountId: string,
  accountUsername: string,
  participantIgUserId: string,
  participantUsername: string,
  accessToken: string,
): Promise<void> {
  const gates = await prisma.followGateState.findMany({
    where: { instagramAccountId, participantIgUserId },
    include: { automation: true },
  });
  if (gates.length === 0) return;

  for (const gate of gates) {
    const { followsBusiness } = await instagramService.getFollowStatus(
      participantIgUserId,
      accessToken,
    );
    await resolveOneGate(
      gate,
      accountUsername,
      participantUsername,
      accessToken,
      followsBusiness,
      false,
    );
  }
}

// People are told "after 24 hours", but Instagram also closes the messaging window 24 hours after
// their last message - waiting the full day would guarantee a rejection. 22h plus the hourly
// schedule always lands inside it.
const FOLLOW_GATE_MAX_AGE_MS = 22 * 60 * 60 * 1000;

/**
 * Scheduled sweep (see index.ts cron wiring) - force-resolves follow-gates that have been open for
 * about a day and whose automation has sendCtaIfNeverFollows on ("send the link anyway").
 *
 * Only gates where a reminder went out (asksSent > 1) qualify: that means the person has written to
 * us. Someone who never replied can't be messaged at all - Instagram allows a single private reply
 * per comment, already used by the opening DM - so their gate stays open and resolves if they
 * reply later, as do gates with the policy off ("only followers get the link").
 */
export async function resolveStaleFollowGates(limit = 100): Promise<{ resolved: number }> {
  const stale = await prisma.followGateState.findMany({
    where: {
      createdAt: { lte: new Date(Date.now() - FOLLOW_GATE_MAX_AGE_MS) },
      asksSent: { gt: 1 },
      automation: {
        sendCtaIfNeverFollows: true,
        instagramAccount: { status: InstagramAccountStatus.CONNECTED },
      },
    },
    include: { automation: { include: { instagramAccount: true } } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  for (const gate of stale) {
    const account = gate.automation.instagramAccount;
    // The gate doesn't store a username, but the opening DM for it does.
    const opening = await prisma.message.findFirst({
      where: { automationId: gate.automationId, recipientIgUserId: gate.participantIgUserId },
      orderBy: { createdAt: 'desc' },
      select: { recipientUsername: true },
    });
    await resolveOneGate(
      gate,
      account.username,
      opening?.recipientUsername ?? 'unknown',
      decryptAccountToken(account),
      false,
      true,
    );
  }
  return { resolved: stale.length };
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
