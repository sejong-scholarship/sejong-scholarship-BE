import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // 관리자 로그인 e2e용 (테스트 전용 값: 비밀번호 e2e-admin-password-1234). .env보다 먼저 들어가 ConfigModule이 그대로 쓴다.
    env: {
      ADMIN_USERNAME: 'e2e-admin',
      ADMIN_PASSWORD_HASH:
        '$argon2id$v=19$m=4096,t=2,p=4$PUfzskeJKmZujcbOc9/9dQ$o2AjsJwszGBejSp0JFN+sI4ld9OzSmqLJwowyg2YdGE',
      ADMIN_JWT_SECRET: 'e2e-admin-jwt-secret-e2e-admin-jwt-secret',
      JWT_SECRET: 'e2e-jwt-secret-e2e-jwt-secret-e2e-jwt-secret',
      STUDENT_ID_PEPPER: 'e2e-student-id-pepper-e2e-student-id-pepper',
      FR_ORIGIN: 'http://localhost:5173',
      MAIL_MOCK: 'true',
    },
    // e2e 파일들이 같은 테스트 DB를 쓰므로 순서대로 실행
    fileParallelism: false,
  },
});
