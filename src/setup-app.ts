import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

// main.ts · e2e 테스트 · openapi 내보내기가 같은 설정을 쓰도록 한 곳에 둔다.
export function configureApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // DTO에 없는 필드는 제거
      forbidNonWhitelisted: true, // 그리고 400으로 거부
      transform: true,
    }),
  );
  SwaggerModule.setup('docs', app, () => buildOpenApiDocument(app));
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('세종 장학 매칭 API')
    .setDescription('설계 문서: sejong-scholarship-docs/tech/api')
    .setVersion('0.1.0')
    .build();
  return SwaggerModule.createDocument(app, config);
}
