import { generateToken, hashToken } from './tokens.js';

describe('tokens', () => {
  it('32바이트 랜덤 → base64url 43자, 매번 다름', () => {
    const a = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(a);
  });

  it('해시는 SHA-256 hex (원문과 다름, 같은 입력은 같은 값)', () => {
    const h = hashToken('abc');
    expect(h).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashToken('abc')).toBe(h);
  });
});
