import { isSjuEmail, normalizeEmail } from './email.js';

describe('email', () => {
  it('normalizeEmail은 공백 제거 + 소문자', () => {
    expect(normalizeEmail('  A@Sju.AC.kr ')).toBe('a@sju.ac.kr');
  });

  it('isSjuEmail은 정확히 @sju.ac.kr만 true', () => {
    expect(isSjuEmail('a@sju.ac.kr')).toBe(true);
    expect(isSjuEmail('a@gmail.com')).toBe(false);
    expect(isSjuEmail('a@evil.sju.ac.kr')).toBe(false);
    expect(isSjuEmail('a@sju.ac.kr.evil.com')).toBe(false);
    expect(isSjuEmail('a@xsju.ac.kr')).toBe(false);
    expect(isSjuEmail('@sju.ac.kr')).toBe(false);
    expect(isSjuEmail('nodomain')).toBe(false);
  });
});
