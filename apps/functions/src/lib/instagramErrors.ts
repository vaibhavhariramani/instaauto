import axios from 'axios';
import { ApiError } from '../middleware/errors';

// Meta's "access token is no longer valid": expired, password changed, or access revoked.
const INVALID_TOKEN_CODE = 190;

/** Instagram no longer accepts the account's token. Only the owner can fix it, by reconnecting. */
export class InstagramAccessLostError extends ApiError {
  constructor(message: string) {
    super(400, message, 'INSTAGRAM_ACCESS_LOST');
    this.name = 'InstagramAccessLostError';
  }
}

export function isAccessLost(err: unknown): boolean {
  if (err instanceof InstagramAccessLostError) return true;
  return axios.isAxiosError(err) && err.response?.data?.error?.code === INVALID_TOKEN_CODE;
}

/** Turns a failed Graph API call into an error with Instagram's own explanation in it. */
export function toInstagramError(err: unknown, prefix: string): ApiError {
  const detail = axios.isAxiosError(err)
    ? err.response?.data?.error?.message
    : (err as Error).message;
  const message = `${prefix}: ${detail ?? 'unknown error'}`;
  return isAccessLost(err) ? new InstagramAccessLostError(message) : ApiError.badRequest(message);
}
