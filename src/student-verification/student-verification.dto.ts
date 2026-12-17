import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Exclude, Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PortalVerifyDto {
  @ApiProperty({
    example: '21000000',
    description: '학번 (숫자 6~12자리). 해시로만 저장',
  })
  @Transform(trimString)
  @IsString()
  @Matches(/^[0-9]{6,12}$/, { message: 'studentId는 숫자 6~12자리여야 합니다' })
  studentId: string;

  @ApiProperty({
    writeOnly: true,
    description:
      '포털 비밀번호. 이 요청 안에서만 쓰고 저장·로그 출력하지 않는다',
  })
  // 응답·로그 직렬화에서 제외 (객체를 JSON·문자열로 만들 때 나오지 않게)
  @Exclude({ toPlainOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password: string;

  // 어디서든 이 객체를 문자열·JSON으로 찍어도 비밀번호가 나오지 않게 한다
  toJSON(): Record<string, unknown> {
    return { studentId: '[redacted]', password: '[redacted]' };
  }

  toString(): string {
    return 'PortalVerifyDto[redacted]';
  }
}

export class PortalPrefillDto {
  @ApiProperty({
    type: [String],
    description: '학과 코드. 포털 학과명을 못 찾으면 빈 배열',
  })
  departments: string[];

  @ApiPropertyOptional({ minimum: 1, maximum: 6 })
  gradeLevel?: number;

  @ApiPropertyOptional({
    enum: ['enrolled', 'on_leave'],
    description: '프로필 enrollment_status',
  })
  enrollmentStatus?: 'enrolled' | 'on_leave';
}

export class PortalVerifiedDto {
  @ApiProperty({ enum: ['portal'] })
  method: 'portal';

  @ApiProperty({ format: 'date-time' })
  verifiedAt: string;

  @ApiProperty({ type: PortalPrefillDto })
  prefill: PortalPrefillDto;
}

export class SjuEmailDto {
  @ApiProperty({
    example: 'student@sju.ac.kr',
    description: '@sju.ac.kr 주소만',
  })
  @Transform(trimString)
  @IsEmail()
  @MaxLength(254)
  sjuEmail: string;
}

export class ConfirmSjuEmailDto {
  @ApiProperty({ description: '인증 링크의 token' })
  @IsString()
  @MaxLength(200)
  token: string;
}
