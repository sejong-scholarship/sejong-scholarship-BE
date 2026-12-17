import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { AdminSessionController } from './admin-session.controller.js';
import { AdminTokenGuard } from './admin-token.guard.js';
import { CollectionRunsController } from './collection-runs/collection-runs.controller.js';
import { CollectionRunsService } from './collection-runs/collection-runs.service.js';
import { CollectionSchedulesController } from './collection-schedules/collection-schedules.controller.js';
import { CollectionSchedulesService } from './collection-schedules/collection-schedules.service.js';

// 관리자 API (/admin/*). 모두 AdminTokenGuard 뒤에 있다 (ADR-007 임시).
@Module({
  controllers: [
    AdminSessionController,
    CollectionRunsController,
    CollectionSchedulesController,
  ],
  providers: [
    AdminTokenGuard,
    CollectionRunsService,
    CollectionSchedulesService,
    { provide: CLOCK, useValue: systemClock },
  ],
})
export class AdminModule {}
