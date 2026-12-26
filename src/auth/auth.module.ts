import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { CLOCK, systemClock } from '../common/clock.js';
import { IpRateLimit } from '../common/ip-rate-limit.js';
import type { Env } from '../config/env.validation.js';
import { MailModule } from '../mail/mail.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { MailQuota } from './mail-quota.js';
import { StudentVerifiedGuard } from './student-verified.guard.js';
import { RateLimiter } from './rate-limiter.js';

// 학생 인증 (ADR-007). JwtAuthGuard·JwtService는 /me 등 다른 모듈이 쓴다.
@Global()
@Module({
  imports: [
    MailModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    RateLimiter,
    MailQuota,
    IpRateLimit,
    JwtAuthGuard,
    StudentVerifiedGuard,
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [
    JwtAuthGuard,
    StudentVerifiedGuard,
    JwtModule,
    RateLimiter,
    MailQuota,
    CLOCK,
  ],
})
export class AuthModule {}
