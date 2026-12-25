import { createHmac } from 'node:crypto';

// 학번은 HMAC-SHA256(STUDENT_ID_PEPPER, 학번)의 hex로만 저장·비교한다 (PRD-008). 원문은 어디에도 남기지 않는다.
export function hashStudentId(pepper: string, studentId: string): string {
  return createHmac('sha256', pepper).update(studentId.trim()).digest('hex');
}
