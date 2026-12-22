import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { AxiosError } from 'axios';
import type { AnalyticsDto, AutomationDto, MessageDto, TemplateDto } from '@instaauto/shared';
import { loadDemoData } from './fixtures';

/**
 * Stands in for the API in the public demo. Everything lives in this browser tab: edits work, and a
 * reload brings the sample data back.
 */
const db = loadDemoData();

let nextId = 1;
const newId = () => `demo-${nextId++}`;
const now = () => new Date().toISOString();

class DemoError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function find<T extends { id: string }>(list: T[], id: string | undefined): T {
  const item = list.find((entry) => entry.id === id);
  if (!item) throw new DemoError(404, 'Not found');
  return item;
}

function remove<T extends { id: string }>(list: T[], id: string | undefined): void {
  list.splice(list.indexOf(find(list, id)), 1);
}

function paginate<T>(items: T[], params: Params) {
  const page = Number(params.page ?? 1);
  const pageSize = Number(params.pageSize ?? 20);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
  };
}

function toCsv(rows: object[]): Blob {
  const cell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = rows.map((row) => Object.values(row).map(cell).join(','));
  return new Blob([[Object.keys(rows[0] ?? {}).join(','), ...lines].join('\n')], {
    type: 'text/csv',
  });
}

function syncAutomationCounts(): void {
  db.dashboard.totalAutomations = db.automations.length;
  db.dashboard.activeAutomations = db.automations.filter((a) => a.isActive).length;
}

/** What a real comment, story reply or DM would do: a DM, an inbox thread and a notification. */
function runAutomation(automation: AutomationDto, username: string, text: string): void {
  const wanted = automation.triggerKeywords;
  if (!automation.triggerOnAny && !wanted.some((k) => text.toLowerCase().includes(k))) return;

  const createdAt = now();
  automation.totalTriggers += 1;
  automation.totalDMsSent += 1;
  db.dashboard.commentsDetected += 1;
  db.dashboard.messagesSent += 1;

  const reply = automation.replyMessage.replaceAll('{{username}}', username);
  db.messages.unshift({
    id: newId(),
    automationId: automation.id,
    automationName: automation.name,
    recipientUsername: username,
    content: reply,
    status: 'DELIVERED',
    errorMessage: null,
    retryCount: 0,
    sentAt: createdAt,
    deliveredAt: createdAt,
    createdAt,
  });

  let conversation = db.conversations.find((c) => c.participantUsername === username);
  if (!conversation) {
    conversation = {
      id: newId(),
      participantIgUserId: newId(),
      participantUsername: username,
      lastMessageAt: createdAt,
      lastMessagePreview: null,
      lastMessageDirection: null,
    };
    db.threads[conversation.id] = [];
  }
  Object.assign(conversation, {
    lastMessageAt: createdAt,
    lastMessagePreview: reply,
    lastMessageDirection: 'OUTBOUND',
  });
  db.conversations = [conversation, ...db.conversations.filter((c) => c !== conversation)];
  db.threads[conversation.id]!.push(
    { id: newId(), direction: 'INBOUND', content: text, createdAt },
    { id: newId(), direction: 'OUTBOUND', content: reply, createdAt },
  );

  const notification = {
    id: newId(),
    type: 'KEYWORD_MATCHED' as const,
    title: 'Automation ran',
    message: `@${username} got a reply from "${automation.name}".`,
    isRead: false,
    metadata: null,
    createdAt,
  };
  db.notifications.unshift(notification);
  db.dashboard.recentActivity = db.notifications.slice(0, 8);
}

type Params = Record<string, string | number | undefined>;
interface Call {
  id?: string;
  subId?: string;
  body: Record<string, unknown>;
  params: Params;
}
type Handler = (call: Call) => unknown;

function filteredMessages({ status, search }: Params): MessageDto[] {
  const term = String(search ?? '').toLowerCase();
  return db.messages.filter(
    (m) =>
      (!status || status === 'ALL' || m.status === status) &&
      (!term || `${m.recipientUsername} ${m.content}`.toLowerCase().includes(term)),
  );
}

