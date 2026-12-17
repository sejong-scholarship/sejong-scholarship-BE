import * as argon2 from 'argon2';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;

// argon2id 해시 (argon2 패키지 기본값 = argon2id).
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(
  hash: string,
  password: string,
): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// 비밀번호 규칙 (auth.md): 10자 이상, 72바이트 이하, 이메일과 같으면 안 됨. 문제 없으면 null.
export function passwordProblem(
  password: string,
  email: string,
): string | null {
  if (Array.from(password).length < PASSWORD_MIN_LENGTH) {
    return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다`;
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `비밀번호는 ${PASSWORD_MAX_BYTES}바이트 이하여야 합니다`;
  }
  if (password.toLowerCase() === email.trim().toLowerCase()) {
    return '비밀번호는 이메일과 같을 수 없습니다';
  }
  return null;
}
