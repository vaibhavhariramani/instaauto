import bcrypt from 'bcryptjs';
import type { Prisma, PrismaClient } from '@prisma/client';
import { encryptSecret } from '../lib/crypto';
import { sampleImage } from './sampleImage';

/** Public on purpose: these only exist where someone ran the seed or set SEED_DEMO=true. */
export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_PASSWORD = 'instaauto-demo';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ANALYTICS_DAYS = 120;

const PEOPLE = [
  'nadia.bakes',
  'theo.on.trails',
  'studio.wren',
  'priya_sketches',
  'coach.elliot',
  'the.plant.shelf',
  'omar.lifts',
  'june_and_paper',
  'kitcheniris',
  'ravi.makes.apps',
  'slowmornings.co',
  'tilda.travels',
];

const THREADS: {
  person: number;
  minutesAgo: number;
  lines: [from: 'them' | 'us', text: string][];
}[] = [
  {
    person: 0,
    minutesAgo: 4,
    lines: [
      ['them', 'guide please!'],
      ['us', "Hey Nadia 👋 Tap below and I'll send it straight over."],
      ['them', 'Send me the guide'],
      ['us', "Here's the 10-minute weekly planning guide 👇"],
      ['them', 'This is exactly what I needed, thank you! 🙌'],
    ],
  },
  {
    person: 1,
    minutesAgo: 26,
    lines: [
      ['them', 'Replied to your story: how do you stay so consistent?'],
      ['us', 'So glad it helped! ❤️ I put the whole routine in one page, want it?'],
      ['them', 'yes please'],
    ],
  },
  {
    person: 2,
    minutesAgo: 71,
    lines: [
      ['them', 'pricing'],
      ['us', 'Happy to share! What email should I send the rate card to?'],
      ['them', 'hello@studiowren.example'],
      ['us', 'Sent! The rate card is also here 👇'],
    ],
  },
  {
    person: 3,
    minutesAgo: 190,
    lines: [
      ['them', 'course'],
      ['us', "You're on the list 🎉 Early-bird price is locked in for 48 hours."],
      ['them', 'Is there a payment plan?'],
    ],
  },
  {
    person: 4,
    minutesAgo: 320,
    lines: [
      ['them', 'Mentioned you in their story'],
      ['us', 'You just made my day, thank you for sharing! 🧡 Here is 15% off as a thank you.'],
    ],
  },
  {
    person: 5,
    minutesAgo: 540,
    lines: [
      ['them', 'discount'],
      ['us', 'Use code REEL20 for 20% off, valid until Sunday.'],
      ['them', 'Worked perfectly 🌿'],
    ],
  },
  {
    person: 6,
    minutesAgo: 1500,
    lines: [
      ['them', 'guide'],
      ['us', "Here's the 10-minute weekly planning guide 👇"],
    ],
  },
  {
    person: 7,
    minutesAgo: 1900,
    lines: [
      ['them', 'lessons'],
      ['us', 'Here is the full write-up of all five lessons 👇'],
      ['them', 'Number 3 hit hard 😅'],
    ],
  },
];

/**
 * Fills an empty database with one believable creator account, so every screen has something to
 * show. Does nothing if the demo user is already there.
 */
