import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CollectionOptionsDto } from '../collection-options.dto.js';
import {
  COLLECTION_SOURCES,
  type CollectionSource,
} from '../collection-sources.js';

export class CreateCollectionRunDto {
  @ApiProperty({ enum: COLLECTION_SOURCES, example: 'sejong_board' })
  @IsIn(COLLECTION_SOURCES)
  source: CollectionSource;

  @ApiPropertyOptional({
    maxLength: 30,
    description: '요청한 관리자 이름 (자유 입력)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  requestedBy?: string;

  @ApiPropertyOptional({ type: CollectionOptionsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CollectionOptionsDto)
  options?: CollectionOptionsDto;
}
