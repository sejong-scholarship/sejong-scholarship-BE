import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import type { Env } from '../config/env.validation.js';
import {
  AcceptedDto,
  AccessTokenDto,
  LoginDto,
  ResendVerificationDto,
  SignupDto,
  VerifyEmailDto,
} from './auth.dto.js';
import { AuthService, RefreshRaceLostException } from './auth.service.js';
import {
  clearRefreshCookie,
  type CookieSettings,
  cookieSettings,
  REFRESH_COOKIE,
  setRefreshCookie,
} from './refresh-cookie.js';

// 계정 상태와 무관하게 서버 설정만으로 정해진다 (계정 존재를 드러내지 않음)
function accepted(verificationRequired: boolean): AcceptedDto {
  return {
    message: verificationRequired
      ? '요청을 받았습니다. 메일함을 확인해 주세요'
      : '요청을 처리했습니다',
    verificationRequired,
  };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('signup')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'AUTH-1 가입 (이미 있는 이메일이어도 같은 응답)' })
  @ApiAcceptedResponse({ type: AcceptedDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  async signup(@Body() dto: SignupDto, @Req() req: Request): Promise<AcceptedDto> {
    await this.auth.signup(dto.email, dto.password, clientIp(req));
    return accepted(this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true }));
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'AUTH-2 메일 인증 (링크의 token + 가입 때 정한 비밀번호)',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'VALIDATION_FAILED · TOKEN_INVALID (없음·만료·사용됨 구분 안 함) · PASSWORD_MISMATCH (토큰은 소모하지 않음)',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED (토큰당 10분 10회, IP당 10분 50회)',
  })
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.verifyEmail(dto.token, dto.password, clientIp(req));
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'AUTH-3 인증 메일 재발송 (항상 같은 응답)' })
  @ApiAcceptedResponse({ type: AcceptedDto })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  async resend(@Body() dto: ResendVerificationDto, @Req() req: Request): Promise<AcceptedDto> {
    await this.auth.resendVerification(dto.email, clientIp(req));
    return accepted(this.config.get('EMAIL_VERIFICATION_ENABLED', { infer: true }));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AUTH-4 로그인 (refresh 쿠키 설정)' })
  @ApiOkResponse({ type: AccessTokenDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'INVALID_CREDENTIALS',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'EMAIL_NOT_VERIFIED',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenDto> {
    const tokens = await this.auth.login(dto.email, dto.password, clientIp(req));
    setRefreshCookie(res, tokens.refreshToken, this.cookie());
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AUTH-5 access 재발급 (refresh 쿠키 교체)' })
  @ApiOkResponse({ type: AccessTokenDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'REFRESH_INVALID',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenDto> {
    try {
      const tokens = await this.auth.refresh(refreshTokenOf(req));
      setRefreshCookie(res, tokens.refreshToken, this.cookie());
      return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
    } catch (e) {
      // 동시 요청에서 진 쪽은 쿠키를 지우지 않는다 (승자가 받은 새 쿠키가 브라우저에 있다)
      if (!(e instanceof RefreshRaceLostException)) clearRefreshCookie(res, this.cookie());
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'AUTH-6 로그아웃 (refresh 폐기·쿠키 삭제)' })
  @ApiNoContentResponse()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(refreshTokenOf(req));
    clearRefreshCookie(res, this.cookie());
  }

  private cookie(): CookieSettings {
    return cookieSettings(this.config);
  }
}

function refreshTokenOf(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
