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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/error-response.dto.js';
import { ADMIN_SECURITY } from '../admin-security.js';
import { AdminTokenGuard } from '../admin-token.guard.js';
import {
  CollectionRunDto,
  RunInProgressErrorDto,
} from './collection-run.dto.js';
import { CollectionRunsService } from './collection-runs.service.js';
import { CreateCollectionRunDto } from './create-collection-run.dto.js';
import { ListCollectionRunsQueryDto } from './list-collection-runs.query.js';

@ApiTags('admin')
@ApiSecurity(ADMIN_SECURITY)
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description: '관리자 키가 없거나 틀림 (또는 리소스 없음)',
})
@UseGuards(AdminTokenGuard)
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
  create(@Body() dto: CreateCollectionRunDto): Promise<CollectionRunDto> {
    return this.runs.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'ADM-3 실행 기록 (최신순)' })
  @ApiOkResponse({ type: CollectionRunDto, isArray: true })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  list(
    @Query() query: ListCollectionRunsQueryDto,
  ): Promise<CollectionRunDto[]> {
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
}
