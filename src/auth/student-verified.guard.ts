import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/api-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from './current-user.js';

// 재학생 인증(PRD-008)을 마친 계정만 통과. JwtAuthGuard 뒤에 둔다 (req.user 필요).
@Injectable()
export class StudentVerifiedGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    const userId = req.user?.id;
    const user = userId
      ? await this.prisma.user.findUnique({
          where: { id: userId },
          select: { studentVerifiedAt: true },
        })
      : null;
    if (!user?.studentVerifiedAt) {
      throw new ApiException(
        403,
        'STUDENT_NOT_VERIFIED',
        '재학생 인증 후 이용할 수 있습니다 (포털 인증 또는 세종대 메일 인증)',
      );
    }
    return true;
  }
}
