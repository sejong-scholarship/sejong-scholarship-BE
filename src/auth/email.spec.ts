import { isSjuEmail, normalizeEmail, normalizeSjuEmail } from './email.js';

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

  it('normalizeSjuEmail은 소문자 + 로컬 파트의 + 이하 제거', () => {
    expect(normalizeSjuEmail(' A+tag@Sju.ac.kr ')).toBe('a@sju.ac.kr');
    expect(normalizeSjuEmail('a+b+c@sju.ac.kr')).toBe('a@sju.ac.kr');
    expect(normalizeSjuEmail('a@sju.ac.kr')).toBe('a@sju.ac.kr');
    expect(normalizeSjuEmail('+x@sju.ac.kr')).toBeNull();
    expect(normalizeSjuEmail('nodomain')).toBeNull();
  });
});
