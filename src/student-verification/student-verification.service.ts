import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { isSjuEmail, normalizeEmail } from '../auth/email.js';
import {
  MAIL_EMAIL_RULE,
  MAIL_IP_RULE,
  PORTAL_IP_RULE,
  PORTAL_STUDENT_RULE,
  PORTAL_USER_RULE,
  RateLimiter,
} from '../auth/rate-limiter.js';
import { generateToken, hashToken } from '../auth/tokens.js';
import { ApiException } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Env } from '../config/env.validation.js';
import { loadDepartments, type DepartmentIndex } from '../matching/index.js';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PORTAL_AUTHENTICATOR,
  type PortalAuthenticator,
} from './portal-authenticator.js';
import { departmentCodesFor, gradeLevelOf } from './portal-mapping.js';
import { verifyWithPortal } from './portal-verification.js';
import { hashStudentId } from './student-id-hash.js';
import type { PortalVerifiedDto } from './student-verification.dto.js';

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class StudentVerificationService {
  private readonly logger = new Logger(StudentVerificationService.name);
  private readonly departments: DepartmentIndex = loadDepartments();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(PORTAL_AUTHENTICATOR) private readonly portal: PortalAuthenticator,
  ) {}

  // STU-1. 포털 비밀번호는 이 메서드 안에서 authenticate 호출에만 쓰이고 어디에도 기록되지 않는다.
  async verifyByPortal(
    userId: string,
    studentId: string,
    password: string,
    ip: string,
  ): Promise<PortalVerifiedDto> {
    if (!this.config.get('PORTAL_AUTH_ENABLED', { infer: true })) {
      throw new ApiException(
        503,
        'PORTAL_UNAVAILABLE',
        '포털 인증을 사용할 수 없습니다. 학교 메일 인증을 이용해 주세요',
      );
    }
    const studentIdHash = hashStudentId(
      this.config.get('STUDENT_ID_PEPPER', { infer: true }),
      studentId,
    );
    // 포털 계정 잠금을 막으려고 포털을 부르기 전에 차감한다 (실패해도 돌려주지 않음). 학번은 해시로만 키로 쓴다.
    this.limiter.consume([
      { key: `stu:portal:user:${userId}`, rule: PORTAL_USER_RULE },
      { key: `stu:portal:id:${studentIdHash}`, rule: PORTAL_STUDENT_RULE },
      { key: `stu:portal:ip:${ip}`, rule: PORTAL_IP_RULE },
    ]);

    let result;
    try {
      result = await verifyWithPortal(this.portal, studentId, password);
    } catch (e) {
      if (e instanceof ApiException) {
        this.logger.warn(`포털 인증 거부: code=${e.code}`); // 학번·비밀번호·사용자 정보 없음
      }
      throw e;
    }

    const now = this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        const other = await tx.user.findFirst({
          where: { studentIdHash, id: { not: userId } },
          select: { id: true },
        });
        if (other) throw studentIdInUse();
        await tx.user.update({
          where: { id: userId },
          data: {
            studentVerifiedAt: now,
            studentVerificationMethod: 'portal',
            studentIdHash,
          },
        });
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw studentIdInUse(); // 동시에 같은 학번으로 인증한 다른 계정
      }
      throw e;
    }

    const gradeLevel = gradeLevelOf(result.profile.grade);
    return {
      method: 'portal',
      verifiedAt: now.toISOString(),
      prefill: {
        departments: departmentCodesFor(result.profile.major, this.departments),
        ...(gradeLevel !== undefined ? { gradeLevel } : {}),
        enrollmentStatus: result.enrollment,
      },
    };
  }

  // STU-2. 결과는 항상 같다 (이미 쓰이는 주소여도 202, 메일만 보내지 않는다).
  async requestEmail(
    userId: string,
    rawEmail: string,
    ip: string,
  ): Promise<void> {
    const email = normalizeEmail(rawEmail);
    if (!isSjuEmail(email)) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'sjuEmail은 @sju.ac.kr 주소여야 합니다',
      );
    }
    this.limiter.consume([
      { key: `stu:mail:user:${userId}`, rule: MAIL_EMAIL_RULE },
      { key: `stu:mail:email:${email}`, rule: MAIL_EMAIL_RULE },
      { key: `stu:mail:ip:${ip}`, rule: MAIL_IP_RULE },
    ]);
    const taken = await this.prisma.user.findFirst({
      where: { sjuEmail: email, id: { not: userId } },
      select: { id: true },
    });
    if (taken) {
      // 다른 계정이 쓰는 주소: 응답으로 알리지 않는다 (확인 단계에서 409). 비슷한 DB 작업량만 맞춘다.
      hashToken(generateToken());
      for (let i = 0; i < 2; i++) await this.prisma.$queryRaw`SELECT 1`;
      return;
    }
    const token = generateToken();
    const now = this.clock.now();
    await this.prisma.emailVerification.updateMany({
      where: { userId, usedAt: null, purpose: 'student_email' },
      data: { usedAt: now },
    });
    await this.prisma.emailVerification.create({
      data: {
        userId,
        purpose: 'student_email',
        targetEmail: email,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
      },
    });
    const origin = this.config.get('FR_ORIGIN', { infer: true });
    const link = `${origin}/verify-student-email?token=${encodeURIComponent(token)}`;
    void (async () => {
      try {
        await this.mail.sendVerification(email, link);
      } catch (e) {
        this.logger.error(
          `학교 메일 인증 발송 실패: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    })();
  }

  // STU-3. 없음·만료·사용됨·남의 토큰을 구분하지 않는다.
  async confirmEmail(userId: string, token: string): Promise<void> {
    const now = this.clock.now();
    const row = await this.prisma.emailVerification.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (
      !row ||
      row.purpose !== 'student_email' ||
      row.userId !== userId ||
      !row.targetEmail ||
      row.usedAt ||
      row.expiresAt <= now
    ) {
      throw tokenInvalid();
    }
    const sjuEmail = row.targetEmail;
    try {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.emailVerification.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: now },
        });
        if (count !== 1) throw tokenInvalid();
        await tx.user.update({
          where: { id: userId },
          data: {
            studentVerifiedAt: now,
            studentVerificationMethod: 'sju_email',
            sjuEmail,
          },
        });
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ApiException(
          409,
          'SJU_EMAIL_IN_USE',
          '이미 인증에 사용된 학교 메일입니다',
        );
      }
      throw e;
    }
  }
}

function studentIdInUse(): ApiException {
  return new ApiException(409, 'STUDENT_ID_IN_USE', '이미 인증된 학번입니다');
}

function tokenInvalid(): ApiException {
  return new ApiException(
    400,
    'TOKEN_INVALID',
    '인증 링크가 올바르지 않거나 만료되었습니다',
  );
}
