import { ANY_MEDIA_ID } from '@instaauto/shared';
import { NotificationType, type Automation, type TriggerType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { decryptAccountToken } from './instagramConnectService';
import { hasMessaged, pickAutomation } from './automationSelection';
import {
  advanceFlows,
  hasOpenQuestion,
  maybeContinueConversation,
  startFlow,
  type Person,
} from './flowService';
import { instagramService } from './instagramService';
import { notificationService } from './notificationService';

/** Where an inbound message came from, which decides the automations it can trigger. */
export type InboundSource =
  | { kind: 'text' }
  | { kind: 'postback' }
  | { kind: 'story_reply'; storyId: string }
  | { kind: 'story_mention' };

const TRIGGERS: Record<
  Exclude<InboundSource['kind'], 'postback'>,
  { type: TriggerType; happened: string }
> = {
  text: { type: 'DM', happened: 'sent you a DM' },
  story_reply: { type: 'STORY_REPLY', happened: 'replied to your story' },
  story_mention: { type: 'STORY_MENTION', happened: 'mentioned you in their story' },
};

// Two automated accounts answering each other would otherwise never stop.
const MAX_DMS_PER_PERSON_PER_DAY = 20;

/**
 * Decides what one inbound message does. The first of these that applies wins:
 *
 * 1. an open question (email, phone) reads it as the answer
 * 2. an automation that matches its keyword or story starts
 * 3. a flow waiting for a reply or tap moves on
 * 4. an automation that replies to anything, or whose AI recognises the request, starts
 * 5. the AI conversation continues, if the last automation has it on
 */
export async function handleInboundMessage(
  instagramAccountId: string,
  person: Person,
  text: string,
  messageId: string,
  source: InboundSource,
): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({ where: { id: instagramAccountId } });
  if (!account || account.status !== 'CONNECTED') return;

  if (source.kind === 'postback') {
    await advanceFlows(account, person, text, true);
    return;
  }

  // Story replies and mentions are about the story, so they never answer an open question.
  const isStory = source.kind !== 'text';
  if (!isStory && (await hasOpenQuestion(account.id, person.igUserId))) {
    await advanceFlows(account, person, text);
    return;
  }

  const trigger = TRIGGERS[source.kind];
  const automations = await prisma.automation.findMany({
    where: {
      instagramAccountId: account.id,
      triggerType: trigger.type,
      isActive: true,
      reelId: {
        in: source.kind === 'story_reply' ? [source.storyId, ANY_MEDIA_ID] : [ANY_MEDIA_ID],
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  const runnable: Automation[] = [];
  for (const automation of automations) {
    if (automation.dmOncePerUser && (await hasMessaged(automation.id, person.igUserId))) continue;
    if (await isOverDailyCap(automation.id, person.igUserId)) continue;
    runnable.push(automation);
  }

  const run = async (automation: Automation) => {
    await prisma.automation.update({
      where: { id: automation.id },
      data: { totalTriggers: { increment: 1 } },
    });
    await notificationService.create(
      account.userId,
      NotificationType.KEYWORD_MATCHED,
      'Automation triggered',
      `@${person.username} ${trigger.happened}, which started "${automation.name}".`,
    );
    if (automation.reactWithHeart) {
      // Decoration only: a failure here must not cost them the DM.
      await instagramService
        .reactWithHeart(person.igUserId, messageId, decryptAccountToken(account))
        .catch((err) => logger.warn({ err, messageId }, 'Could not react to message'));
    }
    await startFlow(automation, account, person);
  };

  // A plain "ok" may be the reply an open flow is waiting for, so for DMs only a real keyword
  // outranks it.
  const direct = await pickAutomation(runnable, text, { any: isStory, ai: false });
  if (direct) return run(direct.automation);
  if (!isStory && (await advanceFlows(account, person, text))) return;

  const fallback = await pickAutomation(runnable, text, { any: true, ai: true });
  if (fallback) return run(fallback.automation);

  // A mention is a shout-out rather than a question.
  if (source.kind !== 'story_mention') await maybeContinueConversation(account, person);
}

async function isOverDailyCap(automationId: string, recipientIgUserId: string): Promise<boolean> {
  const sent = await prisma.message.count({
    where: {
      automationId,
      recipientIgUserId,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
  });
  return sent >= MAX_DMS_PER_PERSON_PER_DAY;
}
