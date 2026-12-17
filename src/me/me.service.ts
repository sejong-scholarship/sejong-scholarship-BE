import { Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { DELETE_ME_RULE, RateLimiter } from '../auth/rate-limiter.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { ApiException } from '../common/api-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MeDto } from './me.dto.js';
import { validateProfile } from './profile-validator.js';

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
  ) {}

  async get(userId: string): Promise<MeDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    return {
      id: user.id,
      email: user.email,
      createdAt: user.createdAt.toISOString(),
      studentVerification:
        user.studentVerifiedAt && user.studentVerificationMethod
          ? {
              method: user.studentVerificationMethod,
              verifiedAt: user.studentVerifiedAt.toISOString(),
            }
          : null,
    };
  }

  async getProfile(userId: string): Promise<Record<string, unknown>> {
    const profile = await this.prisma.profile.findUnique({ where: { userId } });
    if (!profile) throw new ApiException(404, 'NOT_FOUND', '저장된 프로필이 없습니다');
    return profile.data as Record<string, unknown>;
  }

  async putProfile(userId: string, body: unknown): Promise<Record<string, unknown>> {
    const data = validateProfile(body);
    const json = data as Prisma.InputJsonObject;
    await this.prisma.profile.upsert({
      where: { userId },
      create: { userId, data: json },
      update: { data: json },
    });
    return data;
  }

  // 탈퇴: 개인정보는 즉시 삭제 (프로필·토큰 삭제, 이메일 치환). 계정 행은 deleted_at으로 남긴다.
  async delete(userId: string, password: string): Promise<void> {
    // 비밀번호 대입 방어: 해시 검증 전에 사용자별로 제한
    this.limiter.consume([{ key: `me:delete:${userId}`, rule: DELETE_ME_RULE }]);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw new ApiException(401, 'INVALID_CREDENTIALS', '비밀번호가 올바르지 않습니다');
    }
    const unusableHash = await hashPassword(`deleted:${userId}:${Math.random()}`);
    await this.prisma.$transaction([
      this.prisma.profile.deleteMany({ where: { userId } }),
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
      this.prisma.emailVerification.deleteMany({ where: { userId } }),
      this.prisma.user.update({
        where: { id: userId },
        data: {
          email: `deleted+${userId}@invalid`,
          passwordHash: unusableHash,
          deletedAt: new Date(),
          // 재학생 인증 정보도 삭제 (학번 해시·학교 메일). 같은 학번으로 다시 인증할 수 있게 비운다.
          studentVerifiedAt: null,
          studentVerificationMethod: null,
          studentIdHash: null,
          sjuEmail: null,
        },
      }),
    ]);
  }
}
