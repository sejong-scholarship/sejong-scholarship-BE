import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  COLLECTION_SOURCES,
  type CollectionSource,
} from '../collection-sources.js';

export class ListCollectionRunsQueryDto {
  @ApiPropertyOptional({ enum: COLLECTION_SOURCES })
  @IsOptional()
  @IsIn(COLLECTION_SOURCES)
  source?: CollectionSource;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
