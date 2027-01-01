import type {
  InstagramAccountStatus,
  MatchType,
  MessageDirection,
  MessageStatus,
  NotificationType,
  PostType,
  SubscriptionPlan,
  SubscriptionStatus,
  TemplateCategory,
  Theme,
  TriggerType,
} from './enums.js';

export interface ApiErrorBody {
  error: {
    message: string;
    code?: string;
    fields?: Record<string, string>;
  };
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  timezone: string;
  theme: Theme;
  onboardingCompleted: boolean;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  subscriptionCurrentPeriodEnd: string | null;
  emailOnDmFailed: boolean;
  emailOnDisconnect: boolean;
  emailWeeklyDigest: boolean;
  isAdmin: boolean;
  createdAt: string;
}

export interface InstagramAccountDto {
  id: string;
  username: string;
  name: string;
  profilePictureUrl: string | null;
  followersCount: number;
  status: InstagramAccountStatus;
  /** Instagram stopped accepting the token. Nothing can be sent until the owner reconnects. */
  accessLost: boolean;
  connectedAt: string;
  lastSyncedAt: string | null;
  tokenExpiresAt: string | null;
}

export interface ReelDto {
  id: string;
  thumbnailUrl: string;
  permalink: string;
  caption: string;
  commentsCount: number;
  likeCount: number;
  timestamp: string;
}

/** Carousel/single-image feed posts, fetched separately from Reels for post automations. */
export interface PostMediaDto {
  id: string;
  postType: Extract<PostType, 'CAROUSEL' | 'POST'>;
  thumbnailUrl: string;
  permalink: string;
  caption: string;
  commentsCount: number;
  likeCount: number;
  timestamp: string;
}

export interface RecentCommentDto {
  id: string;
  text: string;
  username: string;
  timestamp: string;
  mediaId: string;
  mediaPermalink: string;
  mediaThumbnailUrl: string;
}

export interface AutomationDto {
  id: string;
  name: string;
  instagramAccountId: string;
  triggerType: TriggerType;
  postType: PostType;
  reelId: string;
  reelThumbnailUrl: string | null;
  reelPermalink: string | null;
  reelCaption: string | null;
  triggerKeywords: string[];
  matchType: MatchType;
  triggerOnAny: boolean;
  aiCoverage: boolean;
  reactWithHeart: boolean;
  replyMessage: string;
  templateId: string | null;
  publicReplyEnabled: boolean;
  publicReplyMessages: string[];
  requireFollowBeforeCta: boolean;
  openingEnabled: boolean;
  followGateMessage: string | null;
  followAskMessage: string | null;
  askEmail: boolean;
  emailPrompt: string | null;
  askPhone: boolean;
  phonePrompt: string | null;
  followUpEnabled: boolean;
  followUpMessage: string | null;
  followUpDelayMinutes: number;
  conversationEnabled: boolean;
  conversationNotes: string | null;
  followButtonLabel: string | null;
  sendCtaIfNeverFollows: boolean;
  openingButtonLabel: string | null;
  ctaLinkButtons: { label: string; url: string }[];
  trackLinkClicks: boolean;
  dmOncePerUser: boolean;
  ignoreCreatorComments: boolean;
  isActive: boolean;
  totalTriggers: number;
  totalDMsSent: number;
  /** Taps on tracked link buttons - only counted while trackLinkClicks is on. */
  totalLinkClicks: number;
  createdAt: string;
  updatedAt: string;
}

/** Numbers behind the Stats and Deliverability tabs of the automation editor. */
export interface AutomationInsightsDto {
  triggers: number;
  dmsSent: number;
  peopleReached: number;
  linkClicks: number;
  leads: number;
  waiting: number; // people part-way through the flow
  accountConnected: boolean;
  tokenExpiresAt: string | null;
  sentLast7Days: number;
  failedLast7Days: number;
  lastError: string | null;
  dmsUsedThisPeriod: number;
  dmLimit: number; // -1 means unlimited
}

export interface AutomationCapabilitiesDto {
  /** AI coverage and Conversation need an AI provider configured on the server. */
  aiAvailable: boolean;
  /** Conversation is a paid-plan feature. */
  conversationIncluded: boolean;
}

export interface StoryDto {
  id: string;
  thumbnailUrl: string;
  permalink: string;
  timestamp: string;
}

