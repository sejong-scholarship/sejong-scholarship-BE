import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import { ADMIN_SECURITY } from './admin-security.js';
import { AdminTokenGuard } from './admin-token.guard.js';

@ApiTags('admin')
@ApiSecurity(ADMIN_SECURITY)
@UseGuards(AdminTokenGuard)
@Controller('admin/session')
export class AdminSessionController {
  @Get()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'ADM-1 관리자 키 확인' })
  @ApiNoContentResponse({ description: '키가 맞음' })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '키가 없거나 틀림',
  })
  check(): void {}
}
