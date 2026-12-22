import {
  DEFAULT_EMAIL_PROMPT,
  DEFAULT_FOLLOW_ASK_MESSAGE,
  DEFAULT_FOLLOW_UP_MESSAGE,
  DEFAULT_OPENING_BUTTON_LABEL,
  DEFAULT_OPENING_MESSAGE,
  DEFAULT_PHONE_PROMPT,
  MatchType,
  PostType,
  TriggerType,
  type AutomationDto,
  type AutomationInput,
} from '@instaauto/shared';

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  COMMENT: 'Post / Reel',
  STORY_REPLY: 'Story reply',
  STORY_MENTION: 'Story mention',
  DM: 'DM keyword',
};

export const DEFAULT_PUBLIC_REPLIES = [
  'Sent you a DM! 📩',
  'Check your inbox 💌',
  'Just messaged you the details ✨',
];

export function newAutomation(triggerType: TriggerType): AutomationInput {
  const isStory = triggerType === 'STORY_REPLY' || triggerType === 'STORY_MENTION';
  return {
    name: '',
    instagramAccountId: '',
    triggerType,
    postType: PostType.ANY,
    reelId: PostType.ANY,
    triggerKeywords: [],
    // "Every story" is the point of a story automation, so it starts by answering everything.
    triggerOnAny: isStory,
    aiCoverage: false,
    reactWithHeart: isStory,
    matchType: MatchType.CONTAINS,
    replyMessage: '',
    publicReplyEnabled: false,
    publicReplyMessages: [],
    openingEnabled: triggerType === 'COMMENT',
    followGateMessage: DEFAULT_OPENING_MESSAGE,
    openingButtonLabel: DEFAULT_OPENING_BUTTON_LABEL,
    requireFollowBeforeCta: false,
    followAskMessage: DEFAULT_FOLLOW_ASK_MESSAGE,
    followButtonLabel: 'Follow me',
    askEmail: false,
    emailPrompt: DEFAULT_EMAIL_PROMPT,
    askPhone: false,
    phonePrompt: DEFAULT_PHONE_PROMPT,
    sendCtaIfNeverFollows: true,
    followUpEnabled: false,
    followUpMessage: DEFAULT_FOLLOW_UP_MESSAGE,
    followUpDelayMinutes: 60,
    conversationEnabled: false,
    conversationNotes: '',
    ctaLinkButtons: [],
    trackLinkClicks: true,
    // One reply per person would mean a fan only ever hears back about one story.
    dmOncePerUser: triggerType === 'COMMENT',
    ignoreCreatorComments: true,
    isActive: true,
  };
}

export function fromDto(dto: AutomationDto): AutomationInput {
  const defaults = newAutomation(dto.triggerType);
  // Older automations could have a plain reply button without an opening - keep it as it was.
  const hasOpening = needsOpening(dto) || dto.openingEnabled;
  return {
    name: dto.name,
    instagramAccountId: dto.instagramAccountId,
    triggerType: dto.triggerType,
    postType: dto.postType,
    reelId: dto.reelId,
    reelThumbnailUrl: dto.reelThumbnailUrl,
    reelPermalink: dto.reelPermalink,
    reelCaption: dto.reelCaption,
    triggerKeywords: dto.triggerKeywords,
    triggerOnAny: dto.triggerOnAny,
    aiCoverage: dto.aiCoverage,
    reactWithHeart: dto.reactWithHeart,
    matchType: dto.matchType,
    replyMessage: dto.replyMessage,
    templateId: dto.templateId,
    publicReplyEnabled: dto.publicReplyEnabled,
    publicReplyMessages: dto.publicReplyMessages,
    openingEnabled: dto.openingEnabled,
    followGateMessage: dto.followGateMessage ?? defaults.followGateMessage,
    openingButtonLabel: dto.openingButtonLabel ?? (hasOpening ? defaults.openingButtonLabel : ''),
    requireFollowBeforeCta: dto.requireFollowBeforeCta,
    followAskMessage: dto.followAskMessage ?? defaults.followAskMessage,
    followButtonLabel: dto.followButtonLabel ?? defaults.followButtonLabel,
    askEmail: dto.askEmail,
    emailPrompt: dto.emailPrompt ?? defaults.emailPrompt,
    askPhone: dto.askPhone,
    phonePrompt: dto.phonePrompt ?? defaults.phonePrompt,
    sendCtaIfNeverFollows: dto.sendCtaIfNeverFollows,
    followUpEnabled: dto.followUpEnabled,
    followUpMessage: dto.followUpMessage ?? defaults.followUpMessage,
    followUpDelayMinutes: dto.followUpDelayMinutes,
    conversationEnabled: dto.conversationEnabled,
    conversationNotes: dto.conversationNotes ?? '',
    ctaLinkButtons: dto.ctaLinkButtons,
    trackLinkClicks: dto.trackLinkClicks,
    dmOncePerUser: dto.dmOncePerUser,
    ignoreCreatorComments: dto.ignoreCreatorComments,
    isActive: dto.isActive,
  };
}

