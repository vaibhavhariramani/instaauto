import axios from 'axios';
import { IG_GRAPH_BASE_URL, IG_GRAPH_OAUTH_BASE_URL, IG_OAUTH_TOKEN_URL } from '@instaauto/shared';
import { config } from '../config/env';
import { logger } from '../lib/logger';
import { ApiError } from '../middleware/errors';
import type {
  CommentSnapshot,
  FacebookPage,
  InstagramProfile,
  InstagramService,
  LinkButton,
  MediaSummary,
  MediaType,
  MessagingParticipant,
  PostbackButton,
  RecentComment,
  SendReplyResult,
  StorySummary,
  TokenResult,
} from '../types/instagram';

/**
 * Both button kinds render inside one button-template attachment (max 3 buttons total) so they
 * look identical - boxed, full-width - rather than mixing in a quick-reply chip, which renders
 * as a separate colored pill and was confirmed by live testing not to reliably appear at all
 * when sent alongside a template attachment on the same message. postbackButtons fire a
 * `postback` webhook event on tap (handled in webhookService) instead of opening a URL; used for
 * the opening DM's "ask" button and the follow-ask's "I'm following" recheck button, so the tap
 * itself satisfies Instagram's inbound-message consent gate and re-triggers
 * resolveFollowGatesForParticipant. linkButtons open a real URL - used for the follow-ask's
 * "Visit profile" button and the final CTA's link buttons.
 */
function buildMessagePayload(
  text: string,
  postbackButtons?: PostbackButton[],
  linkButtons?: LinkButton[],
) {
  const buttons = [
    ...(linkButtons ?? []).map((b) => ({
      type: 'web_url',
      url: b.url,
      title: b.label.slice(0, 20),
    })),
    ...(postbackButtons ?? []).map((b) => ({
      type: 'postback',
      title: b.title.slice(0, 20),
      payload: b.payload,
    })),
  ].slice(0, 3);

  if (buttons.length === 0) return { text };
  return {
    attachment: {
      type: 'template',
      payload: { template_type: 'button', text, buttons },
    },
  };
}

/**
 * Real Instagram API (with Instagram Login) integration — direct business-account OAuth
 * against api.instagram.com / graph.instagram.com, no linked Facebook Page required.
 * Requires a reviewed Meta App with `instagram_business_basic`,
 * `instagram_business_manage_comments`, `instagram_business_manage_messages` permissions.
 */
class RealInstagramService implements InstagramService {
  private requireMetaCreds() {
    if (!config.META_APP_ID || !config.META_APP_SECRET) {
      throw ApiError.serviceUnavailable(
        'Meta App credentials are not configured on this server. Set META_APP_ID / META_APP_SECRET.',
      );
    }
    return { appId: config.META_APP_ID, appSecret: config.META_APP_SECRET };
  }

