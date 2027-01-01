import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { automationSchema, type AutomationInput } from '@instaauto/shared';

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
  getMedia: vi.fn(),
  getComment: vi.fn(),
  reactWithHeart: vi.fn(),
}));
const ai = vi.hoisted(() => ({ wantsTheSameThing: vi.fn(), continueConversation: vi.fn() }));
vi.mock('./instagramService', () => ({ instagramService: ig }));
vi.mock('./aiService', () => ai);

import { prisma } from '../lib/prisma';
import { encryptSecret } from '../lib/crypto';
import { processCommentEvent, recheckEditedComments } from './automationEngine';
import { createAutomation, duplicateAutomation, updateAutomation } from './automationService';
import { processMessagingEvent } from './conversationService';
import { retryDueMessages } from './dmService';
import { resolveStaleFollowGates, sendDueFollowUps } from './flowService';
import { handleIncomingWebhook } from './webhookService';
import { InstagramAccessLostError } from '../lib/instagramErrors';
import { resumeWaitingMessages } from './instagramConnectService';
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

// Parsed by the real schema, so every field a client may leave out gets its real default.
const input = (instagramAccountId: string, extra: Partial<AutomationInput> = {}): AutomationInput =>
  automationSchema.parse({
    name: 'Guide',
    instagramAccountId,
    reelId: 'reel-1',
    triggerKeywords: ['guide'],
    replyMessage: 'Here you go {{username}}',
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

const inbound = (account: { id: string; username: string }, content = 'Send me the link') => ({
  instagramAccountId: account.id,
  accountUsername: account.username,
  otherPartyIgUserId: 'fan',
  direction: 'INBOUND' as const,
  content,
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

/** Delivers a messaging webhook exactly as Meta sends it. */
async function webhook(account: { instagramBusinessId: string }, event: object) {
  const body = {
    object: 'instagram',
    entry: [
      {
        id: account.instagramBusinessId,
        time: Date.now(),
        messaging: [
          {
            sender: { id: 'fan' },
            recipient: { id: account.instagramBusinessId },
            timestamp: Date.now(),
            ...event,
          },
        ],
      },
    ],
  };
  await handleIncomingWebhook(Buffer.from(JSON.stringify(body)), undefined);
}
const storyReply = (storyId: string, text = 'wow') => ({
  message: { mid: uid('mid'), text, reply_to: { story: { id: storyId, url: 'https://x' } } },
});
const dmTexts = () => ig.sendMessage.mock.calls.map((c) => c[1]);

describe.skipIf(!hasLocalDb)('comment to DM pipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ig.sendPrivateReply.mockImplementation(async () => ({ externalMessageId: uid('m') }));
    ig.sendMessage.mockImplementation(async () => ({ externalMessageId: uid('m') }));
    ig.replyToComment.mockImplementation(async () => ({ externalMessageId: uid('r') }));
    ig.getFollowStatus.mockResolvedValue({ followsBusiness: false });
    ig.getUserProfileByIgsid.mockResolvedValue({ username: 'fan_name' });
    ig.getMedia.mockResolvedValue([]);
    ig.getComment.mockResolvedValue(null);
    ig.reactWithHeart.mockResolvedValue(undefined);
    ai.wantsTheSameThing.mockResolvedValue(false);
    ai.continueConversation.mockResolvedValue(null);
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

  it('answers a comment whose typo was fixed after posting, once', async () => {
    const { user, account } = await setup();
    const automation = await createAutomation(
      user.id,
      input(account.id, { triggerKeywords: ['tax'] }),
    );
    const event = comment(account.id, { text: 'Tac' });
    await processCommentEvent(event);
    ig.getComment.mockResolvedValue({ text: 'Tac', mediaId: 'reel-1' });
    expect(await recheckEditedComments()).toEqual({ answered: 0 });
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();

    ig.getComment.mockResolvedValue({ text: 'TAX', mediaId: 'reel-1' });
    const runs = await Promise.all([recheckEditedComments(), recheckEditedComments()]);
    expect(runs.map((r) => r.answered).sort()).toEqual([0, 1]);
    await recheckEditedComments();
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(ig.sendPrivateReply.mock.calls[0]![0]).toBe(event.instagramCommentId);
    expect(
      await prisma.comment.findFirst({ where: { automationId: automation.id } }),
    ).toMatchObject({ text: 'TAX', matchedKeyword: 'tax' });
  });

  it('holds replies while Instagram access is lost and sends them after a reconnect', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { publicReplyEnabled: true, publicReplyMessages: ['Sent!'] }),
    );
    const lost = new InstagramAccessLostError('session invalidated');
    ig.replyToComment.mockRejectedValue(lost);
    ig.sendPrivateReply.mockRejectedValue(lost);
    await processCommentEvent(comment(account.id));
    await processCommentEvent(comment(account.id, { commenterIgUserId: 'fan2' }));
    await retryDueMessages();
    const where = { instagramAccountId: account.id };
    const held = await prisma.message.findMany({ where });
    expect(held.map((m) => [m.status, m.nextRetryAt, m.retryCount])).toEqual([
      ['RETRYING', null, 0],
      ['RETRYING', null, 0],
    ]);
    const warnings = { userId: user.id, type: 'INSTAGRAM_DISCONNECTED' } as const;
    expect(await prisma.notification.count({ where: warnings })).toBe(1);

    // One of them has been waiting for longer than Instagram allows.
    await prisma.message.update({
      where: { id: held[1]!.id },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) },
    });
    ig.replyToComment.mockReset().mockResolvedValue({ externalMessageId: 'r' });
    ig.sendPrivateReply.mockReset().mockResolvedValue({ externalMessageId: uid('m') });
    await resumeWaitingMessages(account.id);
    await retryDueMessages();
    await retryDueMessages();
    expect(ig.replyToComment).toHaveBeenCalledTimes(1);
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
    const after = await prisma.message.findMany({ where });
    expect(after.map((m) => m.status).sort()).toEqual(['FAILED', 'SENT']);
  });

  it('does not repeat a public reply when only the DM needs another try', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { publicReplyEnabled: true, publicReplyMessages: ['Sent!'] }),
    );
    ig.sendPrivateReply.mockRejectedValueOnce(new Error('temporary'));
    await processCommentEvent(comment(account.id));
    await prisma.message.updateMany({
      where: { instagramAccountId: account.id },
      data: { nextRetryAt: new Date(0) },
    });
    await retryDueMessages();
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(2);
    expect(ig.replyToComment).toHaveBeenCalledTimes(1);
  });

  it('stops rechecking comments once they can no longer be edited', async () => {
    const { user, account } = await setup();
    const automation = await createAutomation(user.id, input(account.id));
    await processCommentEvent(comment(account.id, { text: 'giude' }));
    await prisma.comment.updateMany({
      where: { automationId: automation.id },
      data: { createdAt: new Date(Date.now() - 60 * 60_000) },
    });
    ig.getComment.mockResolvedValue({ text: 'guide', mediaId: 'reel-1' });
    await recheckEditedComments();
    expect(ig.getComment).not.toHaveBeenCalled();
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();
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
    // The ask links to the profile, never to what they're being asked to follow for.
    expect(ig.sendMessage.mock.calls[0]![4]).toEqual([
      { label: 'Follow me', url: 'https://instagram.com/creator' },
    ]);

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

  it('answers replies to every story, and prefers an automation made for that story', async () => {
    const { user, account } = await setup();
    const story = { triggerType: 'STORY_REPLY', triggerOnAny: true, dmOncePerUser: false } as const;
    await createAutomation(
      user.id,
      input(account.id, { ...story, replyMessage: 'any story', reactWithHeart: true }),
    );
    await createAutomation(
      user.id,
      input(account.id, { ...story, postType: 'STORY', reelId: 's2', replyMessage: 'story two' }),
    );
    await webhook(account, storyReply('s1'));
    await webhook(account, storyReply('s2'));
    await webhook(account, storyReply('s3', '😍'));
    expect(dmTexts()).toEqual(['any story', 'story two', 'any story']);
    expect(ig.reactWithHeart).toHaveBeenCalledTimes(2);

    // An ordinary DM is not a story reply, and neither trigger answers comments.
    await webhook(account, { message: { mid: uid('mid'), text: 'hello' } });
    await processCommentEvent(comment(account.id));
    expect(ig.sendMessage).toHaveBeenCalledTimes(3);
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();
  });

  it('thanks people who mention the account in their story, once per delivery', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { triggerType: 'STORY_MENTION', triggerOnAny: true }),
    );
    const event = {
      message: { mid: uid('mid'), attachments: [{ type: 'story_mention', payload: { url: 'x' } }] },
    };
    await webhook(account, event);
    await webhook(account, event);
    expect(dmTexts()).toEqual(['Here you go fan_name']);
  });

  it('collects an email and phone number before sending the link', async () => {
    const { user, account } = await setup();
    const automation = await createAutomation(
      user.id,
      input(account.id, {
        triggerType: 'DM',
        askEmail: true,
        emailPrompt: 'email?',
        askPhone: true,
        phonePrompt: 'phone?',
        ctaLinkButtons: [LINK],
      }),
    );
    await processMessagingEvent(inbound(account, 'guide'));
    await processMessagingEvent(inbound(account, 'what?'));
    // A tap on an old button is not an answer.
    await webhook(account, { postback: { mid: uid('mid'), payload: 'OPENING_ASK' } });
    await processMessagingEvent(inbound(account, 'Sure, Fan@Example.com!'));
    await processMessagingEvent(inbound(account, '+353 87 123 4567'));
    expect(dmTexts()).toEqual([
      'email?',
      expect.stringContaining('look like an email'),
      'phone?',
      'Here you go fan_name',
    ]);
    expect(ig.sendMessage.mock.calls.at(-1)![4]).toEqual([LINK]);
    const lead = await prisma.lead.findFirstOrThrow({ where: { automationId: automation.id } });
    expect(lead).toMatchObject({ email: 'fan@example.com', phone: '+353871234567' });

    // Already known, so the next automation doesn't ask again.
    await createAutomation(
      user.id,
      input(account.id, { triggerType: 'DM', triggerKeywords: ['price'], askEmail: true }),
    );
    await processMessagingEvent(inbound(account, 'price'));
    expect(dmTexts().at(-1)).toBe('Here you go fan_name');
  });

  it('sends the link after two unusable answers or a skip', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, { triggerType: 'DM', askEmail: true, dmOncePerUser: false }),
    );
    for (const text of ['guide', 'nah', 'whatever']) {
      await processMessagingEvent(inbound(account, text));
    }
    expect(ig.sendMessage).toHaveBeenCalledTimes(3);
    expect(dmTexts().at(-1)).toBe('Here you go fan_name');
    for (const text of ['guide', 'skip']) await processMessagingEvent(inbound(account, text));
    expect(ig.sendMessage).toHaveBeenCalledTimes(5);
    expect(await prisma.lead.count({ where: { instagramAccountId: account.id } })).toBe(0);
  });

  it('skips the opening for people it already knows are followers', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, { ...GATED, dmOncePerUser: false }));
    ig.getFollowStatus.mockResolvedValue({ followsBusiness: true });
    await processCommentEvent(comment(account.id));
    expect(ig.sendPrivateReply.mock.calls[0]![1]).toBe('Tap below'); // never wrote to us yet
    await processMessagingEvent(inbound(account));
    await processCommentEvent(comment(account.id));
    expect(ig.sendPrivateReply.mock.calls[1]![1]).toBe('Here you go fan_name');
  });

  it('follows up once, only when the link was not tapped', async () => {
    const { user, account } = await setup();
    await createAutomation(
      user.id,
      input(account.id, {
        triggerType: 'DM',
        dmOncePerUser: false,
        ctaLinkButtons: [LINK],
        followUpEnabled: true,
        followUpMessage: 'still there?',
      }),
    );
    const due = () =>
      prisma.message.updateMany({
        where: { userId: user.id, followUpDueAt: { not: null } },
        data: { followUpDueAt: new Date(0) },
      });
    await processMessagingEvent(inbound(account, 'guide'));
    expect((await sendDueFollowUps()).sent).toBe(0); // not due yet
    await due();
    await sendDueFollowUps();
    await sendDueFollowUps();
    expect(dmTexts()).toEqual(['Here you go fan_name', 'still there?']);

    await processMessagingEvent(inbound(account, 'guide'));
    const url: string = ig.sendMessage.mock.calls.at(-1)![4][0].url;
    await resolveTrackedLink(url.split('/api/r/')[1]!, 'Mozilla/5.0 Instagram 400');
    await due();
    await sendDueFollowUps();
    expect(ig.sendMessage).toHaveBeenCalledTimes(3);
  });

  it('binds "next post" to the first post published after it was set up', async () => {
    const { user, account } = await setup();
    const automation = await createAutomation(
      user.id,
      input(account.id, { postType: 'NEXT', reelId: 'x', triggerOnAny: true, triggerKeywords: [] }),
    );
    const post = (id: string, offsetMs: number) => ({
      id,
      mediaType: 'CAROUSEL',
      thumbnailUrl: '',
      permalink: 'https://instagram.com/p/x',
      caption: id,
      timestamp: new Date(automation.nextPostSince!.getTime() + offsetMs).toISOString(),
    });
    ig.getMedia.mockResolvedValue([post('old', -5000)]);
    await processCommentEvent(comment(account.id, { reelId: 'old' }));
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();
    ig.getMedia.mockResolvedValue([post('second', 9000), post('first', 5000), post('old', -5000)]);
    await processCommentEvent(comment(account.id, { reelId: 'second' }));
    expect(ig.sendPrivateReply).not.toHaveBeenCalled();
    await processCommentEvent(comment(account.id, { reelId: 'first', text: 'nice' }));
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(1);
    const bound = await prisma.automation.findUniqueOrThrow({ where: { id: automation.id } });
    expect(bound).toMatchObject({ reelId: 'first', postType: 'CAROUSEL' });
  });

  it('uses AI only when no keyword matched, and only where it is on', async () => {
    const { user, account } = await setup();
    await createAutomation(user.id, input(account.id, { aiCoverage: true, dmOncePerUser: false }));
    await processCommentEvent(comment(account.id));
    expect(ai.wantsTheSameThing).not.toHaveBeenCalled();
    ai.wantsTheSameThing.mockResolvedValueOnce(true);
    await processCommentEvent(comment(account.id, { text: 'how do I get this?' }));
    await processCommentEvent(comment(account.id, { text: 'lol' }));
    expect(ig.sendPrivateReply).toHaveBeenCalledTimes(2);
  });

  it('continues a conversation on paid plans only', async () => {
    const { user, account } = await setup();
    const talk = { triggerType: 'DM', conversationEnabled: true } as const;
    await expect(createAutomation(user.id, input(account.id, talk))).rejects.toThrow(/Pro plan/);
    await prisma.user.update({
      where: { id: user.id },
      data: { subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' },
    });
    await createAutomation(user.id, input(account.id, talk));
    ai.continueConversation.mockResolvedValue('Yes, it is free.');
    await processMessagingEvent(inbound(account, 'guide'));
    await processMessagingEvent(inbound(account, 'is it free?'));
    expect(dmTexts()).toEqual(['Here you go fan_name', 'Yes, it is free.']);
  });

  it('keeps targets and keywords valid through partial updates', async () => {
    const { user, account } = await setup();
    const { id } = await createAutomation(user.id, input(account.id));
    await expect(updateAutomation(user.id, id, { triggerKeywords: [] })).rejects.toThrow(/keyword/);
    const moved = await updateAutomation(user.id, id, { triggerType: 'STORY_REPLY' });
    expect(moved).toMatchObject({ postType: 'ANY', reelId: 'ANY' });
  });
});
