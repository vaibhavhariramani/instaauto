import { InstagramAccountStatus } from '@prisma/client';
import type { StoryDto } from '@instaauto/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../middleware/errors';
import { instagramService } from './instagramService';
import { decryptAccountToken } from './instagramConnectService';

/** The account's stories that are live right now. */
export async function listStoriesForAccount(
  userId: string,
  instagramAccountId: string,
): Promise<StoryDto[]> {
  const account = await prisma.instagramAccount.findFirst({
    where: { id: instagramAccountId, userId, status: InstagramAccountStatus.CONNECTED },
  });
  if (!account) throw ApiError.notFound('Connected Instagram account not found');
  return instagramService.getStories(decryptAccountToken(account));
}
