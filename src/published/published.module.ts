import { Module } from '@nestjs/common';
import { PublishedNoticesCache } from './published-notices.cache.js';

// 학생 목록(공고·판정)과 관리자 API(무효화)가 같은 캐시 하나를 쓴다.
@Module({
  providers: [PublishedNoticesCache],
  exports: [PublishedNoticesCache],
})
export class PublishedModule {}
