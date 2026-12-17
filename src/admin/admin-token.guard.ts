import { timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../config/env.validation.js';

export const ADMIN_TOKEN_HEADER = 'x-admin-token';

// 상수 시간 비교. 길이가 다르면 바로 false (길이만 드러남).
export function tokensMatch(
  expected: string | undefined,
  provided: string | undefined,
): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// ADR-007(임시): x-admin-token이 ADMIN_TOKEN과 같을 때만 통과.
// 실패하면 없는 경로와 같은 404를 돌려 관리자 API가 있다는 것도 드러내지 않는다.
@Injectable()
export class AdminTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers[ADMIN_TOKEN_HEADER];
    const provided = typeof header === 'string' ? header : undefined;
    const expected = this.config.get('ADMIN_TOKEN', { infer: true });
    if (tokensMatch(expected, provided)) return true;
    throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`);
  }
}
