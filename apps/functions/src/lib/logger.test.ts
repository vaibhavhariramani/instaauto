import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import { serializeError } from './logger';

describe('serializeError', () => {
  it('drops the request config, which holds the Instagram access token', () => {
    const err = new AxiosError('Request failed', 'ERR_BAD_REQUEST', {
      params: { access_token: 'SECRET' },
    } as InternalAxiosRequestConfig);
    const out = JSON.stringify(serializeError(err));
    expect(out).toContain('Request failed');
    expect(out).not.toContain('SECRET');
  });

  it('keeps the stack for ordinary errors and passes strings through', () => {
    expect(serializeError(new Error('boom'))).toMatchObject({ message: 'boom' });
    expect(serializeError('text')).toBe('text');
  });
});
