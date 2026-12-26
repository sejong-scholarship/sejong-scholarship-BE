import { Logger } from '@nestjs/common';
import { html, type Mailer } from '@nestjs/mail';

export const MAIL_SENDER = Symbol('MAIL_SENDER');

// 메일 발송 인터페이스 (ADR-007). 가입 인증과 학교 메일 인증이 같이 쓴다.
export interface VerificationMailOptions {
  /** 링크를 연 뒤 비밀번호를 입력해야 하는지 (가입 인증만) */
  passwordRequired: boolean;
}

export interface MailSender {
  sendVerification(
    to: string,
    link: string,
    options: VerificationMailOptions,
  ): Promise<void>;
}

// MAIL_MOCK=true: 메일 대신 인증 링크를 서버 로그에 출력한다.
export class MockMailSender implements MailSender {
  private readonly logger = new Logger('MockMail');

  sendVerification(to: string, link: string): Promise<void> {
    this.logger.log(`[MAIL_MOCK] ${to} 인증 링크: ${link}`);
    return Promise.resolve();
  }
}

// MAIL_MOCK=false: SMTP(기본 Gmail)로 보낸다. 링크·토큰은 로그에 남기지 않는다.
export class SmtpMailSender implements MailSender {
  constructor(private readonly mailer: Pick<Mailer, 'send'>) {}

  async sendVerification(
    to: string,
    link: string,
    { passwordRequired }: VerificationMailOptions,
  ): Promise<void> {
    const guide = `${
      passwordRequired
        ? '아래 링크를 열고 가입할 때 정한 비밀번호를 입력하면 메일 인증이 완료됩니다.'
        : '아래 링크를 열면 메일 인증이 완료됩니다.'
    } 링크는 24시간 동안 한 번만 쓸 수 있습니다.`;
    await this.mailer.send({
      to: { address: to },
      subject: '[세종 장학 매칭] 메일 인증',
      text: [
        guide,
        '',
        link,
        '',
        '본인이 요청하지 않았다면 이 메일을 무시해 주세요.',
      ].join('\n'),
      html: html`<p>${guide}</p>
<p><a href="${link}">메일 인증하기</a></p>
<p>버튼이 열리지 않으면 이 주소를 복사해 브라우저에 붙여넣으세요.<br>${link}</p>
<p>본인이 요청하지 않았다면 이 메일을 무시해 주세요.</p>`,
    });
  }
}
