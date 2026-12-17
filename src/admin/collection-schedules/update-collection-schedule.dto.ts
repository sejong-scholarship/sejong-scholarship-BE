import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  Matches,
  ValidateNested,
} from 'class-validator';
import { CollectionOptionsDto } from '../collection-options.dto.js';

// 24시간 HH:MM (Asia/Seoul)
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpdateCollectionScheduleDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({
    type: [String],
    example: ['07:00', '19:00'],
    minItems: 1,
    maxItems: 6,
    uniqueItems: true,
    description: 'HH:MM 24시간 (Asia/Seoul), 1~6개, 중복 불가',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ArrayUnique()
  @Matches(HHMM, { each: true, message: 'times must be HH:MM (00:00~23:59)' })
  times: string[];

  @ApiPropertyOptional({
    type: CollectionOptionsDto,
    description: '생략하면 기존 값 유지',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CollectionOptionsDto)
  options?: CollectionOptionsDto;
}
