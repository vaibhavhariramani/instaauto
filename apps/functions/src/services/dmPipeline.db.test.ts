import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationInput } from '@instaauto/shared';

// These tests write to the database, so they only ever run against a local one (CI's Postgres
// service, or your own) - never whatever remote DATABASE_URL a developer's .env points at.
const dbHost = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : '';
const hasLocalDb = ['localhost', '127.0.0.1'].includes(dbHost);

const ig = vi.hoisted(() => ({
  sendPrivateReply: vi.fn(),
  sendMessage: vi.fn(),
  replyToComment: vi.fn(),
  getFollowStatus: vi.fn(),
  getUserProfileByIgsid: vi.fn(),
}));
vi.mock('./instagramService', () => ({ instagramService: ig }));

import { prisma } from '../lib/prisma';
import { encryptSecret } from '../lib/crypto';
import { processCommentEvent } from './automationEngine';
import { createAutomation, duplicateAutomation, updateAutomation } from './automationService';
import { processMessagingEvent } from './conversationService';
import { resolveStaleFollowGates, retryDueMessages } from './dmService';
import { resolveTrackedLink } from './linkTrackingService';
import { exportMessagesCsv, retryMessage } from './messageService';

let n = 0;
const uid = (prefix: string) => `${prefix}-${Date.now()}-${n++}`;
const userIds: string[] = [];

async function setup() {
  const user = await prisma.user.create({
    data: { email: `${uid('u')}@test.local`, name: 'Test' },
  });
  userIds.push(user.id);
  const account = await prisma.instagramAccount.create({
    data: {
      userId: user.id,
      instagramBusinessId: uid('biz'),
      facebookPageId: 'page',
      username: 'creator',
      name: 'Creator',
      accessTokenEncrypted: encryptSecret('token'),
    },
  });
  return { user, account };
}

const input = (
  instagramAccountId: string,
  extra: Partial<AutomationInput> = {},
): AutomationInput => ({
  name: 'Guide',
  instagramAccountId,
  postType: 'REEL',
  reelId: 'reel-1',
  triggerKeywords: ['guide'],
  matchType: 'CONTAINS',
  replyMessage: 'Here you go {{username}}',
  publicReplyEnabled: false,
  publicReplyMessages: [],
  requireFollowBeforeCta: false,
  sendCtaIfNeverFollows: true,
  ctaLinkButtons: [],
  trackLinkClicks: false,
  dmOncePerUser: true,
  ignoreCreatorComments: true,
  isActive: true,
  ...extra,
});

const comment = (instagramAccountId: string, extra = {}) => ({
  instagramAccountId,
  reelId: 'reel-1',
  instagramCommentId: uid('c'),
  commenterIgUserId: 'fan',
  commenterUsername: 'fan_name',
  text: 'guide please',
  ...extra,
});

const inbound = (account: { id: string; username: string }) => ({
  instagramAccountId: account.id,
  accountUsername: account.username,
  otherPartyIgUserId: 'fan',
  direction: 'INBOUND' as const,
  content: 'Send me the link',
  externalMessageId: uid('mid'),
  timestamp: new Date(),
  accessToken: 'token',
});

const LINK = { label: 'Open', url: 'https://example.com/guide' };
const GATED = {
  requireFollowBeforeCta: true,
  followGateMessage: 'Tap below',
  ctaLinkButtons: [LINK],
};

