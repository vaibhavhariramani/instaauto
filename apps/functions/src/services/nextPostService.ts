import { NEXT_MEDIA_ID } from '@instaauto/shared';
import type { InstagramAccount } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { decryptAccountToken } from './instagramConnectService';
import { instagramService } from './instagramService';

// When each post was published, so comments on old posts don't cost an API call every time while a
// "next post" automation is waiting. Lives as long as this instance; losing it only costs a call.
const publishedAt = new Map<string, number>();

/**
 * Ties "next post or reel" automations to the first post published after they were set up. Run when
 * a comment arrives, because Instagram has no webhook for "a post was published" - and before the
 * first comment there's nothing to reply to anyway.
 */
export async function bindNextPostAutomations(
  account: InstagramAccount,
  commentedMediaId: string,
): Promise<void> {
  const rows = await prisma.automation.findMany({
    where: {
      instagramAccountId: account.id,
      triggerType: 'COMMENT',
      reelId: NEXT_MEDIA_ID,
      isActive: true,
    },
  });
  const waiting = rows.map((a) => ({
    id: a.id,
    since: (a.nextPostSince ?? a.createdAt).getTime(),
  }));
  if (waiting.length === 0) return;

  const known = publishedAt.get(commentedMediaId);
  if (known !== undefined && known <= Math.min(...waiting.map((w) => w.since))) return;

  try {
    const media = await instagramService.getMedia(
      account.instagramBusinessId,
      decryptAccountToken(account),
    );
    const oldestFirst = media
      .map((m) => ({ ...m, time: new Date(m.timestamp).getTime() }))
      .sort((a, b) => a.time - b.time);
    for (const m of oldestFirst) publishedAt.set(m.id, m.time);

    for (const { id, since } of waiting) {
      const next = oldestFirst.find((m) => m.time > since);
      if (!next) continue;
      // Conditional, so two comments arriving together can't bind it twice.
      await prisma.automation.updateMany({
        where: { id, reelId: NEXT_MEDIA_ID },
        data: {
          reelId: next.id,
          postType: next.mediaType,
          reelThumbnailUrl: next.thumbnailUrl || null,
          reelPermalink: next.permalink || null,
          reelCaption: next.caption,
        },
      });
    }
  } catch (err) {
    logger.warn({ err, accountId: account.id }, 'Could not look up the next post');
  }
}
