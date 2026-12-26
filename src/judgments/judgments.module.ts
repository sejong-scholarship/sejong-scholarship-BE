import { Module } from '@nestjs/common';
import { PublishedModule } from '../published/published.module.js';
import { JudgmentsController } from './judgments.controller.js';
import { JudgmentsService } from './judgments.service.js';

@Module({
  imports: [PublishedModule],
  controllers: [JudgmentsController],
  providers: [JudgmentsService],
})
export class JudgmentsModule {}
