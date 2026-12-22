import type { MessagesExportQuery, MessagesQuery } from '@instaauto/shared';
import { MessageStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../middleware/errors';
import { attemptSend, retryDueMessages } from './dmService';
import { getEffectivePlan } from './entitlementService';
import { toCsv } from '../utils/csv';

function messageFilter(userId: string, query: MessagesExportQuery) {
  return {
    userId,
    ...(query.status !== 'ALL' ? { status: query.status as MessageStatus } : {}),
    ...(query.automationId ? { automationId: query.automationId } : {}),
    ...(query.search
      ? { recipientUsername: { contains: query.search, mode: 'insensitive' as const } }
      : {}),
  };
}

export async function listMessages(userId: string, query: MessagesQuery) {
  const where = messageFilter(userId, query);

  const [items, total] = await Promise.all([
    prisma.message.findMany({
      where,
      include: { automation: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.message.count({ where }),
  ]);

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function retryMessage(userId: string, id: string): Promise<void> {
  const message = await prisma.message.findFirst({
    where: { id, userId },
    include: { comment: true, instagramAccount: true, automation: true },
  });
  if (!message) throw ApiError.notFound('Message not found');
  if (!message.comment)
    throw ApiError.badRequest('This message has no associated comment to retry against');
  if (message.status !== 'FAILED' && message.status !== 'RETRYING') {
    throw ApiError.badRequest('Only failed messages can be retried');
  }

  // Clearing nextRetryAt keeps the scheduled retry job from picking the same message up mid-send.
  await prisma.message.update({
    where: { id },
    data: { status: MessageStatus.RETRYING, nextRetryAt: null },
  });
  await attemptSend({ ...message, comment: message.comment });

  const result = await prisma.message.findUniqueOrThrow({ where: { id } });
  if (result.status !== MessageStatus.SENT) {
    throw ApiError.badRequest(`Retry failed: ${result.errorMessage ?? 'unknown error'}`);
  }
}

const EXPORT_MAX_ROWS = 10_000;

/** The automation log as CSV, newest first. Exports are part of the Business plan. */
export async function exportMessagesCsv(
  userId: string,
  query: MessagesExportQuery,
): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (getEffectivePlan(user) !== 'BUSINESS') {
    throw ApiError.forbidden('CSV export is included in the Business plan. Upgrade to use it.');
  }

  const messages = await prisma.message.findMany({
    where: messageFilter(userId, query),
    include: {
      automation: { select: { name: true } },
      comment: { select: { text: true, matchedKeyword: true } },
      trackedLinks: { select: { clicks: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: EXPORT_MAX_ROWS,
  });

  const header = [
    'Username',
    'Automation',
    'Keyword',
    'Comment',
    'Message',
    'Status',
    'Error',
    'Link clicks',
    'Created at',
    'Sent at',
  ];
  const rows = messages.map((m) => [
    m.recipientUsername,
    m.automation.name,
    m.comment?.matchedKeyword,
    m.comment?.text,
    m.content,
    m.status,
    m.errorMessage,
    m.trackedLinks.reduce((sum, link) => sum + link.clicks, 0),
    m.createdAt.toISOString(),
    m.sentAt?.toISOString(),
  ]);
  return toCsv([header, ...rows]);
}

export { retryDueMessages };
