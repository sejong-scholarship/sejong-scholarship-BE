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
  ApiBadRequestResponse,
  ApiBearerAuth,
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
import {
  AdminAuthGuard,
  type AdminPrincipal,
} from '../auth/admin-auth.guard.js';
import { CurrentAdmin } from '../auth/current-admin.js';
import { RunLogsDto, RunLogsQueryDto } from '../run-logs/run-logs.dto.js';
import {
  CreateStructuringRunDto,
  ListStructuringRunsQueryDto,
  StructuringRunActiveErrorDto,
  StructuringRunDto,
  StructuringRunListDto,
  StructuringSummaryDto,
} from './structuring-run.dto.js';
import { StructuringRunsService } from './structuring-runs.service.js';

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
@Controller('admin')
export class StructuringRunsController {
  constructor(private readonly runs: StructuringRunsService) {}

  @Post('structuring-runs')
  @ApiOperation({ summary: 'ADM-S1 구조화 요청 (예상 비용 계산 요청)' })
  @ApiCreatedResponse({ type: StructuringRunDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  @ApiConflictResponse({
    type: StructuringRunActiveErrorDto,
    description: 'STRUCTURING_RUN_ACTIVE — 진행 중인 구조화 실행이 있음',
  })
  create(
    @Body() dto: CreateStructuringRunDto,
    @CurrentAdmin() admin: AdminPrincipal,
  ): Promise<StructuringRunDto> {
    return this.runs.create(dto, admin.username);
  }

  @Get('structuring-runs')
  @ApiOperation({ summary: 'ADM-S2 구조화 실행 목록 (최신순)' })
  @ApiOkResponse({ type: StructuringRunListDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  list(
    @Query() query: ListStructuringRunsQueryDto,
  ): Promise<StructuringRunListDto> {
    return this.runs.list(query);
  }

  @Get('structuring-runs/:id')
  @ApiOperation({ summary: 'ADM-S3 구조화 실행 하나' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: StructuringRunDto })
  get(@Param('id') id: string): Promise<StructuringRunDto> {
    return this.runs.get(id);
  }

  @Post('structuring-runs/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ADM-S4 승인 (awaiting_approval → queued)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: StructuringRunDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'INVALID_STATUS(승인 대기가 아님) · ESTIMATE_NOT_ALLOWED(allowed=false) · ESTIMATE_STALE(예상 후 60분 경과)',
  })
  approve(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminPrincipal,
  ): Promise<StructuringRunDto> {
    return this.runs.approve(id, admin.username);
  }

  @Post('structuring-runs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'ADM-S5 취소 (estimating·awaiting_approval·queued → cancelled, running → cancelRequested)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: StructuringRunDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'INVALID_STATUS — 이미 끝난 실행',
  })
  cancel(@Param('id') id: string): Promise<StructuringRunDto> {
    return this.runs.cancel(id);
  }

  @Get('structuring-runs/:id/logs')
  @ApiOperation({ summary: 'ADM-S6 구조화 실행 로그 (after 이후 줄)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: RunLogsDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  logs(
    @Param('id') id: string,
    @Query() query: RunLogsQueryDto,
  ): Promise<RunLogsDto> {
    return this.runs.readLogs(id, query);
  }

  @Get('structuring-summary')
  @ApiOperation({ summary: 'ADM-S7 공고 상태 요약 + 누적 구조화 비용' })
  @ApiOkResponse({ type: StructuringSummaryDto })
  summary(): Promise<StructuringSummaryDto> {
    return this.runs.summary();
  }
}
