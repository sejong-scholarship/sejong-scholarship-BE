import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { StudentVerifiedGuard } from '../auth/student-verified.guard.js';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import type { Judgment } from '../matching/index.js';
import { JudgmentDto, JudgmentListDto } from './judgments.dto.js';
import { JudgmentsService } from './judgments.service.js';

@ApiTags('judgments')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'UNAUTHORIZED',
})
@ApiForbiddenResponse({
  type: ErrorResponseDto,
  description: 'STUDENT_NOT_VERIFIED (재학생 인증 전)',
})
@ApiTooManyRequestsResponse({
  type: ErrorResponseDto,
  description: 'RATE_LIMITED (JDG-1·2 합산 사용자당 1분 60회)',
})
@UseGuards(JwtAuthGuard, StudentVerifiedGuard)
@Controller('me/judgments')
export class JudgmentsController {
  constructor(private readonly judgments: JudgmentsService) {}

  @Get()
  @ApiOperation({
    summary: 'JDG-1 게시 공고 전체에 대한 내 맞춤 판정 (서버 저장 프로필 기준)',
    description:
      '목록은 경량 응답이다: 조건은 path·type·state·criteria 만, selfChecks·unparsed 는 개수만 내리고 근거·사유 문장은 JDG-2 에서만 준다. 소득분위·특수자격은 서버가 모르므로 `client_side` 조건으로 남기고 `criteria`(최종학년·5년제 반영 실효 기준값)를 함께 내린다. any_of 는 묶음 행 뒤에 멤버 행이 이어지며, 프론트는 any_of 를 항상 멤버 행으로 재합성한다. 중복수혜는 4주차 (그 전에는 수혜 내역이 있고 allowed 가 아닌 중복 규칙이 있으면 eligible 을 check_needed 로 낮춘다).',
  })
  @ApiOkResponse({ type: JudgmentListDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'PROFILE_NOT_FOUND' })
  list(@CurrentUser() user: AuthUser): Promise<JudgmentListDto> {
    return this.judgments.list(user.id);
  }

  @Get(':scholarshipId')
  @ApiOperation({ summary: 'JDG-2 공고 하나에 대한 내 맞춤 판정' })
  @ApiParam({ name: 'scholarshipId', format: 'uuid', description: 'notices.id' })
  @ApiOkResponse({ type: JudgmentDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'PROFILE_NOT_FOUND · NOT_FOUND (게시되지 않았거나 없는 공고)',
  })
  get(@CurrentUser() user: AuthUser, @Param('scholarshipId') scholarshipId: string): Promise<Judgment> {
    return this.judgments.get(user.id, scholarshipId);
  }
}
