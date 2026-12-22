import { WebhookSource, MessageDirection } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { verifyMetaSignature } from '../lib/crypto';
import { config } from '../config/env';
import { logger } from '../lib/logger';
import { processCommentEvent } from './automationEngine';
import { processMessagingEvent } from './conversationService';
import type { InboundSource } from './inboundService';
import { decryptAccountToken } from './instagramConnectService';
import { ApiError } from '../middleware/errors';

interface MetaCommentChange {
  field: string;
  value: {
    id: string;
    // Set when the comment is a reply to another comment.
    parent_id?: string;
    text?: string;
    from?: { id: string; username?: string };
    media?: { id: string; media_product_type?: string };
  };
}

interface MetaMessagingEvent {
  sender: { id: string };
  recipient: { id: string };
  timestamp: number;
  message?: {
    mid: string;
    text?: string;
    is_echo?: boolean;
    // Present when the message is a reply to one of the account's stories.
    reply_to?: { story?: { id: string; url?: string } };
    attachments?: { type: string }[];
  };
  // Fired when a postback-type button (not a quick-reply) is tapped - see
  // instagramService.real.ts's buildMessagePayload for why buttons use this type. Always
  // user-initiated, never echoed.
  postback?: { mid?: string; title?: string; payload: string };
}

interface MetaWebhookEntry {
  id: string; // Instagram-scoped business account id
  time: number;
  changes?: MetaCommentChange[];
  messaging?: MetaMessagingEvent[];
}

interface MetaWebhookPayload {
  object: string;
  entry: MetaWebhookEntry[];
}

export function verifyWebhookSubscription(
  mode: string | undefined,
  token: string | undefined,
): boolean {
  return (
    mode === 'subscribe' && Boolean(config.META_VERIFY_TOKEN) && token === config.META_VERIFY_TOKEN
  );
}

export function verifySignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!config.META_APP_SECRET) return config.INSTAGRAM_MOCK_MODE; // allow through in mock/demo mode
  return verifyMetaSignature(rawBody, signatureHeader, config.META_APP_SECRET);
}

function messageSource(message: NonNullable<MetaMessagingEvent['message']>): InboundSource {
  if (message.reply_to?.story) return { kind: 'story_reply', storyId: message.reply_to.story.id };
  if (message.attachments?.some((a) => a.type === 'story_mention'))
    return { kind: 'story_mention' };
  return { kind: 'text' };
}

// What the inbox shows for story events that carry no text (a sticker or GIF reply, a mention).
const PLACEHOLDER_CONTENT: Partial<Record<InboundSource['kind'], string>> = {
  story_reply: 'Replied to your story',
  story_mention: 'Mentioned you in their story',
};

export async function handleIncomingWebhook(
  rawBody: Buffer,
  signatureHeader: string | undefined,
): Promise<void> {
  const signatureValid = verifySignature(rawBody, signatureHeader);

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw ApiError.badRequest('Malformed webhook payload');
  }

  const log = await prisma.webhookLog.create({
    data: {
      source: WebhookSource.META,
      eventType: payload.object ?? 'unknown',
      payload: payload as unknown as object,
      signatureValid,
    },
  });

  if (!signatureValid) {
    logger.warn({ logId: log.id }, 'Rejected webhook with invalid signature');
    await prisma.webhookLog.update({ where: { id: log.id }, data: { error: 'Invalid signature' } });
    return;
  }

  try {
    for (const entry of payload.entry ?? []) {
      const account = await prisma.instagramAccount.findUnique({
        where: { instagramBusinessId: entry.id },
      });
      if (!account) continue;

      for (const change of entry.changes ?? []) {
        if (change.field !== 'comments') continue;
        const { value } = change;
        if (!value.from || !value.media) continue;

        await processCommentEvent({
          instagramAccountId: account.id,
          reelId: value.media.id,
          instagramCommentId: value.id,
          commenterIgUserId: value.from.id,
          commenterUsername: value.from.username ?? 'unknown',
          text: value.text ?? '',
          isReply: Boolean(value.parent_id),
        });
      }

      for (const event of entry.messaging ?? []) {
        if (event.postback) {
          // A postback button tap (e.g. the opening "ask" button or the follow-ask's "I'm
          // following" recheck button - see dmService.ts) - always user-initiated, so this is
          // the same inbound-consent/follow-recheck trigger as a text reply, just routed via a
          // different webhook field instead of `message`.
          const token = decryptAccountToken(account);
          await processMessagingEvent({
            instagramAccountId: account.id,
            accountUsername: account.username,
            otherPartyIgUserId: event.sender.id,
            direction: MessageDirection.INBOUND,
            content: event.postback.title ?? event.postback.payload,
            externalMessageId:
              event.postback.mid ?? `postback-${event.sender.id}-${event.timestamp}`,
            timestamp: new Date(event.timestamp),
            accessToken: token,
            source: { kind: 'postback' },
          });
          continue;
        }

        // Skip read/delivery receipts and anything we can neither show nor react to.
        const { message } = event;
        if (!message) continue;
        const source = messageSource(message);
        const content = message.text ?? PLACEHOLDER_CONTENT[source.kind];
        if (!content) continue;

        const isEcho = message.is_echo === true;
        const otherPartyIgUserId = isEcho ? event.recipient.id : event.sender.id;

        const token = decryptAccountToken(account);
        await processMessagingEvent({
          instagramAccountId: account.id,
          accountUsername: account.username,
          otherPartyIgUserId,
          direction: isEcho ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
          content,
          externalMessageId: message.mid,
          timestamp: new Date(event.timestamp),
          accessToken: token,
          source,
        });
      }
    }
    await prisma.webhookLog.update({ where: { id: log.id }, data: { processed: true } });
  } catch (err) {
    logger.error({ err, logId: log.id }, 'Failed processing webhook payload');
    await prisma.webhookLog.update({
      where: { id: log.id },
      data: { error: (err as Error).message },
    });
  }
}
