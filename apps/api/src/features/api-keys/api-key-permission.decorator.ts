import { SetMetadata } from '@nestjs/common';
import { ApiKeyPermission } from './api-keys.service';

export const API_KEY_PERMISSION = 'api-key-permission';

export const RequireApiPermission = (permission: ApiKeyPermission) =>
  SetMetadata(API_KEY_PERMISSION, permission);
