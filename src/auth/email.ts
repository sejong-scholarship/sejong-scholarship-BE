// 이메일은 앞뒤 공백 제거 후 소문자로 저장·비교한다.
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const SJU_DOMAIN = 'sju.ac.kr';

// 정확히 @sju.ac.kr 인지 (서브도메인·접미사 위장 불가). 입력은 normalizeEmail을 거친 값.
export function isSjuEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  return at > 0 && email.slice(at + 1) === SJU_DOMAIN;
}
