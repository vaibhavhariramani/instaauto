import { logger } from '../lib/logger';
import type {
  CommentSnapshot,
  FacebookPage,
  InstagramProfile,
  InstagramService,
  LinkButton,
  MediaSummary,
  MessagingParticipant,
  PostbackButton,
  RecentComment,
  SendReplyResult,
  StorySummary,
  TokenResult,
} from '../types/instagram';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deterministic in-memory Instagram integration used when INSTAGRAM_MOCK_MODE=true.
 * Lets the whole comment -> automation -> DM pipeline be demoed without a live Meta App.
 */
class MockInstagramService implements InstagramService {
  async exchangeCodeForToken(): Promise<TokenResult> {
    await wait(150);
    return { accessToken: 'mock-short-lived-token', expiresIn: 3600 };
  }

  async getLongLivedToken(): Promise<TokenResult> {
    await wait(150);
    return { accessToken: 'mock-long-lived-token', expiresIn: 60 * 24 * 60 * 60 };
  }

  async refreshLongLivedToken(): Promise<TokenResult> {
    await wait(100);
    return { accessToken: 'mock-long-lived-token-refreshed', expiresIn: 60 * 24 * 60 * 60 };
  }

  async getFacebookPages(): Promise<FacebookPage[]> {
    await wait(150);
    return [
      { id: 'mock-fb-page-100000000000000', name: 'Demo Creator', accessToken: 'mock-page-token' },
    ];
  }

  async getInstagramBusinessAccountId(): Promise<string | null> {
    await wait(100);
    return `mock-ig-business-${Date.now()}`;
  }

  async getInstagramProfile(igUserId: string): Promise<InstagramProfile> {
    await wait(150);
    return {
      igUserId,
      username: 'demo.creator',
      name: 'Demo Creator',
      profilePictureUrl: 'https://api.dicebear.com/9.x/notionists/svg?seed=demo-creator-ig',
      followersCount: 24831,
    };
  }

  async subscribePageToWebhooks(): Promise<void> {
    await wait(100);
    logger.info('[mock] Subscribed page to webhooks (no-op)');
  }

