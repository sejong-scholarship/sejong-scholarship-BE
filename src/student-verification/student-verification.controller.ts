import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AcceptedDto } from '../auth/auth.dto.js';
import { CurrentUser, type AuthUser } from '../auth/current-user.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { Env } from '../config/env.validation.js';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import {
  ConfirmSjuEmailDto,
  PortalVerifiedDto,
  PortalVerifyDto,
  SjuEmailDto,
} from './student-verification.dto.js';
import { StudentVerificationService } from './student-verification.service.js';

// 계정 상태와 무관하게 서버 설정만으로 정해진다 (계정 존재를 드러내지 않음)
function accepted(verificationRequired: boolean): AcceptedDto {
  return {
    message: verificationRequired
      ? '요청을 받았습니다. 학교 메일함을 확인해 주세요'
      : '요청을 처리했습니다',
    verificationRequired,
  };
}

@ApiTags('student-verification')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'UNAUTHORIZED',
})
@UseGuards(JwtAuthGuard)
@Controller('me/student-verification')
export class StudentVerificationController {
  constructor(
    private readonly verification: StudentVerificationService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('portal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'STU-1 포털 인증 (학번 + 포털 비밀번호)',
    description:
      '포털 비밀번호는 이 요청 안에서만 쓰고 저장·로그 출력하지 않는다. 학번은 HMAC-SHA256 해시로만 저장. 응답의 prefill로 프로필 폼을 미리 채운다. 요청 제한: 사용자 10분 5회 · 학번 10분 3회 · IP 10분 20회 (실패도 차감).',
  })
  @ApiOkResponse({ type: PortalVerifiedDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED · PORTAL_AUTH_FAILED (포털 로그인 실패)',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description:
      'NOT_ENROLLED (재학·휴학 아님) · PORTAL_ACCOUNT_LOCKED (포털 계정 잠김, 해당 학번 24시간 차단)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'STUDENT_ID_IN_USE',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description:
      'PORTAL_UNAVAILABLE (포털 장애·응답 이상·PORTAL_AUTH_ENABLED=false)',
  })
  verifyByPortal(
    @CurrentUser() user: AuthUser,
    @Body() dto: PortalVerifyDto,
    @Req() req: Request,
  ): Promise<PortalVerifiedDto> {
    return this.verification.verifyByPortal(
      user.id,
      dto.studentId,
      dto.password,
      clientIp(req),
    );
  }

  @Post('email')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'STU-2 학교 메일(@sju.ac.kr) 인증 링크 요청 (항상 같은 응답)',
  })
  @ApiAcceptedResponse({ type: AcceptedDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED (@sju.ac.kr 주소가 아님)',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  async requestEmail(
    @CurrentUser() user: AuthUser,
    @Body() dto: SjuEmailDto,
    @Req() req: Request,
  ): Promise<AcceptedDto> {
    await this.verification.requestEmail(user.id, dto.sjuEmail, clientIp(req));
    return accepted(this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true }));
  }

  @Post('email/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'STU-3 학교 메일 인증 확인' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'VALIDATION_FAILED · TOKEN_INVALID (없음·만료·사용됨·남의 토큰 구분 안 함)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'SJU_EMAIL_IN_USE',
  })
  async confirmEmail(
    @CurrentUser() user: AuthUser,
    @Body() dto: ConfirmSjuEmailDto,
  ): Promise<void> {
    await this.verification.confirmEmail(user.id, dto.token);
  }
}

function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
