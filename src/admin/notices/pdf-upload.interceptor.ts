import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import { ApiException } from '../../common/api-exception.js';

export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

// multipart 본문을 파싱한다. 파일은 메모리에만 두고(원본 PDF는 저장하지 않음) 개수·크기를 넘으면
// 400 FILE_REJECTED. `files`와 `files[]` 두 이름을 모두 받는다.
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // 한글 파일명
  limits: {
    files: MAX_FILES,
    fileSize: MAX_FILE_BYTES,
    fields: 10,
    fieldSize: 1024 * 1024,
  },
}).fields([
  { name: 'files', maxCount: MAX_FILES },
  { name: 'files[]', maxCount: MAX_FILES },
]);

export type UploadedPdfRequest = Request & {
  uploadedFiles: Express.Multer.File[];
};

@Injectable()
export class PdfUploadInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = context.switchToHttp().getRequest<UploadedPdfRequest>();
    const res = context.switchToHttp().getResponse();
    await new Promise<void>((resolve, reject) => {
      upload(req, res, (err: unknown) => (err ? reject(toApiException(err)) : resolve()));
    });
    const grouped = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    req.uploadedFiles = [...(grouped.files ?? []), ...(grouped['files[]'] ?? [])];
    if (req.uploadedFiles.length > MAX_FILES) {
      throw new ApiException(
        400,
        'FILE_REJECTED',
        `파일은 최대 ${MAX_FILES}개까지 올릴 수 있습니다`,
      );
    }
    return next.handle();
  }
}

function toApiException(err: unknown): unknown {
  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return new ApiException(400, 'FILE_REJECTED', '파일은 각각 20MB 이하여야 합니다');
      case 'LIMIT_FILE_COUNT':
      case 'LIMIT_UNEXPECTED_FILE':
        return new ApiException(
          400,
          'FILE_REJECTED',
          `파일은 files 필드로 최대 ${MAX_FILES}개까지 올릴 수 있습니다`,
        );
      default:
        return new ApiException(400, 'VALIDATION_FAILED', err.message);
    }
  }
  return new ApiException(400, 'VALIDATION_FAILED', '요청 본문을 읽을 수 없습니다');
}
