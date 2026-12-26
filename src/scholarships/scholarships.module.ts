import { Module } from '@nestjs/common';
import { PublishedModule } from '../published/published.module.js';
import { ScholarshipsController } from './scholarships.controller.js';
import { ScholarshipsService } from './scholarships.service.js';

@Module({
  imports: [PublishedModule],
  controllers: [ScholarshipsController],
  providers: [ScholarshipsService],
})
export class ScholarshipsModule {}
