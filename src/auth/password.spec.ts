import * as argon2 from 'argon2';
import {
  MAX_CONCURRENT_HASHES,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from './password.js';

// 실제 argon2를 쓰되 호출을 가로챌 수 있게 감싼다
vi.mock('argon2', async (original) => {
  const real = await original<typeof import('argon2')>();
  return { ...real, hash: vi.fn(real.hash), verify: vi.fn(real.verify) };
});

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
    expect(passwordProblem('Student@Sju.ac.kr', 'student@sju.ac.kr')).toMatch(/이메일/);
    expect(passwordProblem('a-good-password', 'a@sju.ac.kr')).toBeNull();
    expect(passwordProblem('가'.repeat(24), 'a@sju.ac.kr')).toBeNull(); // 72바이트
  });

  it('해시 계산은 동시에 두 개까지만, 실패해도 자리를 돌려준다', async () => {
    let running = 0;
    let peak = 0;
    const slow = async (ok: boolean) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      if (!ok) throw new Error('broken');
      return true;
    };
    vi.mocked(argon2.hash).mockImplementation((async () => {
      await slow(true);
      return 'h';
    }) as never);
    vi.mocked(argon2.verify).mockImplementation((_h, p) => slow(p !== 'x'));
    const results = await Promise.all([
      ...Array.from({ length: 10 }, () => verifyPassword('h', 'x')),
      ...Array.from({ length: 10 }, () => verifyPassword('h', 'ok')),
      ...Array.from({ length: 5 }, () => hashPassword('p')),
    ]);
    expect(results.slice(0, 20)).toEqual([
      ...Array<boolean>(10).fill(false),
      ...Array<boolean>(10).fill(true),
    ]);
    expect(peak).toBe(MAX_CONCURRENT_HASHES);
    expect(running).toBe(0);
  });
});
