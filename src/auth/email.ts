// 이메일은 앞뒤 공백 제거 후 소문자로 저장·비교한다.
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// 도메인이 허용 목록에 정확히 있는지 (서브도메인은 별도로 적어야 함).
export function isAllowedDomain(
  email: string,
  allowed: readonly string[],
): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  return allowed.includes(email.slice(at + 1));
}
