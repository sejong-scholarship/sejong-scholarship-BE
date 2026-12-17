import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';
import { MAIL_SENDER, MockMailSender } from './mail-sender.js';

@Global()
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        if (config.get('MAIL_MOCK', { infer: true }))
          return new MockMailSender();
        throw new Error(
          'MAIL_MOCK=false인데 SMTP 발송 구현이 아직 없습니다 (배포 때 추가)',
        );
      },
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
