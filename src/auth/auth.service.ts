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
import { isSjuEmail, normalizeEmail, normalizeSjuEmail } from './email.js';
import { MailQuota } from './mail-quota.js';
import { hashPassword, passwordProblem, verifyPassword } from './password.js';
import {
  LOGIN_IP_RULE,
  LOGIN_RULE,
  MAIL_EMAIL_RULE,
  RateLimiter,
  VERIFY_IP_RULE,
  VERIFY_TOKEN_RULE,
} from './rate-limiter.js';
import { generateToken, hashToken } from './tokens.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
// 교체 직후 이 시간 안에 같은 토큰이 다시 오면 동시 요청(브라우저 탭 등)으로 본다
export const REFRESH_GRACE_MS = 10_000;

// 정상 동시 요청에서 진 쪽: 401이지만 브라우저에는 승자가 받은 새 쿠키가 있으므로 쿠키를 지우지 않는다.
export class RefreshRaceLostException extends ApiException {
  constructor() {
    super(401, 'REFRESH_INVALID', '다시 로그인해 주세요');
  }
}

type DbClient = Prisma.TransactionClient;
interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_at: Date | null;
}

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
    private readonly mailQuota: MailQuota,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  // AUTH-1. 결과는 항상 같다 (이미 있는 이메일이어도 202).
  async signup(rawEmail: string, password: string, ip: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const problem = passwordProblem(password, email);
    if (problem) throw new ApiException(400, 'VALIDATION_FAILED', problem);
    this.limitMail(email, ip);

    // 모든 분기에서 가장 먼저 같은 비용의 해시를 한다 (응답 시간으로 계정 존재를 알 수 없게)
    const passwordHash = await hashPassword(password);
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing?.emailVerifiedAt || existing?.deletedAt) {
      // 인증된 계정: 아무것도 바꾸지 않고, 다른 분기와 비슷한 DB 작업량만 맞춘다
      await this.padWork(2);
      return;
    }
    if (!this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true })) {
      await this.signupWithoutMail(email, passwordHash);
      return;
    }
    let user = existing;
    if (!user) {
      try {
        user = await this.prisma.user.create({ data: { email, passwordHash } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          await this.padWork(1);
          return; // 동시 가입
        }
        throw e;
      }
    } else {
      await this.padWork(1);
    }
    // 이 요청의 비밀번호 해시는 이 요청의 인증 링크에만 묶인다. 링크를 열려면 그 비밀번호가 필요하므로
    // 예전 링크는 그대로 둔다 (남이 같은 메일로 가입해도 먼저 가입한 사람의 링크·비밀번호가 유효하다).
    await this.sendVerification(user, passwordHash);
  }

  // 메일 인증을 끈 동안의 가입: 메일 소유를 확인하지 않고 바로 쓸 수 있는 계정으로 만든다.
  // 확인되지 않은 주소이므로 @sju.ac.kr이어도 자동 재학생 인증은 하지 않는다.
  private async signupWithoutMail(email: string, passwordHash: string): Promise<void> {
    const emailVerifiedAt = this.clock.now();
    // 미인증으로 남아 있던 계정이면 이번 요청의 비밀번호로 연다. 그사이 인증된 계정은 건드리지 않는다.
    const { count } = await this.prisma.user.updateMany({
      where: { email, emailVerifiedAt: null, deletedAt: null },
      data: { passwordHash, emailVerifiedAt },
    });
    if (count > 0) return;
    await this.prisma.user.createMany({
      data: [{ email, passwordHash, emailVerifiedAt }],
      skipDuplicates: true, // 동시 가입
    });
  }

  // AUTH-2. 없음·만료·사용됨을 구분하지 않는다. 링크를 가진 것만으로는 안 되고 가입 때 정한 비밀번호가 필요하다.
  async verifyEmail(token: string, password: string, ip: string): Promise<void> {
    const tokenHash = hashToken(token);
    // 해시 검증(argon2) 전에 소비
    this.limiter.consume([
      { key: `verify:token:${tokenHash}`, rule: VERIFY_TOKEN_RULE },
      { key: `verify:ip:${ip}`, rule: VERIFY_IP_RULE },
    ]);
    const now = this.clock.now();
    const row = await this.prisma.emailVerification.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      !row ||
      row.purpose !== 'signup' ||
      row.usedAt ||
      row.expiresAt <= now ||
      row.user.deletedAt
    ) {
      throw tokenInvalid();
    }
    // 옛 행은 토큰에 해시가 없어 계정의 해시와 비교한다
    const passwordHash = row.passwordHash ?? row.user.passwordHash;
    if (!(await verifyPassword(passwordHash, password))) {
      // 토큰은 소모하지 않는다
      throw new ApiException(
        400,
        'PASSWORD_MISMATCH',
        '가입할 때 정한 비밀번호와 다릅니다',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // 계정 행을 먼저 잠가 같은 계정의 링크 여러 개가 동시에 와도 차례로 처리한다 (교착 방지)
      const account = await tx.user.updateMany({
        where: { id: row.userId, emailVerifiedAt: null, deletedAt: null },
        data: { emailVerifiedAt: now, passwordHash },
      });
      // 조건부 갱신으로 동시에 두 번 눌러도 한 번만 성공
      const used = await tx.emailVerification.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: now },
      });
      // 이미 인증된 계정에 남은 링크는 사용된 것으로 본다
      if (account.count !== 1 || used.count !== 1) throw tokenInvalid();
      await tx.emailVerification.updateMany({
        where: { userId: row.userId, usedAt: null, purpose: 'signup' },
        data: { usedAt: now },
      });
    });
    await this.autoVerifySjuEmail(row.userId, row.user.email, now);
  }

  // 가입 메일이 @sju.ac.kr이고 방금 메일 인증을 마쳤다면 재학생 인증(sju_email)도 함께 한다 (PRD-008).
  // 다른 계정이 이미 같은 sju_email(별칭 정규화 기준)로 인증했다면 자동 인증만 건너뛴다 — 가입 인증은 이미 성공했다.
  private async autoVerifySjuEmail(
    userId: string,
    signupEmail: string,
    now: Date,
  ): Promise<void> {
    const email = normalizeEmail(signupEmail);
    if (!isSjuEmail(email)) return;
    const sjuEmail = normalizeSjuEmail(email);
    if (!sjuEmail) return;
    try {
      const taken = await this.prisma.user.findFirst({
        where: { sjuEmail, id: { not: userId } },
        select: { id: true },
      });
      if (taken) return;
      await this.prisma.user.updateMany({
        where: { id: userId, deletedAt: null, studentVerifiedAt: null },
        data: {
          studentVerifiedAt: now,
          studentVerificationMethod: 'sju_email',
          sjuEmail,
        },
      });
    } catch (e) {
      // 동시에 같은 sju_email로 인증한 다른 계정(P2002)이면 건너뛴다. 그 밖의 오류도 가입 인증을 실패시키지 않는다.
      if (
        !(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        )
      ) {
        this.logger.error(
          `가입 시 학교 메일 자동 재학생 인증 실패: ${e instanceof Error ? e.name : 'unknown'}`,
        );
      }
    }
  }

  // AUTH-3. 결과는 항상 같다.
  async resendVerification(rawEmail: string, ip: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    this.limitMail(email, ip);
    if (!this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true })) return; // 다시 가입하면 바로 열린다
    const user = await this.prisma.user.findFirst({
      where: { email, emailVerifiedAt: null, deletedAt: null },
    });
    if (user) {
      // 가장 최근 가입 요청의 비밀번호 해시를 이어 받는다 (재발송 링크가 선점자 비밀번호를 적용하지 않게)
      const latest = await this.prisma.emailVerification.findFirst({
        where: { userId: user.id, purpose: 'signup' },
        orderBy: { createdAt: 'desc' },
      });
      await this.sendVerification(user, latest?.passwordHash ?? null);
    } else {
      // 없는 계정도 같은 종류의 작업을 한다 (토큰 생성·해시, 조회, 쓰기 자리)
      hashToken(generateToken());
      await this.padWork(2);
    }
  }

  // AUTH-4
  async login(rawEmail: string, password: string, ip: string): Promise<IssuedTokens> {
    const email = normalizeEmail(rawEmail);
    // 해시 검증(argon2) 전에 소비: IP 단독 + 이메일·IP 조합
    this.limiter.consume([
      { key: `login:ip:${ip}`, rule: LOGIN_IP_RULE },
      { key: `login:${email}|${ip}`, rule: LOGIN_RULE },
    ]);
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });
    const ok = await verifyPassword(user?.passwordHash ?? (await this.getDummyHash()), password);
    if (!user || !ok) {
      throw new ApiException(
        401,
        'INVALID_CREDENTIALS',
        '이메일 또는 비밀번호가 올바르지 않습니다',
      );
    }
    if (!user.emailVerifiedAt) {
      throw new ApiException(403, 'EMAIL_NOT_VERIFIED', '메일 인증을 먼저 완료해 주세요');
    }
    return this.issue(this.prisma, user.id, randomUUID());
  }

  // AUTH-5. 사용할 때마다 교체. 회전과 새 토큰 발급은 한 트랜잭션, 이전 토큰 행은 FOR UPDATE로 잠가 직렬화.
  // 교체된 토큰이 교체 후 REFRESH_GRACE_MS 안에 다시 오면 동시 요청이므로 401만 (family 유지),
  // 그 뒤의 재사용이면 같은 family를 모두 폐기한다.
  async refresh(refreshToken: string | undefined): Promise<IssuedTokens> {
    if (!refreshToken) throw refreshInvalid();
    const now = this.clock.now();
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<{ tokens: IssuedTokens } | { fail: 'invalid' | 'race' | 'reuse' }> => {
        const rows = await tx.$queryRaw<RefreshRow[]>`
          SELECT id, user_id, family_id, expires_at, revoked_at, replaced_at
          FROM refresh_tokens WHERE token_hash = ${hashToken(refreshToken)} FOR UPDATE`;
        const row = rows[0];
        if (!row) return { fail: 'invalid' };
        if (row.replaced_at && now.getTime() - row.replaced_at.getTime() <= REFRESH_GRACE_MS) {
          return { fail: 'race' };
        }
        if (row.revoked_at) {
          await this.revokeFamily(tx, row.family_id, now);
          this.logger.warn(`refresh 재사용 감지: user=${row.user_id} family=${row.family_id}`);
          return { fail: 'reuse' };
        }
        const user = await tx.user.findUnique({ where: { id: row.user_id } });
        if (row.expires_at <= now || !user || user.deletedAt || !user.emailVerifiedAt) {
          return { fail: 'invalid' };
        }
        await tx.refreshToken.update({
          where: { id: row.id },
          data: { revokedAt: now, replacedAt: now },
        });
        return { tokens: await this.issue(tx, row.user_id, row.family_id) };
      },
    );
    if ('tokens' in outcome) return outcome.tokens;
    if (outcome.fail === 'race') throw new RefreshRaceLostException();
    throw refreshInvalid();
  }

  // AUTH-6. 토큰이 없거나 모르는 값이어도 성공으로 취급.
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
    });
    if (row) await this.revokeFamily(this.prisma, row.familyId, this.clock.now());
  }

  private limitMail(email: string, ip: string): void {
    this.mailQuota.consume(ip, [
      { key: `mail:email:${email}`, rule: MAIL_EMAIL_RULE },
    ]);
  }

  // 인증 행을 만들고 메일은 응답을 기다리게 하지 않고 보낸다 (발송 지연·실패가 계정 존재 여부를 드러내지 않게).
  private async sendVerification(
    user: User,
    passwordHash: string | null,
  ): Promise<void> {
    const token = generateToken();
    const now = this.clock.now();
    await this.prisma.emailVerification.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
        passwordHash,
      },
    });
    const origin = this.config.get('FR_ORIGIN', { infer: true });
    const link = `${origin}/verify-email?token=${encodeURIComponent(token)}`;
    void (async () => {
      try {
        await this.mail.sendVerification(user.email, link, {
          passwordRequired: true,
        });
      } catch (e) {
        // 링크·토큰은 로그에 남기지 않는다
        this.logger.error(`인증 메일 발송 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  }

  // 분기마다 DB 왕복 횟수를 비슷하게 맞추는 자리 채우기
  private async padWork(times: number): Promise<void> {
    for (let i = 0; i < times; i++) await this.prisma.$queryRaw`SELECT 1`;
  }

  private async issue(
    db: DbClient | PrismaService,
    userId: string,
    familyId: string,
  ): Promise<IssuedTokens> {
    const now = this.clock.now();
    const refreshToken = generateToken();
    await db.refreshToken.create({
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

  private async revokeFamily(
    db: DbClient | PrismaService,
    familyId: string,
    now: Date,
  ): Promise<void> {
    await db.refreshToken.updateMany({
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
  return new ApiException(400, 'TOKEN_INVALID', '인증 링크가 올바르지 않거나 만료되었습니다');
}

function refreshInvalid(): ApiException {
  return new ApiException(401, 'REFRESH_INVALID', '다시 로그인해 주세요');
}
