import { ArrayNotEmpty, IsArray, IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { API_KEY_PERMISSIONS, ApiKeyPermission } from './api-keys.service';

export class CreateApiKeyDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(80)
  name!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(API_KEY_PERMISSIONS, { each: true })
  permissions!: ApiKeyPermission[];
}
