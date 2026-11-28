import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ClientApiErrorDto {
  @ApiProperty({ example: 'invalid_api_key' })
  code!: string;

  @ApiProperty({ example: 'API key is missing or invalid.' })
  message!: string;

  @ApiProperty({ example: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818', format: 'uuid' })
  requestId!: string;

  @ApiPropertyOptional({
    example: 5,
    description: 'Seconds to wait before retrying a rate limited request.',
  })
  retryAfter?: number;
}

export class ClientApiUsageDto {
  @ApiProperty({
    example: '2026-11-01T00:00:00.000Z',
    description: 'Inclusive start of the current UTC calendar month.',
  })
  monthStart!: string;

  @ApiProperty({
    example: '2026-12-01T00:00:00.000Z',
    description: 'Exclusive end of the current UTC calendar month.',
  })
  monthEnd!: string;

  @ApiProperty({ example: '4250', description: 'Token count represented as a decimal string.' })
  tokens!: string;

  @ApiProperty({ example: '92', description: 'Audio seconds represented as a decimal string.' })
  audioSeconds!: string;
}

export class ClientApiInboxDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'WhatsApp Sales' })
  name!: string;

  @ApiProperty({ example: 'WhatsApp' })
  channel!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;
}