  async exchangeCodeForToken(code: string, redirectUri: string): Promise<TokenResult> {
    const { appId, appSecret } = this.requireMetaCreds();
    const body = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      code,
    });
    const { data } = await axios.post(IG_OAUTH_TOKEN_URL, body, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    return {
      accessToken: data.access_token,
      expiresIn: data.expires_in ?? 3600,
      igUserId: String(data.user_id),
    };
  }

  async getLongLivedToken(shortLivedToken: string): Promise<TokenResult> {
    const { appSecret } = this.requireMetaCreds();
    const { data } = await axios.get(`${IG_GRAPH_OAUTH_BASE_URL}/access_token`, {
      params: {
        grant_type: 'ig_exchange_token',
        client_secret: appSecret,
        access_token: shortLivedToken,
      },
    });
    return { accessToken: data.access_token, expiresIn: data.expires_in ?? 60 * 24 * 60 * 60 };
  }

  async refreshLongLivedToken(currentToken: string): Promise<TokenResult> {
    const { data } = await axios.get(`${IG_GRAPH_OAUTH_BASE_URL}/refresh_access_token`, {
      params: { grant_type: 'ig_refresh_token', access_token: currentToken },
    });
    return { accessToken: data.access_token, expiresIn: data.expires_in ?? 60 * 24 * 60 * 60 };
  }

  async getFacebookPages(): Promise<FacebookPage[]> {
    // Not applicable under direct Instagram Login — the IG user id comes from the token exchange.
    return [];
  }

  async getInstagramBusinessAccountId(): Promise<string | null> {
    // Not applicable under direct Instagram Login — the IG user id comes from the token exchange.
    return null;
  }

  async getInstagramProfile(igUserId: string, accessToken: string): Promise<InstagramProfile> {
    // Query "me" rather than the numeric id path — under direct Instagram Login the token is
    // scoped to exactly one account, and "me" is the reliably-supported self-lookup alias.
    const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/me`, {
      params: {
        fields: 'user_id,username,name,profile_picture_url,followers_count',
        access_token: accessToken,
      },
    });
    // Use the self-lookup's own user_id rather than the caller-supplied one — the id returned by
    // the OAuth token exchange has been observed to NOT match the id Instagram uses as entry.id
    // in webhook payloads, while this one does. Trusting the wrong id here silently breaks
    // webhook-to-account matching for every comment/message event.
    return {
      igUserId: data.user_id ? String(data.user_id) : igUserId,
      username: data.username,
      name: data.name ?? data.username,
      profilePictureUrl: data.profile_picture_url ?? null,
      followersCount: data.followers_count ?? 0,
    };
  }

  async subscribePageToWebhooks(_igUserId: string, accessToken: string): Promise<void> {
    // Opts this specific Instagram account into webhook delivery. Button taps arrive on their own
    // `messaging_postbacks` field, separate from `messages` - without it, tapping "I'm following"
    // or an opening button never reaches us and the follow gate only moves on a typed reply.
    // The app-level webhook config alone does not deliver events — each connected account
    // must also call subscribed_apps with its own token (self-lookup via "me").
    const subscribe = (fields: string) =>
      axios.post(`${IG_GRAPH_BASE_URL}/me/subscribed_apps`, null, {
        params: { subscribed_fields: fields, access_token: accessToken },
      });
    try {
      await subscribe('comments,messages,messaging_postbacks');
    } catch (err) {
      // Connecting an account must not break if this app isn't set up for postbacks in Meta's
      // dashboard - comments and typed replies still work without them.
      logger.warn({ err }, 'Subscribing with messaging_postbacks failed, retrying without it');
      await subscribe('comments,messages');
    }
  }

  async getMedia(_igUserId: string, accessToken: string): Promise<MediaSummary[]> {
    // "me/media" rather than "{id}/media" — same self-lookup requirement as getInstagramProfile.
    // Every media type (Reels, carousels, single posts, even stories/ads) is mixed into this one
    // feed, so a single page of results can easily miss older items — follow pagination up to a
    // safety cap. media_product_type tells us REELS vs FEED; within FEED, media_type distinguishes
    // a carousel from a single image/video post. STORY and AD aren't automatable here, so they're
    // dropped rather than mapped to a MediaType.
    type MediaItem = {
      id: string;
      media_type?: string;
      media_product_type?: string;
      // thumbnail_url is only populated for VIDEO media (Reels) - IMAGE and CAROUSEL_ALBUM
      // posts need media_url instead (the carousel's cover image for CAROUSEL_ALBUM).
      thumbnail_url?: string;
      media_url?: string;
      permalink: string;
      caption?: string;
      comments_count?: number;
      like_count?: number;
      timestamp: string;
    };
    const allMedia: MediaItem[] = [];
    let url = `${IG_GRAPH_BASE_URL}/me/media`;
    let params: Record<string, string | number> | undefined = {
      fields:
        'id,media_type,media_product_type,thumbnail_url,media_url,permalink,caption,comments_count,like_count,timestamp',
      access_token: accessToken,
      limit: 50,
    };

    for (let page = 0; page < 6 && url; page++) {
      const { data } = await axios.get(url, { params });
      allMedia.push(...((data.data ?? []) as MediaItem[]));
      url = data.paging?.next ?? '';
      params = undefined; // pagination cursor URLs already include all query params
    }

    function toMediaType(m: MediaItem): MediaType | null {
      if (m.media_product_type === 'REELS') return 'REEL';
      if (m.media_product_type === 'FEED') {
        if (m.media_type === 'CAROUSEL_ALBUM') return 'CAROUSEL';
        if (m.media_type === 'IMAGE' || m.media_type === 'VIDEO') return 'POST';
      }
      return null;
    }

    return allMedia.flatMap((m) => {
      const mediaType = toMediaType(m);
      if (!mediaType) return [];
      return [
        {
          id: m.id,
          mediaType,
          thumbnailUrl: m.thumbnail_url ?? m.media_url ?? '',
          permalink: m.permalink,
          caption: m.caption ?? '',
          commentsCount: m.comments_count ?? 0,
          likeCount: m.like_count ?? 0,
          timestamp: m.timestamp,
        },
      ];
    });
  }

  async getStories(accessToken: string): Promise<StorySummary[]> {
    const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/me/stories`, {
      params: {
        fields: 'id,media_url,thumbnail_url,permalink,timestamp',
        access_token: accessToken,
      },
    });
    const stories = (data.data ?? []) as Array<{
      id: string;
      media_url?: string;
      thumbnail_url?: string;
      permalink?: string;
      timestamp: string;
    }>;
    return stories.map((s) => ({
      id: s.id,
      thumbnailUrl: s.thumbnail_url ?? s.media_url ?? '',
      permalink: s.permalink ?? '',
      timestamp: s.timestamp,
    }));
  }

  async getComment(commentId: string, accessToken: string): Promise<CommentSnapshot | null> {
    try {
      const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/${commentId}`, {
        params: { fields: 'text,media', access_token: accessToken },
      });
      return { text: data.text ?? '', mediaId: data.media?.id ? String(data.media.id) : null };
    } catch (err) {
      logger.warn(
        { err: axios.isAxiosError(err) ? err.response?.data : (err as Error).message, commentId },
        'Comment lookup failed',
      );
      return null;
    }
  }

  async reactWithHeart(igsid: string, messageId: string, accessToken: string): Promise<void> {
    await axios.post(
      `${IG_GRAPH_BASE_URL}/me/messages`,
      {
        recipient: { id: igsid },
        sender_action: 'react',
        payload: { message_id: messageId, reaction: 'love' },
      },
      { params: { access_token: accessToken } },
    );
  }

  /**
   * Fetches the most recent comments across the account's recent media. The Graph API has no
   * single "all comments" endpoint, so this walks the most recent media items and their comment
   * edges, then merges and sorts client-side.
   */
  async getRecentComments(
    _igUserId: string,
    accessToken: string,
    limit = 20,
  ): Promise<RecentComment[]> {
    const { data: mediaData } = await axios.get(`${IG_GRAPH_BASE_URL}/me/media`, {
      params: {
        fields: 'id,permalink,thumbnail_url,media_url,comments_count',
        access_token: accessToken,
        limit: 15,
      },
    });

    const mediaItems = (mediaData.data ?? []) as Array<{
      id: string;
      permalink: string;
      thumbnail_url?: string;
      media_url?: string;
      comments_count?: number;
    }>;

    const commentLists = await Promise.all(
      mediaItems
        .filter((m) => (m.comments_count ?? 0) > 0)
        .map(async (media) => {
          try {
            const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/${media.id}/comments`, {
              params: {
                fields: 'id,text,username,timestamp,from',
                access_token: accessToken,
                limit: 25,
              },
            });
            // The Graph API only populates the top-level `username` field for the connected
            // account's own comments — every other commenter's comment omits it entirely, even
            // though it's requested. `from.username` is populated for all commenters, so prefer it.
            const comments = (data.data ?? []) as Array<{
              id: string;
              text: string;
              username?: string;
              timestamp: string;
              from?: { username?: string };
            }>;
            return comments.map((c) => ({
              id: c.id,
              text: c.text ?? '',
              username: c.from?.username ?? c.username ?? 'unknown',
              timestamp: c.timestamp,
              mediaId: media.id,
              mediaPermalink: media.permalink,
              mediaThumbnailUrl: media.thumbnail_url ?? media.media_url ?? '',
            }));
          } catch (err) {
            logger.warn(
              { err: axios.isAxiosError(err) ? err.response?.data : err, mediaId: media.id },
              'Failed to fetch comments for media',
            );
            return [];
          }
        }),
    );

    return commentLists
      .flat()
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  /**
   * Sends a DM in reply to a specific comment. `/{comment-id}/private_replies` is the legacy
   * Facebook Page / Messenger Platform edge and does not exist for direct Instagram Login
   * tokens — it returns a generic "object does not exist" error that looks like a permissions
   * problem but is really just the wrong endpoint. Under Instagram Login, private replies are
   * sent via POST /me/messages with the comment id nested in a JSON `recipient` object.
   */
  async sendPrivateReply(
    commentId: string,
    message: string,
    accessToken: string,
    postbackButtons?: PostbackButton[],
    linkButtons?: LinkButton[],
  ): Promise<SendReplyResult> {
    try {
      const { data } = await axios.post(
        `${IG_GRAPH_BASE_URL}/me/messages`,
        {
          recipient: { comment_id: commentId },
          message: buildMessagePayload(message, postbackButtons, linkButtons),
        },
        { params: { access_token: accessToken } },
      );
      return { externalMessageId: data.message_id ?? data.id ?? 'unknown' };
    } catch (err) {
      const detail = axios.isAxiosError(err)
        ? err.response?.data?.error?.message
        : (err as Error).message;
      logger.error({ err: detail, commentId }, 'Instagram private reply failed');
      throw ApiError.badRequest(
        `Instagram rejected the private reply: ${detail ?? 'unknown error'}`,
      );
    }
  }

  /**
   * Posts a public reply visible under the original comment — distinct from the private DM
   * sent via sendPrivateReply. Uses the comment moderation "replies" endpoint.
   */
  async replyToComment(
    commentId: string,
    message: string,
    accessToken: string,
  ): Promise<SendReplyResult> {
    try {
      const { data } = await axios.post(`${IG_GRAPH_BASE_URL}/${commentId}/replies`, null, {
        params: { message, access_token: accessToken },
      });
      return { externalMessageId: data.id ?? 'unknown' };
    } catch (err) {
      const detail = axios.isAxiosError(err)
        ? err.response?.data?.error?.message
        : (err as Error).message;
      logger.error({ err: detail, commentId }, 'Instagram public comment reply failed');
      throw ApiError.badRequest(
        `Instagram rejected the public reply: ${detail ?? 'unknown error'}`,
      );
    }
  }

  /**
   * Instagram's messaging webhook only gives numeric IG-scoped sender/recipient IDs, not
   * usernames — this looks up the human-readable username the first time a conversation with
   * that participant is seen.
   */
  async getUserProfileByIgsid(igsid: string, accessToken: string): Promise<MessagingParticipant> {
    try {
      const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/${igsid}`, {
        params: { fields: 'username', access_token: accessToken },
      });
      return { username: data.username ?? 'unknown' };
    } catch (err) {
      logger.warn(
        { err: axios.isAxiosError(err) ? err.response?.data : err, igsid },
        'Failed to look up message participant profile',
      );
      return { username: 'unknown' };
    }
  }

  /** Sends a fresh outbound DM to an existing conversation participant (not tied to a comment). */
  async sendMessage(
    igsid: string,
    message: string,
    accessToken: string,
    postbackButtons?: PostbackButton[],
    linkButtons?: LinkButton[],
  ): Promise<SendReplyResult> {
    try {
      const { data } = await axios.post(
        `${IG_GRAPH_BASE_URL}/me/messages`,
        {
          recipient: { id: igsid },
          message: buildMessagePayload(message, postbackButtons, linkButtons),
        },
        { params: { access_token: accessToken } },
      );
      return { externalMessageId: data.message_id ?? data.id ?? 'unknown' };
    } catch (err) {
      const detail = axios.isAxiosError(err)
        ? err.response?.data?.error?.message
        : (err as Error).message;
      logger.error({ err: detail, igsid }, 'Instagram direct message send failed');
      throw ApiError.badRequest(`Instagram rejected the message: ${detail ?? 'unknown error'}`);
    }
  }

  async getFollowStatus(igsid: string, accessToken: string): Promise<{ followsBusiness: boolean }> {
    try {
      const { data } = await axios.get(`${IG_GRAPH_BASE_URL}/${igsid}`, {
        params: { fields: 'is_user_follow_business', access_token: accessToken },
      });
      return { followsBusiness: data.is_user_follow_business === true };
    } catch (err) {
      logger.warn(
        { err: axios.isAxiosError(err) ? err.response?.data : err, igsid },
        'Follow status lookup failed',
      );
      return { followsBusiness: false };
    }
  }
}

export const realInstagramService = new RealInstagramService();
