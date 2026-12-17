import { ApiProperty } from '@nestjs/swagger';

export class ErrorResponseDto {
  @ApiProperty({ example: 404 })
  statusCode: number;

  @ApiProperty({
    example: 'NOT_FOUND',
    description:
      'VALIDATION_FAILED · NOT_FOUND · RUN_IN_PROGRESS · RUN_FINISHED 등 (docs tech/api/00-common.md)',
  })
  code: string;

  @ApiProperty({ example: 'Cannot GET /admin/session' })
  message: string;
}
