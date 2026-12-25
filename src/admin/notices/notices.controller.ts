import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiBody,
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
import {
  CreateNoticeDto,
  CreateNoticeFormDto,
  ListNoticesQueryDto,
  NoticeDetailDto,
  NoticeDto,
  NoticeListDto,
  UpdateNoticeStatusDto,
} from './notices.dto.js';
import { NoticesService } from './notices.service.js';
import { PdfUploadInterceptor, type UploadedPdfRequest } from './pdf-upload.interceptor.js';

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
@Controller('admin/notices')
export class NoticesController {
  constructor(private readonly notices: NoticesService) {}

  @Post()
  @UseInterceptors(PdfUploadInterceptor)
  @ApiOperation({ summary: 'ADN-1 공고 수동 등록 (본문 + PDF 최대 3개)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateNoticeFormDto })
  @ApiCreatedResponse({ type: NoticeDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED · FILE_REJECTED (PDF가 아님·크기·개수 초과)',
  })
  create(@Body() dto: CreateNoticeDto, @Req() req: UploadedPdfRequest): Promise<NoticeDto> {
    return this.notices.create(dto, req.uploadedFiles);
  }

  @Get()
  @ApiOperation({ summary: 'ADN-2 공고 목록 (최근 게시일순)' })
  @ApiOkResponse({ type: NoticeListDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  list(@Query() query: ListNoticesQueryDto): Promise<NoticeListDto> {
    return this.notices.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'ADN-3 공고 상세 + 구조화 버전 목록' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: NoticeDetailDto })
  get(@Param('id') id: string): Promise<NoticeDetailDto> {
    return this.notices.get(id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'ADN-4 게시·숨김 상태 변경' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: NoticeDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'NO_RECORD — published인데 구조화 결과가 없음',
  })
  updateStatus(@Param('id') id: string, @Body() dto: UpdateNoticeStatusDto): Promise<NoticeDto> {
    return this.notices.updateStatus(id, dto);
  }
}
