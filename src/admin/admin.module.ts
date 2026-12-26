import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { PublishedModule } from '../published/published.module.js';
import { AdminAuthController } from './auth/admin-auth.controller.js';
import { AdminAuthGuard, AdminEnabledGuard } from './auth/admin-auth.guard.js';
import { AdminAuthService } from './auth/admin-auth.service.js';
import { NoticesController } from './notices/notices.controller.js';
import { NoticesService } from './notices/notices.service.js';
import { CollectionRunsController } from './collection-runs/collection-runs.controller.js';
import { CollectionRunsService } from './collection-runs/collection-runs.service.js';
import { RunLogsService } from './run-logs/run-logs.service.js';
import { StructuringRunsController } from './structuring-runs/structuring-runs.controller.js';
import { StructuringRunsService } from './structuring-runs/structuring-runs.service.js';
import { CollectionSchedulesController } from './collection-schedules/collection-schedules.controller.js';
import { CollectionSchedulesService } from './collection-schedules/collection-schedules.service.js';

// 관리자 API (/admin/*). 로그인(/admin/auth/login)을 뺀 모두 AdminAuthGuard(관리자 JWT) 뒤에 있다 (ADR-007).
@Module({
  imports: [PublishedModule],
  controllers: [
    AdminAuthController,
    CollectionRunsController,
    CollectionSchedulesController,
    StructuringRunsController,
    NoticesController,
  ],
  providers: [
    AdminAuthService,
    AdminAuthGuard,
    AdminEnabledGuard,
    CollectionRunsService,
    CollectionSchedulesService,
    RunLogsService,
    StructuringRunsService,
    NoticesService,
    { provide: CLOCK, useValue: systemClock },
  ],
})
export class AdminModule {}