describe.skipIf(!hasLocalDb)('comment to DM pipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ig.sendPrivateReply.mockImplementation(async () => ({ externalMessageId: uid('m') }));
    ig.sendMessage.mockImplementation(async () => ({ externalMessageId: uid('m') }));
    ig.replyToComment.mockImplementation(async () => ({ externalMessageId: uid('r') }));
    ig.getFollowStatus.mockResolvedValue({ followsBusiness: false });
    ig.getUserProfileByIgsid.mockResolvedValue({ username: 'fan_name' });
  });
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  });

  it('answers with the matching automation when a post has several', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, { triggerKeywords: ['price'] }));
    await createAutomation(user.id, input(account.id, { replyMessage: 'second' }));
    await processCommentEvent(comment(account.id));
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(ig.sendPrivateReply.mock.calls[0]![1]).toBe('second');
  });

  it('prefers a post-specific automation over an account-wide one, and falls back to it', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { postType: 'ANY', reelId: 'x', replyMessage: 'any' }),
    );
    await createAutomation(user.id, input(account.id, { replyMessage: 'specific' }));
    await processCommentEvent(comment(account.id));
    await processCommentEvent(comment(account.id, { reelId: 'other', commenterIgUserId: 'fan2' }));
    expect(ig.sendPrivateReply.mock.calls.map((c) => c[1])).toEqual(['specific', 'any']);
  });

  it('handles a redelivered comment webhook once', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id));
    const event = comment(account.id);
    await Promise.all([processCommentEvent(event), processCommentEvent(event)]);
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("never triggers on the creator's own replies", async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { ignoreCreatorComments: false, dmOncePerUser: false }),
    );
    const own = { commenterIgUserId: account.instagramBusinessId };
    await processCommentEvent(comment(account.id, { ...own, isReply: true }));
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();
    await processCommentEvent(comment(account.id, own));
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it('keeps link buttons on scheduled and manual retries, and reports one failure at most', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, { ctaLinkButtons: [LINK] }));
    ig.sendPrivateReply.mockRejectedValueOnce(new Error('temporary'));
    await processCommentEvent(comment(account.id));
    const [message] = await prisma.message.findMany({ where: { userId: user.id } });
    expect(message!.status).toBe('RETRYING');
    expect(await prisma.notification.count({ where: { userId: user.id, type: 'DM_FAILED' } })).toBe(
      0,
    );

    await prisma.message.update({ where: { id: message!.id }, data: { nextRetryAt: new Date(0) } });
    ig.sendPrivateReply.mockRejectedValueOnce(new Error('temporary'));
    await retryDueMessages();
    expect(ig.sendPrivateReply.mock.calls[1]![4]).toEqual([LINK]);

    await retryMessage(user.id, message!.id);
    expect(ig.sendPrivateReply.mock.calls[2]![4]).toEqual([LINK]);
    const automation = await prisma.automation.findFirstOrThrow({ where: { userId: user.id } });
    expect(automation.totalDMsSent).toBe(1);
  });

  it('blocks manual retries once the plan is out of DMs', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id));
    ig.sendPrivateReply.mockRejectedValueOnce(new Error('temporary'));
    await processCommentEvent(comment(account.id));
    const message = await prisma.message.findFirstOrThrow({ where: { userId: user.id } });
    await prisma.analyticsDaily.updateMany({ where: { userId: user.id }, data: { dmsSent: 500 } });
    await expect(retryMessage(user.id, message.id)).rejects.toThrow(/limit/i);
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it('runs the follow gate: ask, remind, then deliver, and shows every DM in the inbox', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, GATED));
    await processCommentEvent(comment(account.id));
    // The pre-check has a button to tap even though no label was configured, and no link yet.
    expect(ig.sendPrivateReply.mock.calls[0]![3]).toHaveLength(1);
    expect(ig.sendPrivateReply.mock.calls[0]![4]).toBeUndefined();

    await processMessagingEvent(inbound(account));
    expect(ig.sendMessage.mock.calls[0]![4]).toBeUndefined();

    ig.getFollowStatus.mockResolvedValue({ followsBusiness: true });
    await processMessagingEvent(inbound(account));
    expect(ig.sendMessage.mock.calls[1]![1]).toBe('Here you go fan_name');
    expect(ig.sendMessage.mock.calls[1]![4]).toEqual([LINK]);
    expect(await prisma.followGateState.count({ where: { instagramAccountId: account.id } })).toBe(
      0,
    );

    const conversation = await prisma.conversation.findFirstOrThrow({
      where: { instagramAccountId: account.id },
      include: { directMessages: true },
    });
    expect(conversation.participantUsername).toBe('fan_name');
    expect(conversation.directMessages).toHaveLength(5);
  });

  it('counts gated DMs against the plan limit', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, GATED));
    await processCommentEvent(comment(account.id));
    await prisma.analyticsDaily.updateMany({ where: { userId: user.id }, data: { dmsSent: 500 } });
    await processMessagingEvent(inbound(account));
    expect(ig.sendMessage).not.toHaveBeenCalled();
  });

  it('only force-sends to people who replied, and does not repeat a rejected send', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, GATED));
    await processCommentEvent(comment(account.id));
    const age = () =>
      prisma.followGateState.updateMany({
        where: { instagramAccountId: account.id },
        data: { createdAt: new Date(Date.now() - 23 * 3600_000) },
      });
    await age();
    await resolveStaleFollowGates();
    expect(ig.sendMessage).not.toHaveBeenCalled();

    await processMessagingEvent(inbound(account)); // reminder
    ig.sendMessage.mockRejectedValueOnce(new Error('outside window'));
    await resolveStaleFollowGates();
    await resolveStaleFollowGates();
    expect(ig.sendMessage).toHaveBeenCalledTimes(2);

    await processMessagingEvent(inbound(account)); // they come back
    await resolveStaleFollowGates();
    expect(ig.sendMessage.mock.calls.at(-1)![4]).toEqual([LINK]);
    expect(await prisma.followGateState.count({ where: { instagramAccountId: account.id } })).toBe(
      0,
    );
  });

  it('counts taps on tracked links but not crawler fetches', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { ctaLinkButtons: [LINK], trackLinkClicks: true }),
    );
    await processCommentEvent(comment(account.id));
    const sentUrl: string = ig.sendPrivateReply.mock.calls[0]![4][0].url;
    const token = sentUrl.split('/api/r/')[1]!;
    expect(await resolveTrackedLink(token, 'facebookexternalhit/1.1')).toBe(LINK.url);
    expect(await resolveTrackedLink(token, 'Mozilla/5.0 Instagram 400')).toBe(LINK.url);
    expect(await resolveTrackedLink('nope', undefined)).toBeNull();
    const automation = await prisma.automation.findFirstOrThrow({ where: { userId: user.id } });
    expect(automation.totalLinkClicks).toBe(1);

    await prisma.user.update({
      where: { id: user.id },
      data: { subscriptionPlan: 'BUSINESS', subscriptionStatus: 'ACTIVE' },
    });
    const csv = await exportMessagesCsv(user.id, { status: 'ALL' });
    expect(csv).toContain('fan_name,Guide,guide,guide please,Here you go fan_name,SENT,,1,');
  });

  it("refuses to point an automation at another user's account or template", async () => {
    const mine = await setup();
    const theirs = await setup();
    const automation = await createAutomation(mine.user.id, input(mine.account.id));
    await expect(
      updateAutomation(mine.user.id, automation.id, { instagramAccountId: theirs.account.id }),
    ).rejects.toThrow(/connected Instagram account/);
    const template = await prisma.template.create({
      data: { userId: theirs.user.id, name: 't', content: 'c' },
    });
    await expect(
      updateAutomation(mine.user.id, automation.id, { templateId: template.id }),
    ).rejects.toThrow(/Template/);
  });

  it('duplicates an automation as a paused copy with fresh counters', async () => {
    const { user, account } = await setup();
    const original = await createAutomation(user.id, input(account.id, { ctaLinkButtons: [LINK] }));
    await processCommentEvent(comment(account.id));
    const copy = await duplicateAutomation(user.id, original.id);
    expect(copy).toMatchObject({
      name: 'Guide (Copy)',
      isActive: false,
      totalTriggers: 0,
      totalDMsSent: 0,
      ctaLinkButtons: [LINK],
    });
    expect(copy.id).not.toBe(original.id);
  });

  it('keeps CSV export on the Business plan', async () => {
    const { user } = await setup();
    await expect(exportMessagesCsv(user.id, { status: 'ALL' })).rejects.toThrow(/Business/);
  });
});
