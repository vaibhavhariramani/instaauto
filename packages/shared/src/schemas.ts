import { z } from 'zod';
import { MatchType, PostType, SubscriptionPlan, TemplateCategory, Theme } from './enums.js';
import { dmTextProblem } from './dmText.js';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const adminUserListQuerySchema = paginationQuerySchema.extend({
  // 'PAID' is a meta-filter meaning "not STARTER" (Pro + Business combined) - there's no such
  // SubscriptionPlan value in the DB, it's translated in adminService.listUsers.
  plan: z.union([z.nativeEnum(SubscriptionPlan), z.literal('PAID')]).optional(),
  sortBy: z
    .enum(['name', 'plan', 'status', 'accounts', 'automations', 'dms', 'joined'])
    .default('joined'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminAutomationListQuerySchema = paginationQuerySchema.extend({
  sortBy: z.enum(['name', 'owner', 'status', 'triggers', 'dms', 'created']).default('triggers'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});
export type AdminAutomationListQuery = z.infer<typeof adminAutomationListQuerySchema>;

export const adminUpdateUserPlanSchema = z.object({
  plan: z.nativeEnum(SubscriptionPlan),
  reason: z
    .string()
    .trim()
    .min(10, "Explain why you're changing this user's plan (at least 10 characters)")
    .max(500),
});
export type AdminUpdateUserPlanInput = z.infer<typeof adminUpdateUserPlanSchema>;

export const googleLoginSchema = z.object({
  idToken: z.string().min(10, 'Missing Google ID token'),
});
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;

export const appleLoginSchema = z.object({
  identityToken: z.string().min(10, 'Missing Apple identity token'),
  // Apple only includes the name on the very first authorization - the client
  // passes it along that one time since the ID token itself never carries it.
  fullName: z.string().trim().max(160).optional().nullable(),
});
export type AppleLoginInput = z.infer<typeof appleLoginSchema>;

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password is too long');

export const emailRegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: passwordSchema,
  name: z.string().trim().min(1, 'Name is required').max(80),
});
export type EmailRegisterInput = z.infer<typeof emailRegisterSchema>;

export const emailLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
export type EmailLoginInput = z.infer<typeof emailLoginSchema>;

export const replyToCommentSchema = z.object({
  message: z.string().trim().min(1, 'Reply message is required').max(2200, 'Reply is too long'),
});
export type ReplyToCommentInput = z.infer<typeof replyToCommentSchema>;

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message is required').max(2200, 'Message is too long'),
});
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  timezone: z.string().min(1).max(100).optional(),
  theme: z.nativeEnum(Theme).optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const notificationPrefsSchema = z.object({
  emailOnDmFailed: z.boolean().optional(),
  emailOnDisconnect: z.boolean().optional(),
  emailWeeklyDigest: z.boolean().optional(),
});
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;

export const pushTokenSchema = z.object({
  token: z.string().min(1, 'token is required'),
});
export type PushTokenInput = z.infer<typeof pushTokenSchema>;

const keywordSchema = z
  .string()
  .trim()
  .min(1, 'Keyword cannot be empty')
  .max(60, 'Keyword is too long')
  .toLowerCase();

const automationBaseSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  instagramAccountId: z.string().min(1, 'Select an Instagram account'),
  postType: z.nativeEnum(PostType).default(PostType.REEL),
  // Ignored (forced to ANY_MEDIA_ID) when postType is ANY.
  reelId: z.string().min(1, 'Select a Reel or post'),
  reelThumbnailUrl: z.string().url().optional().nullable(),
  reelPermalink: z.string().url().optional().nullable(),
  reelCaption: z.string().max(2200).optional().nullable(),
  triggerKeywords: z
    .array(keywordSchema)
    .min(1, 'Add at least one trigger keyword')
    .max(20, 'Too many keywords'),
  matchType: z.nativeEnum(MatchType).default(MatchType.CONTAINS),
  replyMessage: z
    .string()
    .trim()
    .min(1, 'DM reply message is required')
    .max(1000, 'Message is too long (max 1000 characters)'),
  templateId: z.string().optional().nullable(),
  publicReplyEnabled: z.boolean().default(false),
  publicReplyMessages: z
    .array(z.string().trim().min(1).max(2200, 'Reply is too long (max 2200 characters)'))
    .max(10, 'Too many variations')
    .default([]),
  requireFollowBeforeCta: z.boolean().default(false),
  followGateMessage: z
    .string()
    .trim()
    .max(1000, 'Message is too long (max 1000 characters)')
    .optional()
    .nullable(),
  // A single clickable button opening the creator's own Instagram profile, shown on the
  // follow-ask message once they've replied and still aren't following yet.
  followButtonLabel: z
    .string()
    .trim()
    .max(20, 'Button label is too long (max 20 characters)')
    .optional()
    .nullable(),
  // "Send the link anyway" (true) after 24h vs "Only followers get the link" (false, waits
  // indefinitely) - see the scheduled resolveStaleFollowGates sweep.
  sendCtaIfNeverFollows: z.boolean().default(true),
  // Instagram caps a quick-reply button's title at 20 characters.
  openingButtonLabel: z
    .string()
    .trim()
    .max(20, 'Button label is too long (max 20 characters)')
    .optional()
    .nullable(),
  // Up to 3 real clickable link buttons on the final CTA message, instead of (or alongside) a
  // bare URL pasted into the text.
  ctaLinkButtons: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(20, 'Button label is too long (max 20 characters)'),
        // .url() alone also accepts schemes like javascript: and ftp:.
        url: z
          .string()
          .trim()
          .url('Enter a valid URL')
          .regex(/^https?:\/\//i, 'Links must start with https:// or http://'),
      }),
    )
    .max(3, 'Up to 3 link buttons')
    .default([]),
  // Sends link buttons through InstaAuto's redirect so taps can be counted per automation.
  trackLinkClicks: z.boolean().default(false),
  dmOncePerUser: z.boolean().default(true),
  ignoreCreatorComments: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