  async getMedia(_igUserId: string): Promise<MediaSummary[]> {
    await wait(200);
    const reelCaptions = [
      'The one habit that changed everything for my business 👇 comment "send me" for the guide',
      'My full course is finally here 🚀 comment "course" to get on the waitlist',
      '3 pricing mistakes creators make (comment "pricing" for my rate card)',
      'This ebook sold out in 24 hours — comment "ebook" and I\'ll send it over',
    ];
    const reels: MediaSummary[] = reelCaptions.map((caption, i) => ({
      id: `mock-reel-1800000000000000${i + 1}`,
      mediaType: 'REEL',
      thumbnailUrl: `https://picsum.photos/seed/reel${i + 1}/400/700`,
      permalink: `https://instagram.com/reel/mock${i + 1}`,
      caption,
      commentsCount: 50 + i * 37,
      likeCount: 1200 + i * 480,
      timestamp: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    const carouselCaptions = [
      '5 lessons from my first year in business (swipe) — comment "lessons" for the full writeup',
      'Before/after client results 👀 comment "results" for pricing',
    ];
    const carousels: MediaSummary[] = carouselCaptions.map((caption, i) => ({
      id: `mock-carousel-1800000000000000${i + 1}`,
      mediaType: 'CAROUSEL',
      thumbnailUrl: `https://picsum.photos/seed/carousel${i + 1}/500/500`,
      permalink: `https://instagram.com/p/mockcarousel${i + 1}`,
      caption,
      commentsCount: 30 + i * 22,
      likeCount: 800 + i * 310,
      timestamp: new Date(Date.now() - (i + 1) * 172800000).toISOString(),
    }));

    const postCaptions = [
      'New merch drop 🔥 comment "merch" for the link',
      'Behind the scenes from today\'s shoot — comment "bts" for more',
    ];
    const posts: MediaSummary[] = postCaptions.map((caption, i) => ({
      id: `mock-post-1800000000000000${i + 1}`,
      mediaType: 'POST',
      thumbnailUrl: `https://picsum.photos/seed/post${i + 1}/500/500`,
      permalink: `https://instagram.com/p/mockpost${i + 1}`,
      caption,
      commentsCount: 15 + i * 9,
      likeCount: 400 + i * 150,
      timestamp: new Date(Date.now() - (i + 2) * 172800000).toISOString(),
    }));

    return [...reels, ...carousels, ...posts];
  }

  async getStories(): Promise<StorySummary[]> {
    await wait(150);
    return [1, 2, 3].map((n) => ({
      id: `mock-story-${n}`,
      thumbnailUrl: `https://picsum.photos/seed/story${n}/400/700`,
      permalink: `https://instagram.com/stories/demo.creator/${n}`,
      timestamp: new Date(Date.now() - n * 3_600_000).toISOString(),
    }));
  }

  async getComment(): Promise<CommentSnapshot | null> {
    return null; // simulated comments are never edited
  }

  async reactWithHeart(igsid: string, messageId: string): Promise<void> {
    logger.info({ igsid, messageId }, '[mock] Reacted with a heart');
  }

  async getRecentComments(
    _igUserId: string,
    _accessToken: string,
    limit = 20,
  ): Promise<RecentComment[]> {
    await wait(200);
    const usernames = [
      'traveler_jane',
      'growth.mike',
      'sara_builds',
      'devon.codes',
      'lena_travels',
    ];
    const texts = [
      'send me',
      'course please!',
      'pricing?',
      'ebook 🙏',
      'love this, send me the guide',
    ];
    const reels = [
      {
        id: 'mock-reel-18000000000000001',
        permalink: 'https://instagram.com/reel/mock1',
        thumbnailUrl: 'https://picsum.photos/seed/reel1/400/700',
      },
      {
        id: 'mock-reel-18000000000000002',
        permalink: 'https://instagram.com/reel/mock2',
        thumbnailUrl: 'https://picsum.photos/seed/reel2/400/700',
      },
    ];
    return Array.from({ length: limit }, (_, i) => {
      const reel = reels[i % reels.length]!;
      return {
        id: `mock-comment-${i + 1}`,
        text: texts[i % texts.length]!,
        username: usernames[i % usernames.length]!,
        timestamp: new Date(Date.now() - i * 3_600_000).toISOString(),
        mediaId: reel.id,
        mediaPermalink: reel.permalink,
        mediaThumbnailUrl: reel.thumbnailUrl,
      };
    });
  }

  async sendPrivateReply(
    commentId: string,
    message: string,
    _accessToken?: string,
    postbackButtons?: PostbackButton[],
    linkButtons?: LinkButton[],
  ): Promise<SendReplyResult> {
    await wait(300 + Math.random() * 400);
    // Simulate an occasional realistic failure (e.g. recipient messaging restrictions).
    if (Math.random() < 0.05) {
      const err: Error & { code?: string } = new Error(
        'Recipient has messaging restricted to non-followers.',
      );
      throw err;
    }
    logger.info({ commentId, message, postbackButtons, linkButtons }, '[mock] Private reply sent');
    return { externalMessageId: `mock-msg-${Date.now()}-${Math.round(Math.random() * 1e6)}` };
  }

  async replyToComment(commentId: string, message: string): Promise<SendReplyResult> {
    await wait(150 + Math.random() * 200);
    logger.info({ commentId, message }, '[mock] Public comment reply posted');
    return { externalMessageId: `mock-reply-${Date.now()}-${Math.round(Math.random() * 1e6)}` };
  }

  async getUserProfileByIgsid(): Promise<MessagingParticipant> {
    await wait(100);
    return { username: 'demo_follower' };
  }

  async sendMessage(
    igsid: string,
    message: string,
    _accessToken?: string,
    postbackButtons?: PostbackButton[],
    linkButtons?: LinkButton[],
  ): Promise<SendReplyResult> {
    await wait(250 + Math.random() * 300);
    logger.info({ igsid, message, postbackButtons, linkButtons }, '[mock] Direct message sent');
    return { externalMessageId: `mock-dm-${Date.now()}-${Math.round(Math.random() * 1e6)}` };
  }

  async getFollowStatus(igsid: string): Promise<{ followsBusiness: boolean }> {
    await wait(150);
    // Deterministic per igsid rather than random, so a demo follow-gate flow behaves
    // consistently across repeated checks for the same mock user instead of flip-flopping.
    let hash = 0;
    for (const ch of igsid) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    return { followsBusiness: Math.abs(hash) % 2 === 0 };
  }
}

export const mockInstagramService = new MockInstagramService();
