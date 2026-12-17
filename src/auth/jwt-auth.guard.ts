import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { ApiException } from '../common/api-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from './current-user.js';

// Authorization: Bearer <access JWT>. 탈퇴·삭제된 계정의 토큰은 남은 유효시간 안에도 거부한다.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!match) throw unauthorized();
    let sub: unknown;
    try {
      ({ sub } = await this.jwt.verifyAsync<{ sub?: unknown }>(match[1], {
        algorithms: ['HS256'],
      }));
    } catch {
      throw unauthorized();
    }
    if (typeof sub !== 'string') throw unauthorized();
    const user = await this.prisma.user.findFirst({
      where: { id: sub, deletedAt: null, emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    if (!user) throw unauthorized();
    req.user = { id: user.id };
    return true;
  }
}

function unauthorized(): ApiException {
  return new ApiException(401, 'UNAUTHORIZED', '로그인이 필요합니다');
}
