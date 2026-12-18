import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class AdminLoginDto {
  @ApiProperty({ maxLength: 64 })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  username: string;

  @ApiProperty({ maxLength: 256, format: 'password' })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password: string;
}

export class AdminLoginResponseDto {
  @ApiProperty({ description: '관리자 JWT (HS256, aud=admin, 8시간)' })
  accessToken: string;

  @ApiProperty({ example: 28800, description: '초' })
  expiresIn: number;

  @ApiProperty()
  username: string;
}

export class AdminMeDto {
  @ApiProperty()
  username: string;
}
