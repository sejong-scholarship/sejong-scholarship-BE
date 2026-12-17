import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, type AuthUser } from '../auth/current-user.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { StudentVerifiedGuard } from '../auth/student-verified.guard.js';
import { clearRefreshCookie, cookieSettings } from '../auth/refresh-cookie.js';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import type { Env } from '../config/env.validation.js';
import { DeleteMeDto, MeDto, ProfileDataDto } from './me.dto.js';
import { MeService } from './me.service.js';

@ApiTags('me')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'UNAUTHORIZED',
})
@UseGuards(JwtAuthGuard)
@Controller('me')
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get()
  @ApiOperation({ summary: 'ME-1 내 계정' })
  @ApiOkResponse({ type: MeDto })
  get(@CurrentUser() user: AuthUser): Promise<MeDto> {
    return this.me.get(user.id);
  }

  @Get('profile')
  @ApiOperation({ summary: 'ME-2 내 프로필 (client_only 제외)' })
  @ApiOkResponse({ type: ProfileDataDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '저장된 프로필 없음',
  })
  getProfile(@CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.me.getProfile(user.id);
  }

  @Put('profile')
  @UseGuards(StudentVerifiedGuard)
  @ApiOperation({ summary: 'ME-3 프로필 저장 (전체 교체)' })
  @ApiBody({ type: ProfileDataDto })
  @ApiOkResponse({ type: ProfileDataDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'STUDENT_NOT_VERIFIED (재학생 인증 전)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED · SENSITIVE_FIELD_REJECTED (client_only 포함)',
  })
  putProfile(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.me.putProfile(user.id, body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'ME-4 탈퇴 (비밀번호 확인, 개인정보 즉시 삭제)' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED (사용자당 10분 10회)',
  })
  async delete(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteMeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.me.delete(user.id, dto.password);
    clearRefreshCookie(res, cookieSettings(this.config));
  }
}
