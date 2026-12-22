import { ANY_MEDIA_ID } from '@instaauto/shared';
import type { Automation } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { matchKeyword } from './automationMatcher';
import { wantsTheSameThing } from './aiService';

export interface AutomationMatch {
  automation: Automation;
  /** Null when it matched without a keyword (replies to anything, or AI coverage). */
  keyword: string | null;
}

/**
 * Picks the automation that answers `text`. Automations for one specific post or story beat
 * account-wide ones, and within each group a keyword beats "reply to anything".
 */
export async function pickAutomation(
  automations: Automation[],
  text: string,
  allow: { any: boolean; ai: boolean },
): Promise<AutomationMatch | null> {
  const groups = [
    automations.filter((a) => a.reelId !== ANY_MEDIA_ID),
    automations.filter((a) => a.reelId === ANY_MEDIA_ID),
  ];
  for (const group of groups) {
    for (const automation of group) {
      if (automation.triggerOnAny) continue;
      const keyword = matchKeyword(text, automation.triggerKeywords, automation.matchType);
      if (keyword) return { automation, keyword };
    }
    const catchAll = group.find((a) => a.triggerOnAny);
    if (allow.any && catchAll) return { automation: catchAll, keyword: null };
  }

  // One AI call per message at most, for the most specific automation that has it on.
  const covered = allow.ai ? groups.flat().find((a) => a.aiCoverage && !a.triggerOnAny) : undefined;
  if (covered && text.trim() && (await wantsTheSameThing(covered, text))) {
    return { automation: covered, keyword: null };
  }
  return null;
}

export async function hasMessaged(
  automationId: string,
  recipientIgUserId: string,
): Promise<boolean> {
  const prior = await prisma.message.findFirst({
    where: {
      automationId,
      recipientIgUserId,
      status: { in: ['PENDING', 'SENT', 'DELIVERED', 'RETRYING'] },
    },
    select: { id: true },
  });
  return Boolean(prior);
}
