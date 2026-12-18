import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ErrorResponseDto } from '../../common/error-response.dto.js';
import { ADMIN_SECURITY } from '../admin-security.js';
import { AdminAuthGuard, AdminEnabledGuard, type AdminPrincipal } from './admin-auth.guard.js';
import { AdminLoginDto, AdminLoginResponseDto, AdminMeDto } from './admin-auth.dto.js';
import { AdminAuthService } from './admin-auth.service.js';
import { CurrentAdmin } from './current-admin.js';

@ApiTags('admin')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminEnabledGuard)
  @ApiOperation({ summary: 'ADM-0 관리자 로그인 (아이디·비밀번호 → 관리자 JWT)' })
  @ApiOkResponse({ type: AdminLoginResponseDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_FAILED' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'INVALID_CREDENTIALS' })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED — IP당 10분 5회 실패, 전체 10분 50회 실패',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: '관리자 설정(env)이 없음' })
  login(@Body() dto: AdminLoginDto, @Req() req: Request) {
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    return this.auth.login(dto.username, dto.password, ip);
  }

  @Get('me')
  @UseGuards(AdminAuthGuard)
  @ApiBearerAuth(ADMIN_SECURITY)
  @ApiOperation({ summary: 'ADM-0b 로그인한 관리자 확인' })
  @ApiOkResponse({ type: AdminMeDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'UNAUTHORIZED' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Authorization 헤더 없음' })
  me(@CurrentAdmin() admin: AdminPrincipal): AdminMeDto {
    return { username: admin.username };
  }
}
