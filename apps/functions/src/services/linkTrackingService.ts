import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { config } from '../config/env';
import { logger } from '../lib/logger';
import type { LinkButton } from '../types/instagram';

// Meta fetches links itself for previews and safety checks - those aren't people tapping.
const CRAWLER_PATTERN = /facebookexternalhit|facebookcatalog|meta-external|bot\b|crawler|spider/i;

/**
 * Swaps each button's URL for a redirect through this API. Safe to call again for the same message
 * (a retry): existing links are reused. Falls back to the original buttons on any error, because
 * a missing click count matters far less than a DM that never goes out.
 */
export async function trackLinkButtons(
  messageId: string,
  buttons: LinkButton[],
): Promise<LinkButton[]> {
  try {
    return await Promise.all(
      buttons.map(async (button, position) => {
        const link = await prisma.trackedLink.upsert({
          where: { messageId_position: { messageId, position } },
          create: {
            id: randomBytes(12).toString('base64url'),
            messageId,
            position,
            label: button.label,
            url: button.url,
          },
          update: { label: button.label, url: button.url },
        });
        return {
          label: button.label,
          url: `${config.FRONTEND_URL.replace(/\/$/, '')}/api/r/${link.id}`,
        };
      }),
    );
  } catch (err) {
    logger.warn({ err, messageId }, 'Could not create tracked links, sending the original URLs');
    return buttons;
  }
}

/** Returns the destination for a tracked link and counts the click, or null if it's unknown. */
export async function resolveTrackedLink(
  token: string,
  userAgent: string | undefined,
): Promise<string | null> {
  const link = await prisma.trackedLink.findUnique({
    where: { id: token },
    include: { message: { select: { automationId: true } } },
  });
  if (!link || !/^https?:\/\//i.test(link.url)) return null;
  if (userAgent && CRAWLER_PATTERN.test(userAgent)) return link.url;

  try {
    const now = new Date();
    await prisma.$transaction([
      prisma.trackedLink.update({
        where: { id: link.id },
        data: {
          clicks: { increment: 1 },
          lastClickedAt: now,
          firstClickedAt: link.firstClickedAt ?? now,
        },
      }),
      prisma.automation.update({
        where: { id: link.message.automationId },
        data: { totalLinkClicks: { increment: 1 } },
      }),
    ]);
  } catch (err) {
    logger.warn({ err, linkId: link.id }, 'Could not record link click');
  }
  return link.url;
}
