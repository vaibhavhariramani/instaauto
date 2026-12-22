import {
  DEFAULT_EMAIL_PROMPT,
  DEFAULT_FOLLOW_ASK_MESSAGE,
  DEFAULT_FOLLOW_UP_MESSAGE,
  DEFAULT_PHONE_PROMPT,
} from '@instaauto/shared';
import {
  FlowStage,
  InstagramAccountStatus,
  MessageDirection,
  type Automation,
  type FollowGateState,
  type InstagramAccount,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { instagramService } from './instagramService';
import { decryptAccountToken } from './instagramConnectService';
import { renderTemplate } from './automationMatcher';
import { reelTitle, scheduleFollowUp, sendDirectMessage } from './dmService';
import { continueConversation } from './aiService';
import { getEffectivePlan } from './entitlementService';
import { parseEmail, parsePhone } from './leadParsing';
import type { PostbackButton } from '../types/instagram';

/**
 * The DM flow after someone has written to us or tapped a button:
 *
 *   follow check -> email -> phone -> the link -> (no tap) follow-up
 *
 * A FollowGateState row is one person's open flow in one automation. It is deleted when the link
 * goes out. Every step runs in response to an inbound message, which is what keeps Instagram's
 * 24-hour messaging window open.
 */

type Flow = FollowGateState & { automation: Automation };
export interface Person {
  igUserId: string;
  username: string;
}

// Tapping it fires a `postback` webhook event, which re-runs the follow check.
const FOLLOW_RECHECK_POSTBACK: PostbackButton = {
  title: "I'm following ✅",
  payload: 'FOLLOW_RECHECK',
};

// Two unusable answers and we move on: withholding the link over a typo helps nobody.
const MAX_INVALID_ANSWERS = 2;
const SKIP_PATTERN = /^\s*(skip|no|no thanks|nope)\s*[.!]*\s*$/i;

function render(automation: Automation, text: string, person: Person): string {
  return renderTemplate(text, { username: person.username, reelTitle: reelTitle(automation) });
}

async function sendLink(flow: Flow, account: InstagramAccount, person: Person): Promise<boolean> {
  const { automation } = flow;
  const message = await sendDirectMessage({
    automation,
    account,
    recipientIgUserId: person.igUserId,
    recipientUsername: person.username,
    content: render(automation, automation.replyMessage, person),
    withCtaLinks: true,
  });
  if (!message) return false;
  await prisma.followGateState.deleteMany({ where: { id: flow.id } });
  await scheduleFollowUp(automation, message.id);
  return true;
}

async function askToFollow(flow: Flow, account: InstagramAccount, person: Person): Promise<void> {
  const { automation } = flow;
  const sent = await sendDirectMessage({
    automation,
    account,
    recipientIgUserId: person.igUserId,
    recipientUsername: person.username,
    content: render(automation, automation.followAskMessage || DEFAULT_FOLLOW_ASK_MESSAGE, person),
    linkButtons: [
      {
        label: automation.followButtonLabel || 'Follow me',
        url: `https://instagram.com/${account.username}`,
      },
    ],
    postbackButtons: [FOLLOW_RECHECK_POSTBACK],
  });
  if (sent) {
    await prisma.followGateState.update({
      where: { id: flow.id },
      data: { asksSent: { increment: 1 } },
    });
  }
}

/** Asks for the next missing contact detail, or sends the link when nothing is missing. */
async function askForDetailsOrSendLink(
  flow: Flow,
  account: InstagramAccount,
  person: Person,
  done: { email?: boolean; phone?: boolean } = {},
): Promise<'waiting' | 'finished'> {
  const { automation } = flow;
  const lead =
    automation.askEmail || automation.askPhone
      ? await prisma.lead.findUnique({
          where: {
            instagramAccountId_participantIgUserId: {
              instagramAccountId: account.id,
              participantIgUserId: person.igUserId,
            },
          },
        })
      : null;

  const next =
    automation.askEmail && !lead?.email && !done.email
      ? { stage: FlowStage.EMAIL, prompt: automation.emailPrompt || DEFAULT_EMAIL_PROMPT }
      : automation.askPhone && !lead?.phone && !done.phone
        ? { stage: FlowStage.PHONE, prompt: automation.phonePrompt || DEFAULT_PHONE_PROMPT }
        : null;
  if (!next) {
    await sendLink(flow, account, person);
    return 'finished';
  }

  const sent = await sendDirectMessage({
    automation,
    account,
    recipientIgUserId: person.igUserId,
    recipientUsername: person.username,
    content: render(automation, next.prompt, person),
  });
  if (sent) {
    await prisma.followGateState.update({
      where: { id: flow.id },
      data: { stage: next.stage, invalidAnswers: 0 },
    });
  }
  return 'waiting';
}

/** Moves one flow on by one step. `text` is null when it starts without an answer to read. */
async function advance(
  flow: Flow,
  account: InstagramAccount,
  person: Person,
  text: string | null,
): Promise<'waiting' | 'finished'> {
  const { automation, stage } = flow;

  if (stage === FlowStage.OPENING) {
    if (automation.requireFollowBeforeCta) {
      const { followsBusiness } = await instagramService.getFollowStatus(
        person.igUserId,
        decryptAccountToken(account),
      );
      if (!followsBusiness) {
        await askToFollow(flow, account, person);
        return 'finished'; // nothing to read from the next message, so other flows may go on
      }
    }
    return askForDetailsOrSendLink(flow, account, person);
  }

  const isEmail = stage === FlowStage.EMAIL;
  const answer = isEmail ? parseEmail(text ?? '') : parsePhone(text ?? '');
  if (answer) {
    const details = isEmail ? { email: answer } : { phone: answer };
    await prisma.lead.upsert({
      where: {
        instagramAccountId_participantIgUserId: {
          instagramAccountId: account.id,
          participantIgUserId: person.igUserId,
        },
      },
      create: {
        instagramAccountId: account.id,
        automationId: automation.id,
        participantIgUserId: person.igUserId,
        username: person.username,
        ...details,
      },
      update: details,
    });
  } else if (!SKIP_PATTERN.test(text ?? '') && flow.invalidAnswers + 1 < MAX_INVALID_ANSWERS) {
    await sendDirectMessage({
      automation,
      account,
      recipientIgUserId: person.igUserId,
      recipientUsername: person.username,
      content: isEmail
        ? "That doesn't look like an email address. Could you type it again? Or reply “skip”."
        : "That doesn't look like a phone number. Could you type it again? Or reply “skip”.",
    });
    await prisma.followGateState.update({
      where: { id: flow.id },
      data: { invalidAnswers: { increment: 1 } },
    });
    return 'waiting';
  }
  // Email is always asked before phone, so finishing phone finishes both.
  return askForDetailsOrSendLink(flow, account, person, { email: true, phone: !isEmail });
}

/** Whether we asked this person for an email or phone number and are waiting for the answer. */
export async function hasOpenQuestion(
  instagramAccountId: string,
  participantIgUserId: string,
): Promise<boolean> {
  const flow = await prisma.followGateState.findFirst({
    where: { instagramAccountId, participantIgUserId, stage: { not: FlowStage.OPENING } },
    select: { id: true },
  });
  return Boolean(flow);
}

/** Moves on every open flow this person has. Returns false if there were none. */
export async function advanceFlows(
  account: InstagramAccount,
  person: Person,
  text: string,
  isTap = false,
): Promise<boolean> {
  const flows = await prisma.followGateState.findMany({
    where: { instagramAccountId: account.id, participantIgUserId: person.igUserId },
    include: { automation: true },
    orderBy: { updatedAt: 'desc' },
  });
  // A question that's waiting for an answer gets this message first.
  const ordered = [
    ...flows.filter((f) => f.stage !== FlowStage.OPENING),
    ...flows.filter((f) => f.stage === FlowStage.OPENING),
  ];
  for (const flow of ordered) {
    // Tapping an old button isn't an answer to "what's your email?".
    if (isTap && flow.stage !== FlowStage.OPENING) break;
    // Stop at the first question, so nobody is asked two things at once.
    if ((await advance(flow, account, person, text)) === 'waiting') break;
  }
  return flows.length > 0;
}

/**
 * Starts a flow for someone who wrote to us (story reply, mention or DM). Their message already
 * opened the messaging window, so the opening message is skipped.
 */
export async function startFlow(
  automation: Automation,
  account: InstagramAccount,
  person: Person,
): Promise<void> {
  const key = {
    instagramAccountId: account.id,
    participantIgUserId: person.igUserId,
    automationId: automation.id,
  };
  const flow = await prisma.followGateState.upsert({
    where: { instagramAccountId_participantIgUserId_automationId: key },
    create: key,
    update: { asksSent: 1, stage: FlowStage.OPENING, invalidAnswers: 0 },
    include: { automation: true },
  });
  await advance(flow, account, person, null);
}

// People are told "after about a day", but Instagram also closes the messaging window 24 hours
// after their last message - waiting the full day would guarantee a rejection. 22h plus the hourly
// schedule always lands inside it.
const FOLLOW_GATE_MAX_AGE_MS = 22 * 60 * 60 * 1000;

/**
 * Hourly sweep: sends the link to people who were asked to follow and didn't, for automations with
 * sendCtaIfNeverFollows on.
 *
 * Only flows where the ask went out (asksSent > 1) qualify: that means the person has written to
 * us. Someone who never replied can't be messaged at all - Instagram allows a single private reply
 * per comment, already used by the opening - so their flow stays open in case they reply later.
 */
export async function resolveStaleFollowGates(limit = 100): Promise<{ resolved: number }> {
  const stale = await prisma.followGateState.findMany({
    where: {
      stage: FlowStage.OPENING,
      createdAt: { lte: new Date(Date.now() - FOLLOW_GATE_MAX_AGE_MS) },
      asksSent: { gt: 1 },
      automation: {
        sendCtaIfNeverFollows: true,
        requireFollowBeforeCta: true,
        instagramAccount: { status: InstagramAccountStatus.CONNECTED },
      },
    },
    include: { automation: { include: { instagramAccount: true } } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  for (const flow of stale) {
    const last = await prisma.message.findFirst({
      where: { automationId: flow.automationId, recipientIgUserId: flow.participantIgUserId },
      orderBy: { createdAt: 'desc' },
      select: { recipientUsername: true },
    });
    const sent = await sendLink(flow, flow.automation.instagramAccount, {
      igUserId: flow.participantIgUserId,
      username: last?.recipientUsername ?? 'unknown',
    });
    // Back to "waiting for a reply": the sweep skips it instead of failing on it every hour, and
    // the person still gets their link the next time they write or tap.
    if (!sent) {
      await prisma.followGateState.update({ where: { id: flow.id }, data: { asksSent: 1 } });
    }
  }
  return { resolved: stale.length };
}

const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Sends the one reminder to people who got a link and didn't tap it. */
export async function sendDueFollowUps(limit = 50): Promise<{ sent: number }> {
  const due = await prisma.message.findMany({
    where: { followUpDueAt: { lte: new Date() } },
    include: {
      automation: true,
      instagramAccount: true,
      trackedLinks: { select: { clicks: true } },
    },
    orderBy: { followUpDueAt: 'asc' },
    take: limit,
  });

  let sent = 0;
  for (const message of due) {
    // Claimed first, so a crash or an overlapping run can't send it twice.
    const claimed = await prisma.message.updateMany({
      where: { id: message.id, followUpDueAt: { not: null } },
      data: { followUpDueAt: null },
    });
    if (claimed.count === 0) continue;

    const { automation, instagramAccount: account } = message;
    const tapped = message.trackedLinks.some((link) => link.clicks > 0);
    if (tapped || !automation.isActive || !automation.followUpEnabled) continue;
    if (account.status !== InstagramAccountStatus.CONNECTED) continue;

    // Without a recent message from them Instagram rejects it, so don't try.
    const windowOpen = await prisma.directMessage.findFirst({
      where: {
        direction: MessageDirection.INBOUND,
        createdAt: { gte: new Date(Date.now() - MESSAGING_WINDOW_MS) },
        conversation: {
          instagramAccountId: account.id,
          participantIgUserId: message.recipientIgUserId,
        },
      },
      select: { id: true },
    });
    if (!windowOpen) continue;

    const person = { igUserId: message.recipientIgUserId, username: message.recipientUsername };
    const reminder = await sendDirectMessage({
      automation,
      account,
      recipientIgUserId: person.igUserId,
      recipientUsername: person.username,
      content: render(automation, automation.followUpMessage || DEFAULT_FOLLOW_UP_MESSAGE, person),
      withCtaLinks: true,
    });
    if (reminder) sent += 1;
  }
  return { sent };
}

// Stops two bots from talking to each other forever, and caps what one person can cost.
const MAX_AI_REPLIES_PER_DAY = 10;

/** Answers a message that no flow or trigger handled, if their last automation allows it. */
export async function maybeContinueConversation(
  account: InstagramAccount,
  person: Person,
): Promise<void> {
  const since = new Date(Date.now() - MESSAGING_WINDOW_MS);
  const recent = await prisma.message.findMany({
    where: {
      instagramAccountId: account.id,
      recipientIgUserId: person.igUserId,
      status: 'SENT',
      createdAt: { gte: since },
    },
    include: { automation: { include: { user: true } } },
    orderBy: { createdAt: 'desc' },
    take: MAX_AI_REPLIES_PER_DAY + 1,
  });
  const automation = recent[0]?.automation;
  if (!automation?.conversationEnabled || !automation.isActive) return;
  if (recent.length > MAX_AI_REPLIES_PER_DAY) return;
  if (getEffectivePlan(automation.user) === 'STARTER') return;

  const history = await prisma.directMessage.findMany({
    where: {
      conversation: { instagramAccountId: account.id, participantIgUserId: person.igUserId },
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  const reply = await continueConversation(automation, history.reverse());
  if (!reply) return;
  await sendDirectMessage({
    automation,
    account,
    recipientIgUserId: person.igUserId,
    recipientUsername: person.username,
    content: reply,
  });
}
