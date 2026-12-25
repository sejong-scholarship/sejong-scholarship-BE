import { createHash, randomBytes } from 'node:crypto';

// 메일 인증 · refresh 토큰: 32바이트 랜덤 (base64url). DB에는 SHA-256 hex만 저장한다.
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
