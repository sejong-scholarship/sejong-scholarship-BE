import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import type { Judgment } from '../matching/index.js';
import { JudgmentDto, JudgmentListDto } from './judgments.dto.js';
import { JudgmentsService } from './judgments.service.js';

@ApiTags('judgments')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'UNAUTHORIZED' })
@UseGuards(JwtAuthGuard)
@Controller('me/judgments')
export class JudgmentsController {
  constructor(private readonly judgments: JudgmentsService) {}

  @Get()
  @ApiOperation({
    summary: 'JDG-1 게시 공고 전체에 대한 내 맞춤 판정 (서버 저장 프로필 기준)',
    description:
      '소득분위·특수자격은 서버가 모르므로 `client_side` 조건으로 남기고 `criteria`(기준값)를 함께 내린다. 중복수혜는 4주차.',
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
