import { isAllowedDomain, normalizeEmail } from './email.js';

describe('email', () => {
  it('소문자·공백 제거', () => {
    expect(normalizeEmail('  Stu@SJU.ac.kr ')).toBe('stu@sju.ac.kr');
  });

  it('도메인 정확히 일치만 허용', () => {
    const allowed = ['sju.ac.kr', 'sejong.ac.kr'];
    expect(isAllowedDomain('a@sju.ac.kr', allowed)).toBe(true);
    expect(isAllowedDomain('a@gmail.com', allowed)).toBe(false);
    expect(isAllowedDomain('a@evil.sju.ac.kr', allowed)).toBe(false);
    expect(isAllowedDomain('a@sju.ac.kr.evil.com', allowed)).toBe(false);
    expect(isAllowedDomain('nodomain', allowed)).toBe(false);
  });
});
