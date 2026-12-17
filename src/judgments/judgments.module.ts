import { Module } from '@nestjs/common';
import { JudgmentsController } from './judgments.controller.js';
import { JudgmentsService } from './judgments.service.js';

@Module({ controllers: [JudgmentsController], providers: [JudgmentsService] })
export class JudgmentsModule {}
