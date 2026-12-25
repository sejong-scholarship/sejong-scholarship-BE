import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/error-response.dto.js';
import { ADMIN_SECURITY } from '../admin-security.js';
import { AdminAuthGuard, type AdminPrincipal } from '../auth/admin-auth.guard.js';
import { CurrentAdmin } from '../auth/current-admin.js';
import { RunLogsDto, RunLogsQueryDto } from '../run-logs/run-logs.dto.js';
import { CollectionRunDto, RunInProgressErrorDto } from './collection-run.dto.js';
import { CollectionRunsService } from './collection-runs.service.js';
import { CreateCollectionRunDto } from './create-collection-run.dto.js';
import { ListCollectionRunsQueryDto } from './list-collection-runs.query.js';

@ApiTags('admin')
@ApiBearerAuth(ADMIN_SECURITY)
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'UNAUTHORIZED — 관리자 JWT가 아니거나 만료됨 (학생 토큰 포함)',
})
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description: 'Authorization 헤더 없음 (또는 리소스 없음)',
})
@UseGuards(AdminAuthGuard)
@Controller('admin/collection-runs')
export class CollectionRunsController {
  constructor(private readonly runs: CollectionRunsService) {}

  @Post()
  @ApiOperation({ summary: 'ADM-2 수집 요청 (지금 수집)' })
  @ApiCreatedResponse({ type: CollectionRunDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  @ApiConflictResponse({
    type: RunInProgressErrorDto,
    description: 'RUN_IN_PROGRESS — 같은 출처가 대기·실행 중',
  })
  create(
    @Body() dto: CreateCollectionRunDto,
    @CurrentAdmin() admin: AdminPrincipal,
  ): Promise<CollectionRunDto> {
    return this.runs.create(dto, admin.username);
  }

  @Get()
  @ApiOperation({ summary: 'ADM-3 실행 기록 (최신순)' })
  @ApiOkResponse({ type: CollectionRunDto, isArray: true })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  list(@Query() query: ListCollectionRunsQueryDto): Promise<CollectionRunDto[]> {
    return this.runs.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'ADM-4 실행 하나' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CollectionRunDto })
  get(@Param('id') id: string): Promise<CollectionRunDto> {
    return this.runs.get(id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'ADM-5 취소 (queued → cancelled, running → cancelRequested)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CollectionRunDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'RUN_FINISHED — 이미 끝난 실행',
  })
  cancel(@Param('id') id: string): Promise<CollectionRunDto> {
    return this.runs.cancel(id);
  }

  @Get(':id/logs')
  @ApiOperation({ summary: 'ADM-L1 수집 실행 로그 (after 이후 줄)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: RunLogsDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  logs(@Param('id') id: string, @Query() query: RunLogsQueryDto): Promise<RunLogsDto> {
    return this.runs.readLogs(id, query);
  }
}
