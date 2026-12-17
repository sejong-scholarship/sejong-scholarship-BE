import { Module } from '@nestjs/common';
import { PORTAL_AUTHENTICATOR } from './portal-authenticator.js';
import { PortalGuard } from './portal-guard.js';
import { ProSejongpeiaAuthenticator } from './pro-sejongpeia.authenticator.js';
import { StudentVerificationController } from './student-verification.controller.js';
import { StudentVerificationService } from './student-verification.service.js';

// 재학생 인증 (PRD-008). 포털 로그인은 PortalAuthenticator 뒤에 있어 테스트는 가짜로 바꾼다.
@Module({
  controllers: [StudentVerificationController],
  providers: [
    StudentVerificationService,
    PortalGuard,
    { provide: PORTAL_AUTHENTICATOR, useClass: ProSejongpeiaAuthenticator },
  ],
})
export class StudentVerificationModule {}
