import { ConfigService } from '@nestjs/config';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import type { Env } from './config/env.validation.js';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ADMIN_SECURITY } from './admin/admin-security.js';
import { ADMIN_TOKEN_HEADER } from './admin/admin-token.guard.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

// main.ts · e2e 테스트 · openapi 내보내기가 같은 설정을 쓰도록 한 곳에 둔다.
export function configureApp(app: INestApplication): void {
  // CORS는 프론트 출처 하나만, 쿠키(refresh) 허용
  const origin = app.get(ConfigService<Env, true>).get('FR_ORIGIN', { infer: true });
  app.enableCors({
    origin: (
      requestOrigin: string | undefined,
      callback: (e: Error | null, ok?: string | false) => void,
    ) => callback(null, requestOrigin === origin ? origin : false),
    credentials: true,
    // 브라우저가 .ics 다운로드 응답에서 읽을 수 있게 (CAL-1)
    exposedHeaders: ['Content-Disposition', 'X-Skipped-Count'],
  });
  // 프록시 뒤에서만 X-Forwarded-For를 믿는다 (IP 기준 요청 제한). 개수로만 지정, true는 쓰지 않는다.
  const hops = app.get(ConfigService<Env, true>).get('TRUST_PROXY_HOPS', { infer: true });
  if (hops > 0) {
    (
      app.getHttpAdapter().getInstance() as {
        set(name: string, value: unknown): void;
      }
    ).set('trust proxy', hops);
  }
  // 목록 판정처럼 큰 JSON 응답을 gzip 으로 줄인다 (1KB 이상, Accept-Encoding 협상)
  app.use(compression());
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // DTO에 없는 필드는 제거
      forbidNonWhitelisted: true, // 그리고 400으로 거부
      transform: true,
    }),
  );
  // 모든 에러를 { statusCode, code, message } 형식으로 (docs tech/api/00-common.md)
  app.useGlobalFilters(new HttpExceptionFilter());
  SwaggerModule.setup('docs', app, () => buildOpenApiDocument(app));
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('세종 장학 매칭 API')
    .setDescription('설계 문서: sejong-scholarship-docs/tech/api')
    .setVersion('0.1.0')
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: ADMIN_TOKEN_HEADER,
        description: '관리자 키 (ADR-007 임시)',
      },
      ADMIN_SECURITY,
    )
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}
