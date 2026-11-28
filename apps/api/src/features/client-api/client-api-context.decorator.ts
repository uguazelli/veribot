import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ClientApiContext } from './client-api.service';

export const CurrentClientApi = createParamDecorator(
  (_data, context: ExecutionContext): ClientApiContext => {
    const request = context.switchToHttp().getRequest<{ clientApi: ClientApiContext; }>();

    return request.clientApi;
  },
);