const session = () => ({ accessToken: 'demo', refreshToken: 'demo', user: db.user });
const onlyInRealApp: Handler = () => {
  throw new DemoError(400, 'This part is switched off in the demo.');
};

/** `:id` and `:sub` match one path segment each. The first matching route wins. */
const routes: [method: string, path: string, handler: Handler][] = [
  ['post', '/auth/refresh', session],
  ['post', '/auth/login', session],
  ['post', '/auth/register', session],
  ['post', '/auth/logout', () => null],

  ['get', '/me', () => db.user],
  ['patch', '/me', ({ body }) => (db.user = { ...db.user, ...body })],
  ['patch', '/me/notifications-prefs', ({ body }) => (db.user = { ...db.user, ...body })],
  ['post', '/me/complete-onboarding', () => db.user],
  ['delete', '/me', onlyInRealApp],

  ['get', '/instagram', () => db.accounts],
  ['post', '/instagram/connect', onlyInRealApp],
  ['post', '/instagram/:id/disconnect', onlyInRealApp],
  ['get', '/instagram/:id/reels', () => db.reels],
  ['get', '/instagram/:id/posts', () => db.posts],
  ['get', '/instagram/:id/stories', () => db.stories],
  ['get', '/instagram/:id/comments', () => db.comments],
  ['post', '/instagram/:id/comments/:sub/reply', () => ({ id: newId() })],

  ['get', '/automation', () => db.automations],
  ['get', '/automation/capabilities', () => db.capabilities],
  ['get', '/automation/:id', ({ id }) => find(db.automations, id)],
  [
    'get',
    '/automation/:id/insights',
    ({ id }) => {
      const { totalTriggers, totalDMsSent, totalLinkClicks } = find(db.automations, id);
      return {
        ...(db.insights[id!] ?? {
          ...Object.values(db.insights)[0],
          peopleReached: totalDMsSent,
          leads: 0,
          waiting: 0,
          sentLast7Days: totalDMsSent,
          failedLast7Days: 0,
          lastError: null,
        }),
        triggers: totalTriggers,
        dmsSent: totalDMsSent,
        linkClicks: totalLinkClicks,
      };
    },
  ],
  [
    'post',
    '/automation',
    ({ body }) => {
      const automation = {
        ...db.automations[0]!,
        ...body,
        id: newId(),
        totalTriggers: 0,
        totalDMsSent: 0,
        totalLinkClicks: 0,
        createdAt: now(),
        updatedAt: now(),
      } as AutomationDto;
      db.automations = [automation, ...db.automations];
      syncAutomationCounts();
      return automation;
    },
  ],
  [
    'put',
    '/automation/:id',
    ({ id, body }) => {
      const automation = Object.assign(find(db.automations, id), body, { updatedAt: now() });
      syncAutomationCounts();
      return automation;
    },
  ],
  [
    'post',
    '/automation/:id/duplicate',
    ({ id }) => {
      const original = find(db.automations, id);
      const copy = {
        ...original,
        id: newId(),
        name: `${original.name} (copy)`,
        isActive: false,
        totalTriggers: 0,
        totalDMsSent: 0,
        totalLinkClicks: 0,
        createdAt: now(),
      };
      db.automations = [copy, ...db.automations];
      syncAutomationCounts();
      return copy;
    },
  ],
  [
    'delete',
    '/automation/:id',
    ({ id }) => {
      remove(db.automations, id);
      syncAutomationCounts();
    },
  ],
  [
    'post',
    '/dev/simulate-comment',
    ({ body }) => {
      const automation = find(db.automations, String(body.automationId));
      runAutomation(automation, String(body.commenterUsername), String(body.commentText));
    },
  ],

  ['get', '/templates', () => db.templates],
  [
    'post',
    '/templates',
    ({ body }) => {
      const template = { ...body, id: newId(), usageCount: 0, createdAt: now(), updatedAt: now() };
      db.templates = [template as TemplateDto, ...db.templates];
      return template;
    },
  ],
  ['put', '/templates/:id', ({ id, body }) => Object.assign(find(db.templates, id), body)],
  ['delete', '/templates/:id', ({ id }) => remove(db.templates, id)],
  [
    'post',
    '/templates/:id/favorite',
    ({ id }) => {
      const template = find(db.templates, id);
      template.isFavorite = !template.isFavorite;
      return template;
    },
  ],
  [
    'post',
    '/templates/:id/duplicate',
    ({ id }) => {
      const original = find(db.templates, id);
      const copy = { ...original, id: newId(), name: `${original.name} (copy)`, usageCount: 0 };
      db.templates = [copy, ...db.templates];
      return copy;
    },
  ],

  ['get', '/messages', ({ params }) => paginate(filteredMessages(params), params)],
  ['get', '/messages/export', ({ params }) => toCsv(filteredMessages(params))],
  [
    'post',
    '/messages/:id/retry',
    ({ id }) => {
      Object.assign(find(db.messages, id), {
        status: 'DELIVERED',
        errorMessage: null,
        sentAt: now(),
        deliveredAt: now(),
      });
    },
  ],
  ['get', '/leads', () => db.leads],
  ['get', '/leads/export', () => toCsv(db.leads)],
  ['delete', '/leads/:id', ({ id }) => remove(db.leads, id)],

  ['get', '/conversations/:id', () => db.conversations],
  [
    'get',
    '/conversations/:id/:sub',
    ({ subId }) => ({
      conversation: find(db.conversations, subId),
      messages: db.threads[subId!] ?? [],
    }),
  ],

  ['get', '/analytics/dashboard', () => db.dashboard],
  ['get', '/analytics', ({ params }) => db.analytics[params.range as AnalyticsDto['range']]],

  [
    'get',
    '/notifications',
    ({ params }) => ({
      ...paginate(db.notifications, params),
      unreadCount: db.notifications.filter((n) => !n.isRead).length,
    }),
  ],
  [
    'post',
    '/notifications/read-all',
    () => {
      db.notifications.forEach((n) => (n.isRead = true));
    },
  ],
  [
    'post',
    '/notifications/:id/read',
    ({ id }) => {
      find(db.notifications, id).isRead = true;
    },
  ],

  ['get', '/billing/invoices', () => []],
];

