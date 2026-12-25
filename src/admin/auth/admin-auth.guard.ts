import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../../common/api-exception.js';
import { AdminAuthService } from './admin-auth.service.js';

export interface AdminPrincipal {
  username: string;
}
export type AdminRequest = Request & { admin?: AdminPrincipal };

function notFound(req: Request): NotFoundException {
  return new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`);
}

// 관리자 env가 없으면 로그인 포함 /admin/* 전체가 없는 경로처럼 404 (PRD-003).
@Injectable()
export class AdminEnabledGuard implements CanActivate {
  constructor(private readonly auth: AdminAuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (!this.auth.credentials()) throw notFound(req);
    return true;
  }
}

// Authorization 헤더가 없으면 404(관리자 API가 있다는 것도 드러내지 않음), 있는데 관리자 JWT가 아니면 401.
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly auth: AdminAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const creds = this.auth.credentials();
    const header = req.headers.authorization;
    if (!creds || header === undefined) throw notFound(req);
    const match = /^Bearer (.+)$/.exec(header);
    const username = match ? await this.auth.verify(match[1], creds) : undefined;
    if (!username) throw new ApiException(401, 'UNAUTHORIZED', '관리자 로그인이 필요합니다');
    req.admin = { username };
    return true;
  }
}
