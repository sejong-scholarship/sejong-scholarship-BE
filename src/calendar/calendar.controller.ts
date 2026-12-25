import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { StudentVerifiedGuard } from '../auth/student-verified.guard.js';
import { ErrorResponseDto } from '../common/error-response.dto.js';
import { ExportCalendarDto } from './calendar.dto.js';
import { CalendarService } from './calendar.service.js';

@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'UNAUTHORIZED' })
@ApiForbiddenResponse({ type: ErrorResponseDto, description: 'STUDENT_NOT_VERIFIED (재학생 인증 전)' })
@UseGuards(JwtAuthGuard, StudentVerifiedGuard)
@Controller('me')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Post('calendar.ics')
  @HttpCode(200)
  @ApiOperation({
    summary: 'CAL-1 선택한 공고의 마감 일정을 .ics 파일로',
    description:
      '게시된 공고만 넣고 나머지 id 는 조용히 건너뛴다 (건너뛴 수는 `X-Skipped-Count` 헤더). 공고 하나 = 일정 단계(`end` 있는 것)마다 VEVENT 하나, 마감 단계에만 알림 2개(3일 전·당일 09:00 KST). 소득분위·특수자격 판정은 서버가 모르므로 id 목록은 FR 이 최종 판정으로 고른다.',
  })
  @ApiOkResponse({
    description: 'iCalendar 파일 (UTF-8)',
    content: { 'text/calendar': { schema: { type: 'string', format: 'binary' } } },
    headers: {
      'Content-Disposition': { description: 'attachment; filename="sejong-scholarships.ics"', schema: { type: 'string' } },
      'X-Skipped-Count': { description: '게시되지 않았거나 없어서 건너뛴 id 수', schema: { type: 'integer' } },
    },
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_FAILED (uuid 배열 1~200)' })
  @ApiHeader({ name: 'Accept', required: false, description: 'text/calendar' })
  async export(@Body() dto: ExportCalendarDto, @Res({ passthrough: true }) res: Response): Promise<string> {
    const { body, skipped } = await this.calendar.export(dto.scholarshipIds);
    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sejong-scholarships.ics"',
      'X-Skipped-Count': String(skipped),
      'Cache-Control': 'no-store',
    });
    return body;
  }
}
