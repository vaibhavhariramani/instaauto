import type {
  Automation,
  Conversation,
  DirectMessage,
  InstagramAccount,
  Message,
  Notification,
  Template,
  User,
} from '@prisma/client';
import type {
  AutomationDto,
  ConversationDto,
  DirectMessageDto,
  InstagramAccountDto,
  MessageDto,
  NotificationDto,
  TemplateDto,
  UserDto,
} from '@instaauto/shared';
import { config } from '../config/env';

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    timezone: user.timezone,
    theme: user.theme,
    onboardingCompleted: user.onboardingCompleted,
    subscriptionPlan: config.SELF_HOSTED ? 'BUSINESS' : user.subscriptionPlan,
    subscriptionStatus: user.subscriptionStatus,
    subscriptionCurrentPeriodEnd: user.subscriptionCurrentPeriodEnd?.toISOString() ?? null,
    emailOnDmFailed: user.emailOnDmFailed,
    emailOnDisconnect: user.emailOnDisconnect,
    emailWeeklyDigest: user.emailWeeklyDigest,
    isAdmin: user.isAdmin,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toInstagramAccountDto(account: InstagramAccount): InstagramAccountDto {
  return {
    id: account.id,
    username: account.username,
    name: account.name,
    profilePictureUrl: account.profilePictureUrl,
    followersCount: account.followersCount,
    status: account.status,
    accessLost: account.accessLostAt !== null,
    connectedAt: account.connectedAt.toISOString(),
    lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
    tokenExpiresAt: account.tokenExpiresAt?.toISOString() ?? null,
  };
}

export function toAutomationDto(automation: Automation): AutomationDto {
  return {
    id: automation.id,
    name: automation.name,
    instagramAccountId: automation.instagramAccountId,
    triggerType: automation.triggerType,
    postType: automation.postType,
    reelId: automation.reelId,
    reelThumbnailUrl: automation.reelThumbnailUrl,
    reelPermalink: automation.reelPermalink,
    reelCaption: automation.reelCaption,
    triggerKeywords: automation.triggerKeywords,
    matchType: automation.matchType,
    triggerOnAny: automation.triggerOnAny,
    aiCoverage: automation.aiCoverage,
    reactWithHeart: automation.reactWithHeart,
    replyMessage: automation.replyMessage,
    templateId: automation.templateId,
    publicReplyEnabled: automation.publicReplyEnabled,
    publicReplyMessages: automation.publicReplyMessages,
    requireFollowBeforeCta: automation.requireFollowBeforeCta,
    openingEnabled: automation.openingEnabled,
    followGateMessage: automation.followGateMessage,
    followAskMessage: automation.followAskMessage,
    askEmail: automation.askEmail,
    emailPrompt: automation.emailPrompt,
    askPhone: automation.askPhone,
    phonePrompt: automation.phonePrompt,
    followUpEnabled: automation.followUpEnabled,
    followUpMessage: automation.followUpMessage,
    followUpDelayMinutes: automation.followUpDelayMinutes,
    conversationEnabled: automation.conversationEnabled,
    conversationNotes: automation.conversationNotes,
    followButtonLabel: automation.followButtonLabel,
    sendCtaIfNeverFollows: automation.sendCtaIfNeverFollows,
    openingButtonLabel: automation.openingButtonLabel,
    ctaLinkButtons: Array.isArray(automation.ctaLinkButtons)
      ? (automation.ctaLinkButtons as { label: string; url: string }[])
      : [],
    trackLinkClicks: automation.trackLinkClicks,
    dmOncePerUser: automation.dmOncePerUser,
    ignoreCreatorComments: automation.ignoreCreatorComments,
    isActive: automation.isActive,
    totalTriggers: automation.totalTriggers,
    totalDMsSent: automation.totalDMsSent,
    totalLinkClicks: automation.totalLinkClicks,
    createdAt: automation.createdAt.toISOString(),
    updatedAt: automation.updatedAt.toISOString(),
  };
}

export function toTemplateDto(template: Template): TemplateDto {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    content: template.content,
    isFavorite: template.isFavorite,
    usageCount: template.usageCount,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  };
}

export function toMessageDto(message: Message & { automation: { name: string } }): MessageDto {
  return {
    id: message.id,
    automationId: message.automationId,
    automationName: message.automation.name,
    recipientUsername: message.recipientUsername,
    content: message.content,
    status: message.status,
    errorMessage: message.errorMessage,
    retryCount: message.retryCount,
    sentAt: message.sentAt?.toISOString() ?? null,
    deliveredAt: message.deliveredAt?.toISOString() ?? null,
    createdAt: message.createdAt.toISOString(),
  };
}

export function toNotificationDto(n: Notification): NotificationDto {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    isRead: n.isRead,
    metadata: (n.metadata as Record<string, unknown> | null) ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toConversationDto(c: Conversation): ConversationDto {
  return {
    id: c.id,
    participantIgUserId: c.participantIgUserId,
    participantUsername: c.participantUsername,
    lastMessageAt: c.lastMessageAt.toISOString(),
    lastMessagePreview: c.lastMessagePreview,
    lastMessageDirection: c.lastMessageDirection,
  };
}

export function toDirectMessageDto(m: DirectMessage): DirectMessageDto {
  return {
    id: m.id,
    direction: m.direction,
    content: m.content,
    createdAt: m.createdAt.toISOString(),
  };
}