export interface LeadDto {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  automationName: string | null;
  createdAt: string;
}

export interface TemplateDto {
  id: string;
  name: string;
  category: TemplateCategory;
  content: string;
  isFavorite: boolean;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageDto {
  id: string;
  automationId: string;
  automationName: string;
  recipientUsername: string;
  content: string;
  status: MessageStatus;
  errorMessage: string | null;
  retryCount: number;
  sentAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface ConversationDto {
  id: string;
  participantIgUserId: string;
  participantUsername: string;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  lastMessageDirection: MessageDirection | null;
}

export interface DirectMessageDto {
  id: string;
  direction: MessageDirection;
  content: string;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface DashboardStatsDto {
  totalAutomations: number;
  activeAutomations: number;
  messagesSent: number;
  commentsDetected: number;
  successRate: number;
  messagesTrend: { date: string; sent: number; failed: number }[];
  recentActivity: NotificationDto[];
}

export interface AnalyticsDto {
  range: 'daily' | 'weekly' | 'monthly';
  series: { label: string; commentsDetected: number; dmsSent: number; dmsFailed: number }[];
  topKeywords: { keyword: string; count: number }[];
  mostActiveReel: { reelId: string; thumbnailUrl: string | null; triggerCount: number } | null;
  conversionRate: number;
  totalCommentsDetected: number;
  totalDmsSent: number;
}

export interface AuthTokensDto {
  accessToken: string;
  // Only meaningful to clients that manage their own refresh tokens (mobile,
  // for multi-account switching) - web relies on the httpOnly cookie instead.
  refreshToken: string;
  user: UserDto;
}

// ─── Admin ──────────────────────────────────────────────────────────────
// Deliberately excludes anything secret or credential-shaped (no access tokens, no password
// hashes, no Stripe secret-side fields) - see apps/functions/src/utils/adminMappers.ts.

export interface AdminUserListItemDto {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  isAdmin: boolean;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  connectedAccountsCount: number;
  activeAutomationsCount: number;
  dmsSentThisPeriod: number;
}

export interface AdminUserListResponseDto {
  items: AdminUserListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminConnectedAccountDto {
  id: string;
  username: string;
  status: InstagramAccountStatus;
  connectedAt: string;
  followersCount: number;
}

export interface AdminAutomationSummaryDto {
  id: string;
  name: string;
  isActive: boolean;
  totalTriggers: number;
  totalDMsSent: number;
}

export interface AdminUsageDayDto {
  date: string;
  commentsDetected: number;
  dmsSent: number;
  dmsFailed: number;
}

export interface AdminInvoiceDto {
  id: string;
  amountPaid: number;
  currency: string;
  status: string | null;
  createdAt: string;
  hostedInvoiceUrl: string | null;
}

export interface AdminAuditEventDto {
  action: string;
  createdAt: string;
}

export interface AdminActionLogDto {
  action: string;
  reason: string;
  actorEmail: string;
  createdAt: string;
}

export interface AdminUserDetailDto {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: string;
  isAdmin: boolean;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  subscriptionCurrentPeriodStart: string | null;
  subscriptionCurrentPeriodEnd: string | null;
  hasStripeCustomer: boolean;
  connectedAccounts: AdminConnectedAccountDto[];
  automations: AdminAutomationSummaryDto[];
  dmsSentThisPeriod: number;
  dmLimitPerMonth: number;
  usageHistory: AdminUsageDayDto[];
  recentInvoices: AdminInvoiceDto[];
  recentAuditEvents: AdminAuditEventDto[];
  recentAdminActions: AdminActionLogDto[];
}

export interface AdminAutomationListItemDto {
  id: string;
  name: string;
  isActive: boolean;
  totalTriggers: number;
  totalDMsSent: number;
  createdAt: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
}

export interface AdminAutomationListResponseDto {
  items: AdminAutomationListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminDashboardDto {
  totalUsers: number;
  newUsersLast7Days: number;
  newUsersLast30Days: number;
  planCounts: Record<SubscriptionPlan, number>;
  activePaidSubscriptions: number;
  pastDueSubscriptions: number;
  totalActiveAutomations: number;
  dmsSentLast30Days: number;
  /** Sum of priceMonthly across ACTIVE/TRIALING paid plans - an estimate, not verified revenue. */
  estimatedMrr: number;
}
