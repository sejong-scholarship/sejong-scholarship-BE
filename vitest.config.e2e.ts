import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // 관리자 API e2e용 키 (테스트 전용 값). .env보다 먼저 들어가 ConfigModule이 그대로 쓴다.
    env: { ADMIN_TOKEN: 'e2e-admin-token' },
    // e2e 파일들이 같은 테스트 DB를 쓰므로 순서대로 실행
    fileParallelism: false,
  },
});
