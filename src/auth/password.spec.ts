import { hashPassword, passwordProblem, verifyPassword } from './password.js';

describe('password', () => {
  it('argon2id 해시를 만들고 검증한다', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(hash, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(hash, 'wrong password 1')).toBe(false);
  });

  it('깨진 해시는 false (예외 없음)', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });

  it('규칙: 10자 미만 · 72바이트 초과 · 이메일과 동일', () => {
    expect(passwordProblem('short', 'a@sju.ac.kr')).toMatch(/10자/);
    expect(passwordProblem('a'.repeat(73), 'a@sju.ac.kr')).toMatch(/72바이트/);
    expect(passwordProblem('가'.repeat(25), 'a@sju.ac.kr')).toMatch(/72바이트/); // 75바이트
    expect(passwordProblem('Student@Sju.ac.kr', 'student@sju.ac.kr')).toMatch(
      /이메일/,
    );
    expect(passwordProblem('a-good-password', 'a@sju.ac.kr')).toBeNull();
    expect(passwordProblem('가'.repeat(24), 'a@sju.ac.kr')).toBeNull(); // 72바이트
  });
});