const compiled = routes.map(([method, path, handler]) => ({
  method,
  handler,
  pattern: new RegExp(`^${path.replace(':id', '(?<id>[^/]+)').replace(':sub', '(?<sub>[^/]+)')}$`),
}));

function parseBody(data: unknown): Record<string, unknown> {
  if (typeof data !== 'string') return (data as Record<string, unknown>) ?? {};
  return data ? JSON.parse(data) : {};
}

export const demoAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const url = new URL(config.url ?? '', 'http://demo');
  const path = url.pathname.replace(/^\/api(?=\/)/, '');
  const method = (config.method ?? 'get').toLowerCase();
  const respond = (status: number, data: unknown): AxiosResponse => ({
    data,
    status,
    statusText: '',
    headers: {},
    config,
  });

  // Long enough for loading states to show, as they would with a real server.
  await new Promise((resolve) => setTimeout(resolve, 150));

  try {
    for (const route of compiled) {
      const match = route.method === method && route.pattern.exec(path);
      if (!match) continue;
      const result = route.handler({
        id: match.groups?.id,
        subId: match.groups?.sub,
        body: parseBody(config.data),
        params: (config.params as Params) ?? {},
      });
      // A copy, so React sees changed data as new objects.
      return respond(200, result instanceof Blob ? result : structuredClone(result ?? null));
    }
    throw new DemoError(404, 'This part is switched off in the demo.');
  } catch (err) {
    if (!(err instanceof DemoError)) throw err;
    const response = respond(err.status, { error: { message: err.message } });
    throw new AxiosError(err.message, AxiosError.ERR_BAD_REQUEST, config, null, response);
  }
};
