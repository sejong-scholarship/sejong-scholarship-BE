import { SmtpMailSender } from './mail-sender.js';

describe('SmtpMailSender', () => {
  it('받는 사람에게 인증 링크를 본문과 HTML로 보낸다', async () => {
    const send = vi.fn().mockResolvedValue({});
    const link = 'https://fr.example.com/verify-email?token=abc';
    await new SmtpMailSender({ send }).sendVerification('a@sju.ac.kr', link, {
      passwordRequired: false,
    });
    const mail = send.mock.calls[0][0];
    expect(mail.to).toEqual({ address: 'a@sju.ac.kr' });
    expect(mail.text).toContain(link);
    expect(String(mail.html)).toContain(`href="${link}"`);
  });

  it('비밀번호 입력 안내는 가입 인증 메일에만 넣는다', async () => {
    const send = vi.fn().mockResolvedValue({});
    const sender = new SmtpMailSender({ send });
    const link = 'https://fr.example.com/verify-email?token=abc';
    await sender.sendVerification('a@sju.ac.kr', link, {
      passwordRequired: true,
    });
    await sender.sendVerification('a@sju.ac.kr', link, {
      passwordRequired: false,
    });
    const [signup, student] = send.mock.calls.map((c) => c[0]);
    for (const body of [signup.text, String(signup.html)]) {
      expect(body).toContain('가입할 때 정한 비밀번호를 입력');
    }
    expect(student.text).not.toContain('비밀번호');
    expect(String(student.html)).not.toContain('비밀번호');
  });

  it('발송 실패는 호출한 쪽으로 던진다', async () => {
    const send = vi.fn().mockRejectedValue(new Error('535'));
    await expect(
      new SmtpMailSender({ send }).sendVerification(
        'a@sju.ac.kr',
        'https://x.example.com',
        { passwordRequired: false },
      ),
    ).rejects.toThrow('535');
  });
});
