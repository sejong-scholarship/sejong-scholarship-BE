import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength } from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SignupDto {
  @ApiProperty({
    example: 'student@example.com',
    description: '아무 메일 (도메인 제한 없음)',
  })
  @Transform(trimString)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({
    minLength: 10,
    description: '10자 이상, 72바이트 이하, 이메일과 달라야 함',
  })
  @IsString()
  @MaxLength(200)
  password: string;
}

export class VerifyEmailDto {
  @ApiProperty({ description: '인증 링크의 token' })
  @IsString()
  @MaxLength(200)
  token: string;

  @ApiProperty({ description: '가입할 때 정한 비밀번호' })
  @IsString()
  @MaxLength(200)
  password: string;
}

export class ResendVerificationDto {
  @ApiProperty({ example: 'student@sju.ac.kr' })
  @Transform(trimString)
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class LoginDto {
  @ApiProperty({ example: 'student@sju.ac.kr' })
  @Transform(trimString)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  password: string;
}

export class AcceptedDto {
  @ApiProperty({ example: '요청을 받았습니다. 메일함을 확인해 주세요' })
  message: string;

  @ApiProperty({
    description:
      '메일 링크 확인이 필요한지. 서버 설정(EMAIL_VERIFICATION_ENABLED) 값이라 계정과 무관하게 같다. false면 바로 처리됨',
  })
  verificationRequired: boolean;
}

export class AccessTokenDto {
  @ApiProperty({ description: 'access JWT (Authorization: Bearer)' })
  accessToken: string;

  @ApiProperty({ example: 900, description: '유효 시간(초)' })
  expiresIn: number;
}
