import type { CookieOptions, Response } from 'express';
import { REFRESH_TOKEN_TTL_MS } from './auth.service.js';

export const REFRESH_COOKIE = 'sjs_refresh';

function options(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/auth', secure };
}

export function setRefreshCookie(
  res: Response,
  token: string,
  secure: boolean,
): void {
  res.cookie(REFRESH_COOKIE, token, {
    ...options(secure),
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

export function clearRefreshCookie(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE, options(secure));
}
