import type { ConfigService } from '@nestjs/config';
import type { CookieOptions, Response } from 'express';
import type { Env } from '../config/env.validation.js';
import { REFRESH_TOKEN_TTL_MS } from './auth.service.js';

export const REFRESH_COOKIE = 'sjs_refresh';

// Path는 브라우저가 보는 URL 기준 (FR의 /api 프록시 경유면 /api/auth)
export interface CookieSettings {
  secure: boolean;
  path: string;
}

export function cookieSettings(config: ConfigService<Env, true>): CookieSettings {
  return {
    secure: config.get('COOKIE_SECURE', { infer: true }),
    path: config.get('REFRESH_COOKIE_PATH', { infer: true }),
  };
}

function options({ secure, path }: CookieSettings): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path, secure };
}

export function setRefreshCookie(res: Response, token: string, settings: CookieSettings): void {
  res.cookie(REFRESH_COOKIE, token, {
    ...options(settings),
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

export function clearRefreshCookie(res: Response, settings: CookieSettings): void {
  res.clearCookie(REFRESH_COOKIE, options(settings));
}
