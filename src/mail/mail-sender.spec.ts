import { SmtpMailSender } from './mail-sender.js';

describe('SmtpMailSender', () => {
  it('받는 사람에게 인증 링크를 본문과 HTML로 보낸다', async () => {
    const send = vi.fn().mockResolvedValue({});
    const link = 'https://fr.example.com/verify-email?token=abc';
    await new SmtpMailSender({ send }).sendVerification('a@sju.ac.kr', link);
    const mail = send.mock.calls[0][0];
    expect(mail.to).toEqual({ address: 'a@sju.ac.kr' });
    expect(mail.text).toContain(link);
    expect(String(mail.html)).toContain(`href="${link}"`);
  });

  it('발송 실패는 호출한 쪽으로 던진다', async () => {
    const send = vi.fn().mockRejectedValue(new Error('535'));
    await expect(
      new SmtpMailSender({ send }).sendVerification('a@sju.ac.kr', 'https://x.example.com'),
    ).rejects.toThrow('535');
  });
});
