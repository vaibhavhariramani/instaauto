import { SubscriptionPlan, TemplateCategory } from './enums.js';

export const PLAN_TIERS: Record<
  SubscriptionPlan,
  {
    label: string;
    // ISO 4217, explicit per requirement 9 - every price below is in this currency. Changing it
    // is a Stripe-account/Price-object decision (settlement eligibility, international payments),
    // never a silent code assumption.
    currency: 'USD';
    priceMonthly: number;
    // 20% off (priceMonthly * 12), matching the "-20%" yearly toggle copy already on the pricing
    // page - a placeholder discount convention, not a verified business decision. Confirm/adjust
    // before enabling annual checkout.
    priceYearly: number;
    // -1 means unlimited (subject to system/abuse safeguards enforced elsewhere, not a quota).
    automationLimit: number;
    dmLimitPerMonth: number;
    instagramAccountLimit: number;
    features: string[];
    stripePriceIdMonthlyEnv: string;
    stripePriceIdYearlyEnv: string;
  }
> = {
  // Internal id stays STARTER (requirement 3: a stable id independent of display name/price) even
  // though this tier is now marketed as "Free" - renaming the enum itself would mean a migration
  // touching every existing User row for zero functional benefit.
  STARTER: {
    label: 'Free',
    currency: 'USD',
    priceMonthly: 0,
    priceYearly: 0,
    automationLimit: 2,
    dmLimitPerMonth: 500,
    instagramAccountLimit: 1,
    features: [
      '2 active automations',
      '500 DMs / month',
      '1 Instagram account',
      'Basic analytics',
      'Standard support',
      'InstaAuto branding on automated replies',
    ],
    stripePriceIdMonthlyEnv: 'STRIPE_PRICE_STARTER_MONTHLY',
    stripePriceIdYearlyEnv: 'STRIPE_PRICE_STARTER_YEARLY',
  },
  PRO: {
    label: 'Pro',
    currency: 'USD',
    priceMonthly: 15,
    priceYearly: 144,
    automationLimit: 15,
    dmLimitPerMonth: 5000,
    instagramAccountLimit: 3,
    features: [
      '15 active automations',
      '5,000 DMs / month',
      '3 Instagram accounts',
      'Advanced analytics',
      'No InstaAuto branding',
      'Priority support',
    ],
    stripePriceIdMonthlyEnv: 'STRIPE_PRICE_PRO_MONTHLY',
    stripePriceIdYearlyEnv: 'STRIPE_PRICE_PRO_YEARLY',
  },
  BUSINESS: {
    label: 'Business',
    currency: 'USD',
    priceMonthly: 39,
    priceYearly: 374,
    automationLimit: -1,
    dmLimitPerMonth: -1,
    instagramAccountLimit: -1,
    features: [
      'Unlimited automations',
      'Unlimited DMs',
      'Unlimited Instagram accounts',
      'Custom analytics and exports',
      'No InstaAuto branding',
      'Priority support',
    ],
    stripePriceIdMonthlyEnv: 'STRIPE_PRICE_BUSINESS_MONTHLY',
    stripePriceIdYearlyEnv: 'STRIPE_PRICE_BUSINESS_YEARLY',
  },
};

export const TEMPLATE_CATEGORY_META: Record<
  TemplateCategory,
  { label: string; icon: string; color: string }
> = {
  FREE_GUIDE: { label: 'Free Guide', icon: 'BookOpen', color: 'violet' },
  COURSE_LINK: { label: 'Course Link', icon: 'GraduationCap', color: 'blue' },
  DISCOUNT_CODE: { label: 'Discount Code', icon: 'Tag', color: 'emerald' },
  CONSULTATION: { label: 'Consultation', icon: 'CalendarClock', color: 'amber' },
  LEAD_MAGNET: { label: 'Lead Magnet', icon: 'Magnet', color: 'pink' },
  CUSTOM: { label: 'Custom', icon: 'Sparkles', color: 'slate' },
};

export const KEYWORD_SUGGESTIONS = [
  'send me',
  'guide',
  'ebook',
  'course',
  'pricing',
  'info',
  'link',
  'free',
];

export const TEMPLATE_VARIABLES = [
  { key: '{{username}}', description: "Commenter's Instagram username" },
  { key: '{{first_name}}', description: "Commenter's first name, if available" },
  { key: '{{reel_title}}', description: 'Caption/title of the Reel that was commented on' },
] as const;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_DAYS = 7;

// Meta retires each version about two years after release (v21.0 stops on 2027-01-21, v25.0 on
// 2028-07-29): https://developers.facebook.com/docs/graph-api/changelog/versions
export const META_GRAPH_API_VERSION = 'v25.0';
export const META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;

// Instagram API with Instagram Login (direct business login, no linked Facebook Page).
export const IG_OAUTH_AUTHORIZE_URL = 'https://www.instagram.com/oauth/authorize';
export const IG_OAUTH_TOKEN_URL = 'https://api.instagram.com/oauth/access_token';
export const IG_GRAPH_BASE_URL = `https://graph.instagram.com/${META_GRAPH_API_VERSION}`;
export const IG_GRAPH_OAUTH_BASE_URL = 'https://graph.instagram.com';

// Stored as Automation.reelId when postType is ANY - never a real Instagram media id.
export const ANY_MEDIA_ID = 'ANY';

// Instagram's own limits - see dmText.ts.
export const DM_TEXT_MAX_BYTES = 1000;
export const DM_BUTTON_TEXT_MAX_CHARS = 640;

export const MAX_DM_RETRY_ATTEMPTS = 5;
export const RETRY_BACKOFF_BASE_MINUTES = 2;
