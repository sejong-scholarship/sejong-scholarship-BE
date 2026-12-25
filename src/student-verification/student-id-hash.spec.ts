import { createHmac } from 'node:crypto';
import { hashStudentId } from './student-id-hash.js';

describe('hashStudentId', () => {
  const pepper = 'p'.repeat(32);

  it('HMAC-SHA256(pepper, 학번)의 hex다', () => {
    const expected = createHmac('sha256', pepper)
      .update('21000000')
      .digest('hex');
    expect(hashStudentId(pepper, '21000000')).toBe(expected);
    expect(hashStudentId(pepper, '21000000')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('같은 입력은 같고, 학번·pepper가 다르면 다르다', () => {
    expect(hashStudentId(pepper, '21000000')).toBe(
      hashStudentId(pepper, '21000000'),
    );
    expect(hashStudentId(pepper, '21000001')).not.toBe(
      hashStudentId(pepper, '21000000'),
    );
    expect(hashStudentId('q'.repeat(32), '21000000')).not.toBe(
      hashStudentId(pepper, '21000000'),
    );
  });

  it('결과에 학번 원문이 들어 있지 않다', () => {
    expect(hashStudentId(pepper, '21000000')).not.toContain('21000000');
  });
});
