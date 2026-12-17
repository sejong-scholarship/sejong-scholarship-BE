import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthService, type HealthStatus } from './health.service.js';
import { HealthStatusDto } from './health-status.dto.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @ApiOkResponse({ type: HealthStatusDto, description: '서버와 DB 정상' })
  @ApiServiceUnavailableResponse({
    type: HealthStatusDto,
    description: 'DB 연결 실패',
  })
  async get(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    const result = await this.health.check();
    if (result.db === 'down') res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
