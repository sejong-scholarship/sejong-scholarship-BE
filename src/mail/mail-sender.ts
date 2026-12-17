import { Logger } from '@nestjs/common';

export const MAIL_SENDER = Symbol('MAIL_SENDER');

// 메일 발송 인터페이스. 지금은 mock만 있고 SMTP 구현은 배포 때 추가한다 (ADR-007).
export interface MailSender {
  sendVerification(to: string, link: string): Promise<void>;
}

// MAIL_MOCK=true: 메일 대신 인증 링크를 서버 로그에 출력한다.
export class MockMailSender implements MailSender {
  private readonly logger = new Logger('MockMail');

  sendVerification(to: string, link: string): Promise<void> {
    this.logger.log(`[MAIL_MOCK] ${to} 인증 링크: ${link}`);
    return Promise.resolve();
  }
}
