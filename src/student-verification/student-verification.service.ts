import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  isSjuEmail,
  normalizeEmail,
  normalizeSjuEmail,
} from '../auth/email.js';
import { MailQuota } from '../auth/mail-quota.js';
import { MAIL_EMAIL_RULE } from '../auth/rate-limiter.js';
import { generateToken, hashToken } from '../auth/tokens.js';
import { ApiException } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Env } from '../config/env.validation.js';
import { loadDepartments, type DepartmentIndex } from '../matching/index.js';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PortalGuard, type PortalOutcome } from './portal-guard.js';
import {
  PORTAL_AUTHENTICATOR,
  type PortalAuthError,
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
    private readonly mailQuota: MailQuota,
    private readonly portalGuard: PortalGuard,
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
    const pepper = this.config.get('STUDENT_ID_PEPPER', { infer: true });
    // 입력 학번의 해시는 제한·잠금 키로만 쓴다. 저장하는 해시는 포털이 돌려준 학번으로 만든다.
    const inputHash = hashStudentId(pepper, studentId);
    // 포털을 부르기 전에 서킷 브레이커·학번 잠금·실패 횟수·요청 제한을 확인·차감한다 (portal-guard.ts).
    this.portalGuard.beforeCall(inputHash, userId, ip);

    let result;
    try {
      result = await verifyWithPortal(this.portal, studentId, password);
    } catch (e) {
      if (e instanceof ApiException) {
        // detail은 라이브러리 오류 코드(비밀 아님). 학번·비밀번호·사용자 정보는 싣지 않는다.
        const detail = (e.cause as PortalAuthError | undefined)?.detail;
        this.logger.warn(
          `포털 인증 거부: code=${e.code}${detail ? ` detail=${detail}` : ''}`,
        );
      }
      this.portalGuard.afterCall(inputHash, outcomeOf(e));
      throw e;
    }
    this.portalGuard.afterCall(inputHash, 'success');
    const studentIdHash = hashStudentId(pepper, result.studentId);

    const now = this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        const other = await tx.user.findFirst({
          where: { studentIdHash, id: { not: userId } },
          select: { id: true },
        });
        if (other) throw studentIdInUse();
        // 탈퇴와 겹쳐도 탈퇴한 계정에는 쓰지 않는다
        const { count } = await tx.user.updateMany({
          where: { id: userId, deletedAt: null },
          data: {
            studentVerifiedAt: now,
            studentVerificationMethod: 'portal',
            studentIdHash,
          },
        });
        if (count !== 1) throw accountGone();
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
    const email = normalizeEmail(rawEmail); // 메일은 입력한 주소(소문자)로 보낸다
    if (!isSjuEmail(email)) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'sjuEmail은 @sju.ac.kr 주소여야 합니다',
      );
    }
    // 중복 검사·저장은 별칭(+태그)을 걷어낸 정규화 값으로 한다 (a+1@, a+2@로 한 사서함을 여러 계정이 쓰는 것 방지)
    const canonical = normalizeSjuEmail(email);
    if (!canonical) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'sjuEmail은 @sju.ac.kr 주소여야 합니다',
      );
    }
    // IP당(10분·24시간)·전체 상한은 가입·재발송 메일과 합산한다
    this.mailQuota.consume(ip, [
      { key: `stu:mail:user:${userId}`, rule: MAIL_EMAIL_RULE },
      { key: `stu:mail:email:${canonical}`, rule: MAIL_EMAIL_RULE },
    ]);
    if (!this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true })) {
      // 메일 인증을 끈 동안: 바로 통과. 소유를 확인하지 않은 주소라 sju_email에는 저장하지 않는다
      // (실제 주인의 인증을 막지 않고, 확인 없이 통과한 계정을 sju_email IS NULL로 구분할 수 있게).
      await this.prisma.user.updateMany({
        where: { id: userId, deletedAt: null, studentVerifiedAt: null },
        data: {
          studentVerifiedAt: this.clock.now(),
          studentVerificationMethod: 'sju_email',
        },
      });
      return;
    }
    const taken = await this.prisma.user.findFirst({
      where: { sjuEmail: canonical, id: { not: userId } },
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
        targetEmail: canonical,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
      },
    });
    const origin = this.config.get('FR_ORIGIN', { infer: true });
    const link = `${origin}/verify-student-email?token=${encodeURIComponent(token)}`;
    void (async () => {
      try {
        await this.mail.sendVerification(email, link, {
          passwordRequired: false,
        });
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
    const sjuEmail = normalizeSjuEmail(row.targetEmail) ?? row.targetEmail;
    try {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.emailVerification.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: now },
        });
        if (count !== 1) throw tokenInvalid();
        // 탈퇴와 겹쳐도 탈퇴한 계정에는 쓰지 않는다
        const updated = await tx.user.updateMany({
          where: { id: userId, deletedAt: null },
          data: {
            studentVerifiedAt: now,
            studentVerificationMethod: 'sju_email',
            sjuEmail,
          },
        });
        if (updated.count !== 1) throw accountGone();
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

function accountGone(): ApiException {
  return new ApiException(401, 'UNAUTHORIZED', '인증이 필요합니다');
}

// 포털 호출 결과를 서킷 브레이커·실패 횟수용 분류로
function outcomeOf(e: unknown): PortalOutcome {
  if (!(e instanceof ApiException)) return 'other';
  switch (e.code) {
    case 'PORTAL_AUTH_FAILED':
      return 'auth_failed';
    case 'PORTAL_ACCOUNT_LOCKED':
      return 'locked';
    case 'PORTAL_UNAVAILABLE':
      return 'unavailable';
    default:
      return 'other';
  }
}

function tokenInvalid(): ApiException {
  return new ApiException(
    400,
    'TOKEN_INVALID',
    '인증 링크가 올바르지 않거나 만료되었습니다',
  );
}
