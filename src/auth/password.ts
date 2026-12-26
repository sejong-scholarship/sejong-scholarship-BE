import * as argon2 from 'argon2';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;

// argon2는 한 번에 64MB를 쓴다. 스레드풀(4개)만큼 겹치면 256MB라 운영 컨테이너(450MB)에서 메모리가 모자라므로
// 동시에 두 개까지만 계산하고 나머지는 차례를 기다린다.
export const MAX_CONCURRENT_HASHES = 2;
let running = 0;
const waiting: Array<() => void> = [];

async function withHashSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running < MAX_CONCURRENT_HASHES) running++;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // 끝난 쪽이 자리를 넘겨준다
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

// argon2id 해시 (argon2 패키지 기본값 = argon2id).
export function hashPassword(password: string): Promise<string> {
  return withHashSlot(() => argon2.hash(password, { type: argon2.argon2id }));
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await withHashSlot(() => argon2.verify(hash, password));
  } catch {
    return false;
  }
}

// 비밀번호 규칙 (auth.md): 10자 이상, 72바이트 이하, 이메일과 같으면 안 됨. 문제 없으면 null.
export function passwordProblem(password: string, email: string): string | null {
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
