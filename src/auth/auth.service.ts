import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, type User } from '@prisma/client';
import { ApiException } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Env } from '../config/env.validation.js';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isAllowedDomain, normalizeEmail } from './email.js';
import { hashPassword, passwordProblem, verifyPassword } from './password.js';
import {
  LOGIN_RULE,
  MAIL_EMAIL_RULE,
  MAIL_IP_RULE,
  RateLimiter,
} from './rate-limiter.js';
import { generateToken, hashToken } from './tokens.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // 없는 계정으로 로그인해도 해시 검증 시간을 쓰도록 미리 만들어 둔 해시 (계정 존재 여부를 시간으로 드러내지 않음)
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  // AUTH-1. 결과는 항상 같다 (이미 있는 이메일이어도 202).
  async signup(rawEmail: string, password: string, ip: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const problem = passwordProblem(password, email);
    if (problem) throw new ApiException(400, 'VALIDATION_FAILED', problem);
    if (
      !isAllowedDomain(
        email,
        this.config.get('ALLOWED_EMAIL_DOMAINS', { infer: true }),
      )
    ) {
      throw new ApiException(
        400,
        'EMAIL_DOMAIN_NOT_ALLOWED',
        '세종대 메일(허용된 도메인)만 가입할 수 있습니다',
      );
    }
    this.limitMail(email, ip);

    // 새 계정이든 기존 계정이든 같은 시간이 걸리도록 항상 해시한다
    const passwordHash = await hashPassword(password);
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      // 미인증이면 인증 메일만 다시, 인증된 계정이면 아무것도 하지 않는다 (비밀번호도 바꾸지 않음)
      if (!existing.emailVerifiedAt) await this.sendVerification(existing);
      return;
    }
    let user: User;
    try {
      user = await this.prisma.user.create({ data: { email, passwordHash } });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return; // 동시 가입
      throw e;
    }
    await this.sendVerification(user);
  }

  // AUTH-2. 없음·만료·사용됨을 구분하지 않는다.
  async verifyEmail(token: string): Promise<void> {
    const now = this.clock.now();
    const row = await this.prisma.emailVerification.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!row || row.usedAt || row.expiresAt <= now || row.user.deletedAt)
      throw tokenInvalid();
    await this.prisma.$transaction(async (tx) => {
      // 조건부 갱신으로 동시에 두 번 눌러도 한 번만 성공
      const { count } = await tx.emailVerification.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: now },
      });
      if (count !== 1) throw tokenInvalid();
      await tx.user.updateMany({
        where: { id: row.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
    });
  }

  // AUTH-3. 결과는 항상 같다.
  async resendVerification(rawEmail: string, ip: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    this.limitMail(email, ip);
    const user = await this.prisma.user.findFirst({
      where: { email, emailVerifiedAt: null, deletedAt: null },
    });
    if (user) await this.sendVerification(user);
  }

  // AUTH-4
  async login(
    rawEmail: string,
    password: string,
    ip: string,
  ): Promise<IssuedTokens> {
    const email = normalizeEmail(rawEmail);
    this.limiter.consume([{ key: `login:${email}|${ip}`, rule: LOGIN_RULE }]);
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });
    const ok = await verifyPassword(
      user?.passwordHash ?? (await this.getDummyHash()),
      password,
    );
    if (!user || !ok) {
      throw new ApiException(
        401,
        'INVALID_CREDENTIALS',
        '이메일 또는 비밀번호가 올바르지 않습니다',
      );
    }
    if (!user.emailVerifiedAt) {
      throw new ApiException(
        403,
        'EMAIL_NOT_VERIFIED',
        '메일 인증을 먼저 완료해 주세요',
      );
    }
    return this.issue(user.id, randomUUID());
  }

  // AUTH-5. 사용할 때마다 교체. 이미 교체·폐기된 토큰이 오면 같은 family를 모두 폐기.
  async refresh(refreshToken: string | undefined): Promise<IssuedTokens> {
    if (!refreshToken) throw refreshInvalid();
    const now = this.clock.now();
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });
    if (!row) throw refreshInvalid();
    if (row.revokedAt) {
      await this.revokeFamily(row.familyId, now);
      this.logger.warn(
        `refresh 재사용 감지: user=${row.userId} family=${row.familyId}`,
      );
      throw refreshInvalid();
    }
    if (
      row.expiresAt <= now ||
      row.user.deletedAt ||
      !row.user.emailVerifiedAt
    ) {
      throw refreshInvalid();
    }
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (count !== 1) {
      // 동시에 같은 토큰이 두 번 쓰임 → 재사용으로 본다
      await this.revokeFamily(row.familyId, now);
      throw refreshInvalid();
    }
    return this.issue(row.userId, row.familyId);
  }

  // AUTH-6. 토큰이 없거나 모르는 값이어도 성공으로 취급.
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
    });
    if (row) await this.revokeFamily(row.familyId, this.clock.now());
  }

  private limitMail(email: string, ip: string): void {
    this.limiter.consume([
      { key: `mail:email:${email}`, rule: MAIL_EMAIL_RULE },
      { key: `mail:ip:${ip}`, rule: MAIL_IP_RULE },
    ]);
  }

  private async sendVerification(user: User): Promise<void> {
    const token = generateToken();
    const now = this.clock.now();
    await this.prisma.emailVerification.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
      },
    });
    const origin = this.config.get('FR_ORIGIN', { infer: true });
    try {
      await this.mail.sendVerification(
        user.email,
        `${origin}/verify-email?token=${encodeURIComponent(token)}`,
      );
    } catch (e) {
      // 발송 실패가 계정 존재 여부를 드러내는 응답 차이가 되면 안 된다 — 로그만
      this.logger.error(
        `인증 메일 발송 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private async issue(userId: string, familyId: string): Promise<IssuedTokens> {
    const now = this.clock.now();
    const refreshToken = generateToken();
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      },
    });
    const accessToken = await this.jwt.signAsync(
      { sub: userId },
      { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    );
    return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS, refreshToken };
  }

  private async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hashPassword(generateToken());
    return this.dummyHash;
  }
}

function tokenInvalid(): ApiException {
  return new ApiException(
    400,
    'TOKEN_INVALID',
    '인증 링크가 올바르지 않거나 만료되었습니다',
  );
}

function refreshInvalid(): ApiException {
  return new ApiException(401, 'REFRESH_INVALID', '다시 로그인해 주세요');
}
