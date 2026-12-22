import type { Response } from 'express';
import type { SimulateCommentInput } from '@instaauto/shared';
import { prisma } from '../lib/prisma';
import { processCommentEvent } from '../services/automationEngine';
import { handleInboundMessage, type InboundSource } from '../services/inboundService';
import { ApiError } from '../middleware/errors';
import type { AuthedRequest } from '../middleware/auth';

/**
 * Dev-only endpoint (mock mode): fires the event an automation listens for - a comment, story
 * reply, story mention or DM - through the real pipeline.
 */
export async function simulateComment(req: AuthedRequest, res: Response): Promise<void> {
  const { automationId, commenterUsername, commentText } = req.body as SimulateCommentInput;

  const automation = await prisma.automation.findFirst({
    where: { id: automationId, userId: req.userId },
  });
  if (!automation) throw ApiError.notFound('Automation not found');

  const fakeCommentId = `mock-comment-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const fakeUserId = `mock-user-${commenterUsername}-${Date.now()}`;

  if (automation.triggerType !== 'COMMENT') {
    const sources: Record<string, InboundSource> = {
      DM: { kind: 'text' },
      STORY_REPLY: { kind: 'story_reply', storyId: automation.reelId },
      STORY_MENTION: { kind: 'story_mention' },
    };
    await handleInboundMessage(
      automation.instagramAccountId,
      { igUserId: fakeUserId, username: commenterUsername },
      commentText,
      `mock-inbound-${Date.now()}`,
      sources[automation.triggerType]!,
    );
    res.status(202).json({ status: 'processed' });
    return;
  }

  await processCommentEvent({
    instagramAccountId: automation.instagramAccountId,
    reelId: automation.reelId,
    instagramCommentId: fakeCommentId,
    commenterIgUserId: fakeUserId,
    commenterUsername,
    text: commentText,
  });

  res.status(202).json({ status: 'processed' });
}
