import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailModule as NestMailModule, Mailer, SmtpTransport } from '@nestjs/mail';
import type { Env } from '../config/env.validation.js';
import { MAIL_SENDER, type MailSender, MockMailSender, SmtpMailSender } from './mail-sender.js';

const FROM_NAME = '세종 장학 매칭';

@Global()
@Module({
  imports: [
    NestMailModule.forRootAsync({
      isGlobal: false,
      inject: [ConfigService],
      // 연결은 실제로 보낼 때 맺는다. mock·인증 끔이면 만들어만 두고 쓰지 않는다.
      useFactory: (config: ConfigService<Env, true>) => {
        const user = config.get('SMTP_USER', { infer: true });
        const pass = config.get('SMTP_PASS', { infer: true });
        return {
          transport: new SmtpTransport({
            host: config.get('SMTP_HOST', { infer: true }),
            port: config.get('SMTP_PORT', { infer: true }),
            auth: user && pass ? { user, pass } : undefined,
          }),
          from: user ? { name: FROM_NAME, address: user } : undefined,
        };
      },
    }),
  ],
  providers: [
    {
      provide: MAIL_SENDER,
      inject: [ConfigService, Mailer],
      useFactory: (config: ConfigService<Env, true>, mailer: Mailer): MailSender => {
        if (!config.get('EMAIL_VERIFICATION_ENABLED', { infer: true })) {
          new Logger('Mail').warn(
            'EMAIL_VERIFICATION_ENABLED=false: 메일 확인 없이 가입과 학교 메일 인증을 통과시킵니다',
          );
          return new MockMailSender(); // 이 모드에서는 호출되지 않는다
        }
        return config.get('MAIL_MOCK', { infer: true })
          ? new MockMailSender()
          : new SmtpMailSender(mailer);
      },
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
