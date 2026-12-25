import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { CalendarModule } from './calendar/calendar.module.js';
import { JudgmentsModule } from './judgments/judgments.module.js';
import { MeModule } from './me/me.module.js';
import { ScholarshipsModule } from './scholarships/scholarships.module.js';
import { StudentVerificationModule } from './student-verification/student-verification.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    HealthModule,
    AuthModule,
    MeModule,
    StudentVerificationModule,
    ScholarshipsModule,
    JudgmentsModule,
    CalendarModule,
    AdminModule,
  ],
})
export class AppModule {}
