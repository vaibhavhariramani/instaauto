import type {
  AnalyticsDto,
  AutomationCapabilitiesDto,
  AutomationDto,
  AutomationInsightsDto,
  ConversationDto,
  DashboardStatsDto,
  DirectMessageDto,
  InstagramAccountDto,
  LeadDto,
  MessageDto,
  NotificationDto,
  PostMediaDto,
  RecentCommentDto,
  ReelDto,
  StoryDto,
  TemplateDto,
  UserDto,
} from '@instaauto/shared';
import recorded from './fixtures.json';

export interface DemoData {
  /** When the recording was made. Every date moves forward by the time passed since. */
  recordedAt: string;
  /** Address the sample images were recorded from. */
  origin: string;
  user: UserDto;
  accounts: InstagramAccountDto[];
  reels: ReelDto[];
  posts: PostMediaDto[];
  stories: StoryDto[];
  comments: RecentCommentDto[];
  automations: AutomationDto[];
  capabilities: AutomationCapabilitiesDto;
  insights: Record<string, AutomationInsightsDto>;
  templates: TemplateDto[];
  messages: MessageDto[];
  conversations: ConversationDto[];
  threads: Record<string, DirectMessageDto[]>;
  leads: LeadDto[];
  notifications: NotificationDto[];
  dashboard: DashboardStatsDto;
  analytics: Record<AnalyticsDto['range'], AnalyticsDto>;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

const dayLabel = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** The recording, with dates moved to today and images pointing at this site. */
export function loadDemoData(): DemoData {
  const data = recorded as unknown as DemoData;
  const shift = Date.now() - new Date(data.recordedAt).getTime();
  const here = `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}`;

  const refresh = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (ISO_DATE.test(value)) return new Date(new Date(value).getTime() + shift).toISOString();
      return value.startsWith(data.origin) ? here + value.slice(data.origin.length) : value;
    }
    if (Array.isArray(value)) return value.map(refresh);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, refresh(v)]));
    }
    return value;
  };

  const fresh = refresh(data) as DemoData;
  // Chart labels are recorded as text ("Dec 9"), so they are rebuilt instead of moved.
  const { messagesTrend } = fresh.dashboard;
  messagesTrend.forEach((point, i) => {
    point.date = dayLabel(messagesTrend.length - 1 - i);
  });
  const { series } = fresh.analytics.daily;
  series.forEach((point, i) => {
    point.label = dayLabel(series.length - 1 - i);
  });
  return fresh;
}