// Saving publicReplyEnabled=true with no publicReplyMessages used to be silently accepted — the
// backend just skips posting a public reply when there's nothing to post, with no error surfaced
// anywhere, so the toggle looked "on" but never actually did anything until re-saved with text.
function requirePublicReplyMessageWhenEnabled(data: {
  publicReplyEnabled?: boolean;
  publicReplyMessages?: string[];
}) {
  return !data.publicReplyEnabled || Boolean(data.publicReplyMessages?.length);
}
const publicReplyRefinement = {
  message: 'Add at least one public reply message, or turn off "Reply to the comment publicly"',
  path: ['publicReplyMessages'],
};

// Same shape of bug as the public-reply one above, for the "ask them to follow first" gate.
function requireFollowGateMessageWhenEnabled(data: {
  requireFollowBeforeCta?: boolean;
  followGateMessage?: string | null;
}) {
  return (
    !data.requireFollowBeforeCta ||
    Boolean(data.followGateMessage && data.followGateMessage.trim().length > 0)
  );
}
const followGateRefinement = {
  message: 'Add a follow-ask message, or turn off "Require follow before sending the DM"',
  path: ['followGateMessage'],
};

// Partial updates only carry the changed fields, so each text is checked when it is present.
function checkDmTextLimits(
  data: {
    replyMessage?: string;
    followGateMessage?: string | null;
    requireFollowBeforeCta?: boolean;
    openingButtonLabel?: string | null;
    ctaLinkButtons?: unknown[];
  },
  ctx: z.RefinementCtx,
) {
  if (data.replyMessage) {
    const hasButtons =
      Boolean(data.ctaLinkButtons?.length) ||
      Boolean(data.openingButtonLabel && !data.requireFollowBeforeCta);
    const problem = dmTextProblem(data.replyMessage, hasButtons);
    if (problem) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem, path: ['replyMessage'] });
    }
  }
  if (data.requireFollowBeforeCta && data.followGateMessage) {
    // The pre-check message always carries a button.
    const problem = dmTextProblem(data.followGateMessage, true);
    if (problem) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem, path: ['followGateMessage'] });
    }
  }
}

export const automationSchema = automationBaseSchema
  .refine(requirePublicReplyMessageWhenEnabled, publicReplyRefinement)
  .refine(requireFollowGateMessageWhenEnabled, followGateRefinement)
  .superRefine(checkDmTextLimits);
export type AutomationInput = z.infer<typeof automationSchema>;
export const updateAutomationSchema = automationBaseSchema
  .partial()
  .refine(requirePublicReplyMessageWhenEnabled, publicReplyRefinement)
  .refine(requireFollowGateMessageWhenEnabled, followGateRefinement)
  .superRefine(checkDmTextLimits);
export type UpdateAutomationInput = z.infer<typeof updateAutomationSchema>;

export const templateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  category: z.nativeEnum(TemplateCategory).default(TemplateCategory.CUSTOM),
  content: z.string().trim().min(1, 'Content is required').max(1000),
  isFavorite: z.boolean().default(false),
});
export type TemplateInput = z.infer<typeof templateSchema>;
export const updateTemplateSchema = templateSchema.partial();
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

export const messagesQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['ALL', 'PENDING', 'SENT', 'DELIVERED', 'FAILED', 'RETRYING']).default('ALL'),
  automationId: z.string().optional(),
});
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;

export const messagesExportQuerySchema = messagesQuerySchema.omit({ page: true, pageSize: true });
export type MessagesExportQuery = z.infer<typeof messagesExportQuerySchema>;

export const analyticsQuerySchema = z.object({
  range: z.enum(['daily', 'weekly', 'monthly']).default('daily'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

export const instagramOAuthCallbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});
export type InstagramOAuthCallbackInput = z.infer<typeof instagramOAuthCallbackSchema>;

// STARTER (the free plan) deliberately excluded - it's the no-payment default every account
// already starts on, so there's nothing to check out for. "Downgrading" to it means cancelling
// whatever paid subscription is active (via the billing portal), not creating a $0 checkout.
export const createCheckoutSessionSchema = z.object({
  plan: z.enum(['PRO', 'BUSINESS']),
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
});
export type CreateCheckoutSessionInput = z.infer<typeof createCheckoutSessionSchema>;

export const simulateCommentSchema = z.object({
  automationId: z.string().min(1),
  commenterUsername: z.string().trim().min(1).max(60).default('curious_follower'),
  commentText: z.string().trim().min(1).max(300),
});
export type SimulateCommentInput = z.infer<typeof simulateCommentSchema>;
