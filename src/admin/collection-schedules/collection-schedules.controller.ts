import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/error-response.dto.js';
import { ADMIN_SECURITY } from '../admin-security.js';
import { AdminAuthGuard } from '../auth/admin-auth.guard.js';
import { CollectionScheduleDto } from './collection-schedule.dto.js';
import { CollectionSchedulesService } from './collection-schedules.service.js';
import { UpdateCollectionScheduleDto } from './update-collection-schedule.dto.js';

@ApiTags('admin')
@ApiBearerAuth(ADMIN_SECURITY)
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'UNAUTHORIZED — 관리자 JWT가 아니거나 만료됨 (학생 토큰 포함)',
})
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description: 'Authorization 헤더 없음 (또는 없는 source)',
})
@UseGuards(AdminAuthGuard)
@Controller('admin/collection-schedules')
export class CollectionSchedulesController {
  constructor(private readonly schedules: CollectionSchedulesService) {}

  @Get()
  @ApiOperation({ summary: 'ADM-6 자동 실행 설정 목록' })
  @ApiOkResponse({ type: CollectionScheduleDto, isArray: true })
  list(): Promise<CollectionScheduleDto[]> {
    return this.schedules.list();
  }

  @Put(':source')
  @ApiOperation({ summary: 'ADM-7 자동 실행 설정 수정' })
  @ApiParam({ name: 'source', example: 'sejong_board' })
  @ApiOkResponse({ type: CollectionScheduleDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  update(
    @Param('source') source: string,
    @Body() dto: UpdateCollectionScheduleDto,
  ): Promise<CollectionScheduleDto> {
    return this.schedules.update(source, dto);
  }
}