export async function seedDemo(prisma: PrismaClient): Promise<boolean> {
  if (await prisma.user.findUnique({ where: { email: DEMO_EMAIL } })) return false;

  const now = Date.now();
  const user = await prisma.user.create({
    data: {
      email: DEMO_EMAIL,
      name: 'Maya Rivers',
      passwordHash: await bcrypt.hash(DEMO_PASSWORD, 10),
      avatarUrl: sampleImage('avatar'),
      timezone: 'UTC',
      onboardingCompleted: true,
      subscriptionPlan: 'BUSINESS',
      subscriptionStatus: 'ACTIVE',
      subscriptionCurrentPeriodEnd: new Date(now + 30 * DAY),
    },
  });

  const account = await prisma.instagramAccount.create({
    data: {
      userId: user.id,
      instagramBusinessId: `mock-ig-business-${now}`,
      facebookPageId: `mock-fb-page-${now}`,
      username: 'demo.creator',
      name: 'Maya Rivers',
      profilePictureUrl: sampleImage('avatar'),
      followersCount: 24831,
      accessTokenEncrypted: encryptSecret('mock-long-lived-token'),
      tokenExpiresAt: new Date(now + 60 * DAY),
      status: 'CONNECTED',
    },
  });

  await prisma.template.createMany({
    data: [
      {
        name: 'Free guide',
        category: 'FREE_GUIDE',
        content:
          "Hey {{username}} 👋 Thanks for commenting! Here's the guide: https://example.com/guide",
        isFavorite: true,
        usageCount: 412,
      },
      {
        name: 'Course waitlist',
        category: 'COURSE_LINK',
        content:
          "Hi {{username}}! 🎉 You're on the list. Early-bird price: https://example.com/course",
        usageCount: 186,
      },
      {
        name: '20% off code',
        category: 'DISCOUNT_CODE',
        content: 'Hey {{username}}, use code REEL20 for 20% off: https://example.com/shop',
        isFavorite: true,
        usageCount: 97,
      },
      {
        name: 'Book a call',
        category: 'CONSULTATION',
        content:
          "Hi {{username}}! Let's talk. Grab a free 15-minute slot: https://example.com/book",
        usageCount: 38,
      },
    ].map((template) => ({ ...template, userId: user.id }) as Prisma.TemplateCreateManyInput),
  });

  const automation = (
    name: string,
    totals: [triggers: number, sent: number, clicks: number],
    daysAgo: number,
    data: Partial<Prisma.AutomationUncheckedCreateInput>,
  ) =>
    prisma.automation.create({
      data: {
        userId: user.id,
        instagramAccountId: account.id,
        name,
        reelId: 'ANY',
        triggerKeywords: [],
        replyMessage: "Here's the link you asked for 👇",
        trackLinkClicks: true,
        totalTriggers: totals[0],
        totalDMsSent: totals[1],
        totalLinkClicks: totals[2],
        createdAt: new Date(now - daysAgo * DAY),
        ...data,
      },
    });

  // Oldest first: the list shows the newest on top.
  const discount = await automation('DM keyword: discount', [97, 95, 61], 80, {
    triggerType: 'DM',
    postType: 'ANY',
    triggerKeywords: ['discount', 'code'],
    replyMessage: 'Use code REEL20 for 20% off, valid until Sunday.',
    ctaLinkButtons: [{ label: 'Shop now', url: 'https://example.com/shop' }],
    isActive: false,
  });
  const mentions = await automation('Thank story mentions', [64, 64, 29], 60, {
    triggerType: 'STORY_MENTION',
    postType: 'ANY',
    triggerOnAny: true,
    reactWithHeart: true,
    replyMessage: 'You just made my day, thank you for sharing! 🧡 Here is 15% off as a thank you.',
    ctaLinkButtons: [{ label: 'Use my discount', url: 'https://example.com/shop' }],
  });
  const lessons = await automation('5 lessons carousel', [143, 137, 88], 45, {
    postType: 'CAROUSEL',
    reelId: 'mock-carousel-18000000000000001',
    reelThumbnailUrl: sampleImage('carousel1'),
    reelPermalink: 'https://instagram.com/p/mockcarousel1',
    reelCaption: '5 lessons from my first year in business (swipe). Comment "lessons"',
    triggerKeywords: ['lessons'],
    replyMessage: 'Here is the full write-up of all five lessons 👇',
    ctaLinkButtons: [{ label: 'Read the lessons', url: 'https://example.com/lessons' }],
  });
  const rateCard = await automation('Rate card with email', [128, 119, 84], 30, {
    postType: 'REEL',
    reelId: 'mock-reel-18000000000000003',
    reelThumbnailUrl: sampleImage('reel3'),
    reelPermalink: 'https://instagram.com/reel/mock3',
    reelCaption: '3 pricing mistakes creators make (comment "pricing" for my rate card)',
    triggerKeywords: ['pricing', 'rates'],
    openingEnabled: true,
    followGateMessage: 'Happy to share! Tap below and I will get it ready.',
    openingButtonLabel: 'Get the rate card',
    askEmail: true,
    emailPrompt: 'What email should I send the rate card to?',
    replyMessage: 'Sent! The rate card is also here 👇',
    ctaLinkButtons: [{ label: 'Open rate card', url: 'https://example.com/rates' }],
  });
  const stories = await automation('Reply to every story', [211, 204, 132], 21, {
    triggerType: 'STORY_REPLY',
    postType: 'ANY',
    triggerOnAny: true,
    reactWithHeart: true,
    replyMessage: 'So glad it helped! ❤️ I put the whole routine in one page 👇',
    ctaLinkButtons: [{ label: 'See my routine', url: 'https://example.com/routine' }],
  });
  const course = await automation('Course launch', [286, 271, 163], 12, {
    postType: 'REEL',
    reelId: 'mock-reel-18000000000000002',
    reelThumbnailUrl: sampleImage('reel2'),
    reelPermalink: 'https://instagram.com/reel/mock2',
    reelCaption: 'My full course is finally here 🚀 comment "course" to get on the waitlist',
    triggerKeywords: ['course', 'waitlist'],
    replyMessage: "You're on the list 🎉 Early-bird price is locked in for 48 hours.",
    ctaLinkButtons: [{ label: 'See the course', url: 'https://example.com/course' }],
    followUpEnabled: true,
    followUpMessage: 'Still thinking it over? The early-bird price ends tonight.',
    followUpDelayMinutes: 240,
  });
  const guide = await automation('Free weekly planning guide', [534, 508, 371], 5, {
    postType: 'REEL',
    reelId: 'mock-reel-18000000000000001',
    reelThumbnailUrl: sampleImage('reel1'),
    reelPermalink: 'https://instagram.com/reel/mock1',
    reelCaption: 'The one habit that changed everything for my business 👇 comment "guide"',
    triggerKeywords: ['guide', 'send me'],
    publicReplyEnabled: true,
    publicReplyMessages: ['Just sent it to your DMs! 📩', 'Check your messages 🙌'],
    openingEnabled: true,
    requireFollowBeforeCta: true,
    followGateMessage: "Hey {{username}} 👋 Tap below and I'll send it straight over.",
    openingButtonLabel: 'Send me the guide',
    followAskMessage: 'One quick thing: follow along so you catch the next one too.',
    followButtonLabel: 'Visit profile',
    replyMessage: "Here's the 10-minute weekly planning guide 👇",
    ctaLinkButtons: [{ label: 'Open the guide', url: 'https://example.com/guide' }],
  });

  for (const { person, minutesAgo, lines } of THREADS) {
    const at = (i: number) => new Date(now - (minutesAgo + (lines.length - 1 - i) * 2) * MINUTE);
    const [lastFrom, lastText] = lines[lines.length - 1]!;
    await prisma.conversation.create({
      data: {
        instagramAccountId: account.id,
        participantIgUserId: `mock-person-${person}`,
        participantUsername: PEOPLE[person]!,
        lastMessageAt: at(lines.length - 1),
        lastMessagePreview: lastText,
        lastMessageDirection: lastFrom === 'us' ? 'OUTBOUND' : 'INBOUND',
        directMessages: {
          create: lines.map(([from, content], i) => ({
            direction: from === 'us' ? ('OUTBOUND' as const) : ('INBOUND' as const),
            content,
            externalMessageId: `demo-${user.id}-${person}-${i}`,
            createdAt: at(i),
          })),
        },
      },
    });
  }

  const senders = [guide, course, stories, rateCard, lessons, mentions, discount];
  await prisma.message.createMany({
    data: Array.from({ length: 64 }, (_, i) => {
      const failed = i % 17 === 9;
      const source = senders[(i * 5 + (i % 3)) % senders.length]!;
      const createdAt = new Date(now - (i * 97 + 4) * MINUTE);
      return {
        userId: user.id,
        automationId: source.id,
        instagramAccountId: account.id,
        recipientIgUserId: `mock-person-${i % PEOPLE.length}`,
        recipientUsername: PEOPLE[i % PEOPLE.length]!,
        content: source.replyMessage,
        status: failed ? ('FAILED' as const) : ('DELIVERED' as const),
        errorMessage: failed ? 'This person only accepts messages from people they follow.' : null,
        retryCount: failed ? 2 : 0,
        sentAt: failed ? null : createdAt,
        deliveredAt: failed ? null : createdAt,
        createdAt,
      };
    }),
  });

  const keywordCounts: [string, string, number][] = [
    [guide.id, 'guide', 86],
    [course.id, 'course', 57],
    [lessons.id, 'lessons', 34],
    [rateCard.id, 'pricing', 29],
    [guide.id, 'send me', 18],
  ];
  await prisma.comment.createMany({
    data: keywordCounts.flatMap(([automationId, keyword, count]) =>
      Array.from({ length: count }, (_, i) => ({
        automationId,
        instagramCommentId: `demo-${user.id}-${keyword}-${i}`,
        commenterIgUserId: `mock-person-${i % PEOPLE.length}`,
        commenterUsername: PEOPLE[i % PEOPLE.length]!,
        text: keyword,
        matchedKeyword: keyword,
        processedAt: new Date(now - i * 5 * HOUR),
      })),
    ),
  });

  const leads: [person: number, email: string | null, phone: string | null, hoursAgo: number][] = [
    [2, 'hello@studiowren.example', null, 1],
    [8, 'iris@kitcheniris.example', '+1 555 0142', 7],
    [9, 'ravi@makesapps.example', null, 19],
    [10, 'team@slowmornings.example', '+1 555 0177', 31],
    [11, 'tilda@travels.example', null, 52],
    [4, null, '+1 555 0119', 75],
  ];
  await prisma.lead.createMany({
    data: leads.map(([person, email, phone, hoursAgo]) => ({
      instagramAccountId: account.id,
      automationId: rateCard.id,
      participantIgUserId: `mock-person-${person}`,
      username: PEOPLE[person]!,
      email,
      phone,
      createdAt: new Date(now - hoursAgo * HOUR),
    })),
  });

  // A gentle upward trend with quieter weekdays, the same on every run.
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  await prisma.analyticsDaily.createMany({
    data: Array.from({ length: ANALYTICS_DAYS }, (_, daysAgo) => {
      const date = new Date(today.getTime() - daysAgo * DAY);
      const weekend = [0, 6].includes(date.getUTCDay()) ? 14 : 0;
      const wave = Math.round(6 * Math.sin(daysAgo * 1.7) + 4 * Math.cos(daysAgo * 0.6));
      const commentsDetected = Math.max(4, 58 - Math.round(daysAgo * 0.38) + weekend + wave);
      const dmsFailed = daysAgo % 4 === 1 ? 2 : daysAgo % 3 === 0 ? 1 : 0;
      return {
        userId: user.id,
        date,
        commentsDetected,
        dmsSent: commentsDetected - dmsFailed - 1,
        dmsFailed,
        uniqueUsersReached: Math.round(commentsDetected * 0.9),
      };
    }),
  });

  const notifications: [Prisma.NotificationCreateManyInput['type'], string, string, number][] = [
    ['KEYWORD_MATCHED', 'Keyword matched', `@${PEOPLE[0]} commented "guide" on your Reel.`, 5],
    ['KEYWORD_MATCHED', 'Story reply answered', `@${PEOPLE[1]} replied to your story.`, 26],
    ['KEYWORD_MATCHED', 'New lead', `@${PEOPLE[2]} shared an email address.`, 71],
    [
      'DM_FAILED',
      'DM not delivered',
      `@${PEOPLE[9]} only accepts messages from people they follow.`,
      160,
    ],
    ['KEYWORD_MATCHED', 'Keyword matched', `@${PEOPLE[3]} commented "course" on your Reel.`, 190],
    ['AUTOMATION_STARTED', 'Automation is live', `"${guide.name}" is watching for comments.`, 7200],
  ];
  await prisma.notification.createMany({
    data: notifications.map(([type, title, message, minutesAgo], i) => ({
      userId: user.id,
      type,
      title,
      message,
      isRead: i > 1,
      createdAt: new Date(now - minutesAgo * MINUTE),
    })),
  });

  return true;
}
