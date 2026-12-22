import pino from 'pino';
import { isProduction } from '../config/env';

// pino-http logs the whole request, headers included. Without this, every bearer credential
// (session JWTs, MCP API keys) and cookie lands in Cloud Logging in clear text.
export const LOG_REDACTION = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'res.headers["set-cookie"]',
  ],
  censor: '[redacted]',
};

/**
 * Axios errors carry the full request config, and Meta's API takes the access token as a query
 * parameter - so logging one as-is writes a 60-day Instagram token to Cloud Logging. Keep only
 * what is useful for debugging a failed call.
 */
export function serializeError(err: unknown): unknown {
  if (err instanceof Error && (err as Error & { isAxiosError?: boolean }).isAxiosError) {
    const { response } = err as Error & { response?: { status?: number; data?: unknown } };
    return {
      type: 'AxiosError',
      message: err.message,
      status: response?.status,
      data: response?.data,
    };
  }
  return err instanceof Error ? pino.stdSerializers.err(err) : err;
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: LOG_REDACTION,
  serializers: { err: serializeError },
  transport: isProduction
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
});
