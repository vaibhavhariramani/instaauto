import type { Request, Response } from 'express';
import { config } from '../config/env';
import { resolveTrackedLink } from '../services/linkTrackingService';

/** Public redirect behind tracked DM link buttons. Only ever redirects to a URL stored for it. */
export async function follow(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  const url = await resolveTrackedLink(req.params.token!, req.headers['user-agent']);
  res.redirect(302, url ?? config.FRONTEND_URL);
}
