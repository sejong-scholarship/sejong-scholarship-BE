import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import {
  ADMIN_LOGIN_GLOBAL_RULE,
  ADMIN_LOGIN_IP_RULE,
  RateLimiter,
} from '../../auth/rate-limiter.js';
import { ApiException } from '../../common/api-exception.js';
import { CLOCK, type Clock } from '../../common/clock.js';
import type { Env } from '../../config/env.validation.js';

export const ADMIN_AUDIENCE = 'admin';
export const ADMIN_TOKEN_TTL_SECONDS = 8 * 60 * 60;
export const ADMIN_INVALID_CREDENTIALS_MESSAGE = '아이디 또는 비밀번호가 올바르지 않습니다';

const IP_KEY = (ip: string) => `admin-login-fail:ip:${ip}`;
const GLOBAL_KEY = 'admin-login-fail:global';

export interface AdminLoginResult {
  accessToken: string;
  expiresIn: number;
  username: string;
}

export interface AdminCredentials {
  username: string;
  passwordHash: string;
  jwtSecret: string;
}

// 문자열을 SHA-256으로 길이를 맞춘 뒤 상수 시간 비교한다 (길이도 드러내지 않음).
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

// 관리자 계정 1개 (env). 학생 JWT와 서명 키·aud가 모두 다르다. 실패는 메모리 기준으로 제한한다.
@Injectable()
export class AdminAuthService implements OnModuleInit {
  // 학생용 JwtModule과 분리된 인스턴스 (키는 호출마다 넘긴다)
  private readonly jwt = new JwtService();
  private dummyHash?: { source: string; hash: Promise<string> };

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // 첫 요청만 가짜 해시를 만드느라 느려지지 않게 미리 만든다 (첫 응답 시간으로 아이디를 알 수 없게).
  onModuleInit(): void {
    const creds = this.credentials();
    if (creds) void this.getDummyHash(creds.passwordHash).catch(() => undefined);
  }

  /** 세 env가 모두 있을 때만 값을 돌려준다. 없으면 관리자 기능 전체가 꺼진다. */
  credentials(): AdminCredentials | undefined {
    const username = this.config.get('ADMIN_USERNAME', { infer: true });
    const passwordHash = this.config.get('ADMIN_PASSWORD_HASH', { infer: true });
    const jwtSecret = this.config.get('ADMIN_JWT_SECRET', { infer: true });
    if (!username || !passwordHash || !jwtSecret) return undefined;
    return { username, passwordHash, jwtSecret };
  }

  async login(username: string, password: string, ip: string): Promise<AdminLoginResult> {
    const creds = this.credentials();
    if (!creds) throw new Error('admin disabled');
    if (
      this.limiter.isExhausted(IP_KEY(ip), ADMIN_LOGIN_IP_RULE) ||
      this.limiter.isExhausted(GLOBAL_KEY, ADMIN_LOGIN_GLOBAL_RULE)
    ) {
      throw new ApiException(
        429,
        'RATE_LIMITED',
        '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요',
      );
    }
    // 느린 해시 검증 전에 실패 자리를 먼저 잡는다. 검사와 기록 사이에 await가 없으므로
    // 동시에 들어온 요청도 한도를 넘지 못한다 (검증 중인 요청이 모두 검사를 통과하는 것을 막음).
    // 성공하면 자리를 돌려줘서 결과적으로 실패만 센다.
    const ipKey = IP_KEY(ip);
    const ipAt = this.limiter.record(ipKey, ADMIN_LOGIN_IP_RULE);
    const globalAt = this.limiter.record(GLOBAL_KEY, ADMIN_LOGIN_GLOBAL_RULE);
    const usernameOk = safeEqual(username, creds.username);
    // 아이디가 틀려도 같은 비용(같은 argon2 파라미터)의 검증을 해서 응답 시간으로 아이디를 알아내지 못하게 한다.
    const hash = usernameOk ? creds.passwordHash : await this.getDummyHash(creds.passwordHash);
    let passwordOk = false;
    try {
      passwordOk = await argon2.verify(hash, password);
    } catch {
      passwordOk = false;
    }
    if (!usernameOk || !passwordOk) {
      throw new ApiException(401, 'INVALID_CREDENTIALS', ADMIN_INVALID_CREDENTIALS_MESSAGE);
    }
    this.limiter.release(ipKey, ipAt);
    this.limiter.release(GLOBAL_KEY, globalAt);
    const accessToken = await this.jwt.signAsync(
      {},
      {
        secret: creds.jwtSecret,
        algorithm: 'HS256',
        audience: ADMIN_AUDIENCE,
        subject: creds.username,
        expiresIn: ADMIN_TOKEN_TTL_SECONDS,
      },
    );
    return { accessToken, expiresIn: ADMIN_TOKEN_TTL_SECONDS, username: creds.username };
  }

  /** 유효한 관리자 토큰이면 username, 아니면 undefined. */
  async verify(token: string, creds: AdminCredentials): Promise<string | undefined> {
    try {
      const payload = await this.jwt.verifyAsync<{ sub?: unknown }>(token, {
        secret: creds.jwtSecret,
        algorithms: ['HS256'],
        audience: ADMIN_AUDIENCE,
        clockTimestamp: Math.floor(this.clock.now().getTime() / 1000),
      });
      if (typeof payload.sub !== 'string' || !safeEqual(payload.sub, creds.username)) {
        return undefined;
      }
      return payload.sub;
    } catch {
      return undefined;
    }
  }

  // 설정된 해시와 같은 m·t·p로 만든 가짜 해시 (아이디가 틀렸을 때 검증 비용을 맞춘다). 해시가 바뀌면 다시 만든다.
  private getDummyHash(passwordHash: string): Promise<string> {
    if (this.dummyHash?.source !== passwordHash) {
      const params = /\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(passwordHash);
      const options = params
        ? {
            memoryCost: Number(params[1]),
            timeCost: Number(params[2]),
            parallelism: Number(params[3]),
          }
        : {};
      this.dummyHash = {
        source: passwordHash,
        hash: argon2.hash(randomBytes(16).toString('hex'), {
          type: argon2.argon2id,
          ...options,
        }),
      };
    }
    return this.dummyHash.hash;
  }
}
