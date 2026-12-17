import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class MeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'student@sju.ac.kr' })
  email: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;
}

export class DeleteMeDto {
  @ApiProperty({ description: '탈퇴 확인용 현재 비밀번호' })
  @IsString()
  @MaxLength(200)
  password: string;
}

// 프로필 본문: pipeline schema/profile.v1.schema.json 형식에서 client_only를 뺀 것.
export class ProfileDataDto {
  @ApiProperty({
    enum: ['enrolled', 'on_leave', 'graduating', 'exceeded_term'],
  })
  enrollment_status: string;

  @ApiProperty({ minimum: 1, maximum: 6 })
  grade_level: number;

  @ApiProperty({ type: [String] })
  departments: string[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  terms: Record<string, unknown>[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  receipts: Record<string, unknown>[];
}
