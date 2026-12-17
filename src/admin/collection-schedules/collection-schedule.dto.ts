import { ApiProperty } from '@nestjs/swagger';
import { CollectionOptionsDto } from '../collection-options.dto.js';

export class CollectionScheduleDto {
  @ApiProperty({ example: 'sejong_board' })
  source: string;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty({
    type: [String],
    example: ['07:00', '19:00'],
    description: 'HH:MM (Asia/Seoul)',
  })
  times: string[];

  @ApiProperty({ type: CollectionOptionsDto })
  options: CollectionOptionsDto;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: '마지막 자동 요청 슬롯',
  })
  lastEnqueuedAt: Date | null;

  @ApiProperty({ format: 'date-time' })
  updatedAt: Date;
}
