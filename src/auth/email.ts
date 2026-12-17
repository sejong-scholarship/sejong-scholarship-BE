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

// sju_email 중복 검사·저장용 정규화: 소문자 + 로컬 파트의 `+` 이하 제거 (a+x@sju.ac.kr → a@sju.ac.kr).
// 로컬 파트가 비면 null. 입력은 @sju.ac.kr 주소여야 한다.
export function normalizeSjuEmail(email: string): string | null {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  if (at <= 0) return null;
  const plus = normalized.indexOf('+');
  const local = normalized.slice(0, plus >= 0 && plus < at ? plus : at);
  if (!local) return null;
  return `${local}@${normalized.slice(at + 1)}`;
}
