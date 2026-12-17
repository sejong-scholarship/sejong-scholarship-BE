// openapi.json을 코드에서 생성한다. FR은 이 파일에서 타입을 만든다.
// 실행: npm run openapi:export  (DB 연결 없이 동작 — Prisma는 첫 쿼리 때 연결)
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { buildOpenApiDocument } from './setup-app.js';

const app = await NestFactory.create(AppModule, { logger: false });
const doc = buildOpenApiDocument(app);
const out = join(import.meta.dirname, '..', 'openapi.json');
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
await app.close();
console.log(`wrote ${out}`);
