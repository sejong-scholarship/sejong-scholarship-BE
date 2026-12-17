// openapi.json을 코드에서 생성한다. FR은 이 파일에서 타입을 만든다.
// 실행: npm run openapi:export  (DB 연결 없이 동작 — Prisma는 첫 쿼리 때 연결)
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { buildOpenApiDocument } from './setup-app.js';

// 스펙 생성에는 DB·비밀값이 필요 없다. 검증만 통과하도록 자리표시 값을 쓴다 (실제 값이 있으면 그대로).
process.env.JWT_SECRET ??= 'openapi-export-placeholder-secret-0000';
process.env.STUDENT_ID_PEPPER ??= 'openapi-export-placeholder-pepper-0000';

// AppModule을 불러오는 순간 환경변수 검증이 돌므로 위 설정 뒤에 동적으로 가져온다.
const { AppModule } = await import('./app.module.js');
const app = await NestFactory.create(AppModule, { logger: false });
const doc = buildOpenApiDocument(app);
const out = join(import.meta.dirname, '..', 'openapi.json');
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
await app.close();
console.log(`wrote ${out}`);