/** Steps that wait for an answer can only follow an opening the person has responded to. */
export function needsOpening(
  v: Pick<AutomationInput, 'requireFollowBeforeCta' | 'askEmail' | 'askPhone'>,
): boolean {
  return v.requireFollowBeforeCta || v.askEmail || v.askPhone;
}

/** Someone who writes to you has already opened the chat, so only comments get an opening. */
export function showsOpening(v: AutomationInput): boolean {
  return v.triggerType === 'COMMENT' && (v.openingEnabled || needsOpening(v));
}

export function realLinks(v: AutomationInput) {
  return (v.ctaLinkButtons ?? [])
    .map((b) => ({ label: b.label.trim(), url: b.url.trim() }))
    .filter((b) => b.label || b.url);
}

export function countSteps(v: AutomationInput): number {
  return [
    v.requireFollowBeforeCta,
    v.askEmail,
    v.askPhone,
    v.followUpEnabled,
    v.conversationEnabled,
  ].filter(Boolean).length;
}

/** What gets validated and saved: blank rows dropped, and nothing stored for steps that are off. */
export function sanitize(v: AutomationInput): AutomationInput {
  const links = realLinks(v);
  const text = (value: string | null | undefined, on: boolean) => (on && value?.trim()) || null;
  const isComment = v.triggerType === 'COMMENT';
  return {
    ...v,
    // A mention has no text, so there is nothing for keywords or AI to read.
    triggerOnAny: v.triggerOnAny || v.triggerType === 'STORY_MENTION',
    aiCoverage: v.aiCoverage && !v.triggerOnAny && v.triggerType !== 'STORY_MENTION',
    reactWithHeart: v.reactWithHeart && !isComment,
    publicReplyEnabled: v.publicReplyEnabled && isComment,
    publicReplyMessages: (v.publicReplyMessages ?? []).map((m) => m.trim()).filter(Boolean),
    ctaLinkButtons: links,
    // The server requires an opening text whenever the follow step is on, whatever the trigger.
    followGateMessage:
      text(v.followGateMessage, showsOpening(v)) ??
      (v.requireFollowBeforeCta ? DEFAULT_OPENING_MESSAGE : null),
    openingButtonLabel: text(v.openingButtonLabel, showsOpening(v) || links.length === 0),
    followAskMessage: text(v.followAskMessage, v.requireFollowBeforeCta),
    followButtonLabel: text(v.followButtonLabel, v.requireFollowBeforeCta),
    emailPrompt: text(v.emailPrompt, v.askEmail),
    phonePrompt: text(v.phonePrompt, v.askPhone),
    followUpEnabled: v.followUpEnabled && links.length > 0,
    followUpMessage: text(v.followUpMessage, v.followUpEnabled),
    conversationNotes: text(v.conversationNotes, v.conversationEnabled),
  };
}
