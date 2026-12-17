import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import {
  ListScholarshipsQueryDto,
  ScholarshipDetailDto,
  ScholarshipListDto,
} from './scholarships.dto.js';
import { ScholarshipsService } from './scholarships.service.js';

@ApiTags('scholarships')
@Controller('scholarships')
export class ScholarshipsController {
  constructor(private readonly scholarships: ScholarshipsService) {}

  @Get()
  @ApiOperation({ summary: 'SCH-1 게시된 장학 공고 목록' })
  @ApiOkResponse({ type: ScholarshipListDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED',
  })
  list(@Query() query: ListScholarshipsQueryDto): Promise<ScholarshipListDto> {
    return this.scholarships.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'SCH-2 공고 상세 (구조화 레코드 포함)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'notices.id' })
  @ApiOkResponse({ type: ScholarshipDetailDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '게시되지 않았거나 없음',
  })
  get(@Param('id') id: string): Promise<ScholarshipDetailDto> {
    return this.scholarships.get(id);
  }
}
