import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiForbiddenResponse, ApiInternalServerErrorResponse, ApiOkResponse, ApiOperation, ApiSecurity, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { ApiKeyGuard } from '../api-keys/api-key.guard';
import { RequireApiPermission } from '../api-keys/api-key-permission.decorator';
import { CurrentClientApi } from './client-api-context.decorator';
import { ClientApiErrorDto, ClientApiInboxDto, ClientApiUsageDto, DirectAssistantReplyDto, DirectAssistantReplyRequestDto } from './client-api.dto';
import { ClientAssistantService } from './client-assistant.service';
import { ClientApiContext, ClientApiService } from './client-api.service';
import { ClientApiExceptionFilter } from './client-api-exception.filter';

@ApiTags('Client API v1')
@Controller('api/client/v1')
@UseGuards(ApiKeyGuard)
@UseFilters(ClientApiExceptionFilter)
export class ClientApiController {
  constructor(
    private readonly service: ClientApiService,
    private readonly assistant: ClientAssistantService,
  ) {}

  @Get('usage')
  @RequireApiPermission('usage:read')
  @ApiSecurity('ApiKeyAuth')
  @ApiOperation({
    operationId: 'clientApiGetUsage',
    summary: 'Read monthly usage for the authenticated workspace.',
    description: 'Requires the usage:read permission. API key: X-API-Key.',
  })
  @ApiOkResponse({
    type: ClientApiUsageDto,
    example: {
      monthStart: '2026-11-01T00:00:00.000Z',
      monthEnd: '2026-12-01T00:00:00.000Z',
      tokens: '4250',
      audioSeconds: '92',
    },
  })
  @ApiUnauthorizedResponse({
    type: ClientApiErrorDto,
    description: 'The API key is missing, invalid, expired, or revoked.',
    example: {
      code: 'invalid_api_key',
      message: 'API key is missing or invalid.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  @ApiForbiddenResponse({
    type: ClientApiErrorDto,
    description: 'The workspace is paused or the key lacks usage:read.',
    example: {
      code: 'insufficient_permission',
      message: 'This API key does not include the required permission.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  @ApiTooManyRequestsResponse({
    type: ClientApiErrorDto,
    description: 'A request limit was exceeded. Retry after the Retry-After delay.',
    example: {
      code: 'rate_limit_exceeded',
      message: 'Request limit exceeded. Retry after the indicated delay.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
      retryAfter: 5,
    },
  })
  @ApiInternalServerErrorResponse({
    type: ClientApiErrorDto,
    description: 'An unexpected error occurred. The response includes a request ID for support.',
    example: {
      code: 'internal_error',
      message: 'An internal error occurred.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  usage(@CurrentClientApi() context: ClientApiContext) {
    return this.service.usage(context);
  }

  @Get('inboxes')
  @RequireApiPermission('inboxes:read')
  @ApiSecurity('ApiKeyAuth')
  @ApiOperation({
    operationId: 'clientApiListInboxes',
    summary: 'List configured inboxes for the authenticated workspace.',
    description: 'Requires the inboxes:read permission. API key: X-API-Key.',
  })
  @ApiOkResponse({
    type: ClientApiInboxDto,
    isArray: true,
    example: [{
      id: '8fb856a8-434a-4538-b764-bd65e8aad970',
      name: 'WhatsApp Sales',
      channel: 'WhatsApp',
      enabled: true,
    }],
  })
  @ApiUnauthorizedResponse({
    type: ClientApiErrorDto,
    description: 'The API key is missing, invalid, expired, or revoked.',
    example: {
      code: 'invalid_api_key',
      message: 'API key is missing or invalid.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  @ApiForbiddenResponse({
    type: ClientApiErrorDto,
    description: 'The workspace is paused or the key lacks inboxes:read.',
    example: {
      code: 'insufficient_permission',
      message: 'This API key does not include the required permission.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  @ApiTooManyRequestsResponse({
    type: ClientApiErrorDto,
    description: 'A request limit was exceeded. Retry after the Retry-After delay.',
    example: {
      code: 'rate_limit_exceeded',
      message: 'Request limit exceeded. Retry after the indicated delay.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
      retryAfter: 5,
    },
  })
  @ApiInternalServerErrorResponse({
    type: ClientApiErrorDto,
    description: 'An unexpected error occurred. The response includes a request ID for support.',
    example: {
      code: 'internal_error',
      message: 'An internal error occurred.',
      requestId: 'a87c70ad-843d-49a4-9f20-f41b4a0fb818',
    },
  })
  inboxes(@CurrentClientApi() context: ClientApiContext) {
    return this.service.inboxes(context);
  }

  @Post('assistant/replies')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission('assistant:reply')
  @ApiSecurity('ApiKeyAuth')
  @ApiOperation({
    operationId: 'clientApiCreateAssistantReply',
    summary: 'Generate a grounded assistant reply for a conversation.',
    description:
      'Requires assistant:reply. Repeating the same message ID and payload returns the stored result.',
  })
  @ApiOkResponse({
    type: DirectAssistantReplyDto,
    example: {
      conversationId: '3e9f6908-b75d-4d5d-a272-68576f4ad100',
      messageId: '4e9f6908-b75d-4d5d-a272-68576f4ad101',
      status: 'answered',
      reply: 'Our team is available Monday through Friday.',
    },
  })
  @ApiBadRequestResponse({
    type: ClientApiErrorDto,
    description: 'The message IDs or text are invalid.',
  })
  @ApiConflictResponse({
    type: ClientApiErrorDto,
    description: 'The channel is inactive, message ID was reused, or another turn is processing.',
  })
  @ApiForbiddenResponse({
    type: ClientApiErrorDto,
    description: 'Workspace is paused or the API key lacks assistant:reply.',
  })
  @ApiTooManyRequestsResponse({
    type: ClientApiErrorDto,
    description: 'Workspace monthly token limit has been reached.',
  })
  @ApiUnauthorizedResponse({
    type: ClientApiErrorDto,
    description: 'API key is missing, invalid, expired, or revoked.',
  })
  @ApiInternalServerErrorResponse({
    type: ClientApiErrorDto,
    description: 'An unexpected error occurred. The response includes a request ID.',
  })
  assistantReply(
    @CurrentClientApi() context: ClientApiContext,
    @Body() body: DirectAssistantReplyRequestDto,
  ) {
    return this.assistant.reply(context, body);
  }
}
