import { BadRequestException, ConflictException, GatewayTimeoutException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { DbService } from '../../database/db.service';
import { decryptSecret } from '../../database/secret-box';
import { generateGroundedReply } from '../conversations/reply-generation';
import { releaseTokenBudget, reserveTokenBudget, settleTokenBudget } from '../assistant/token-budget';
import { ClientApiContext } from './client-api.service';
import { handoffMessage, newActivityKey, recordActivity, startActivity } from '../bot-activity/activity-recorder';

export interface DirectReplyRequest {
  conversationId: string;
  messageId: string;
  text: string;
}

export interface DirectReplyResult {
  conversationId: string;
  messageId: string;
  status: 'answered' | 'needs_human';
  reply: string | null;
}

interface DirectReplyStart {
  cached?: DirectReplyResult;
  revision: number;
  reservationId: string;
  maxTokens: number;
  apiKey: string;
  history: { content: string; message_type: string; }[];
}

@Injectable()
export class ClientAssistantService {
  constructor(private readonly db: DbService) {}

  async reply(context: ClientApiContext, request: DirectReplyRequest): Promise<DirectReplyResult> {
    const text = request.text.trim();
    const deadline = Date.now() + 30_000;
    const requestId = context.requestId || newActivityKey();
    const activityId = await startActivity({
      tenantId: context.tenantId,
      channel: 'direct_api',
      correlationKey: requestId,
      requestId,
      conversationId: request.conversationId,
      messageId: request.messageId,
    });

    if (!text) {
      await recordActivity(context.tenantId, activityId, {
        key: 'empty',
        stage: 'validation',
        status: 'failed',
        message: 'Message text is required.',
      });
      throw new BadRequestException({
        code: 'empty_message',
        message: 'Message text is required.',
      });
    }

    const requestHash = createHash('sha256')
      .update(`${request.conversationId}\u0000${text}`)
      .digest();
    let start: DirectReplyStart;

    try {
      await recordActivity(context.tenantId, activityId, {
        key: 'processing',
        stage: 'processing',
        status: 'processing',
        message: 'Checking the request and workspace settings.',
      });
      start = await this.begin(context, request, requestHash, text);
    } catch (error) {
      const details = error instanceof HttpException ? error.getResponse() : null;
      const code = typeof details === 'object' && details !== null && 'code' in details
        ? details.code
        : '';
      const message = code === 'monthly_token_limit_reached'
        ? 'The workspace monthly AI token limit was reached.'
        : code === 'workspace_paused' || code === 'assistant_channel_inactive'
        ? 'The workspace or Direct API channel is paused.'
        : code === 'ai_not_configured'
        ? 'Configure an AI provider for this workspace.'
        : 'The request could not be started. Check the request and workspace settings.';

      await recordActivity(context.tenantId, activityId, {
        key: 'start-failed',
        stage: 'validation',
        status: 'failed',
        message,
      });
      if (this.isUniqueConflict(error)) {
        throw new ConflictException({
          code: 'conversation_busy',
          message: 'Another message for this conversation is still being processed.',
        });
      }

      throw error;
    }

    if (start.cached) {
      await recordActivity(context.tenantId, activityId, {
        key: 'cached',
        stage: 'delivery',
        status: start.cached.status === 'needs_human' ? 'needs_human' : 'returned',
        reply: start.cached.reply,
        message: start.cached.status === 'needs_human'
          ? 'Returned by API from the previous result; human follow-up is needed.'
          : 'Returned by API from the previous result; no new AI response was generated.',
      });

      return start.cached;
    }

    const remainingMs = deadline - Date.now();

    if (remainingMs <= 0) {
      await this.fail(context, request, start.reservationId);
      await recordActivity(context.tenantId, activityId, {
        key: 'timeout',
        stage: 'processing',
        status: 'failed',
        message: 'The request timed out before generation started.',
      });
      throw new GatewayTimeoutException({
        code: 'assistant_timeout',
        message: 'The assistant did not finish within 30 seconds. Retry with the same message ID.',
      });
    }

    try {
      const generated = await generateGroundedReply({
        tenantId: context.tenantId,
        apiKey: start.apiKey,
        query: text,
        history: start.history,
        maxTotalTokens: start.maxTokens,
        timeoutMs: Math.min(25_000, remainingMs),
      });

      await recordActivity(context.tenantId, activityId, {
        key: 'generated',
        stage: 'generation',
        status: 'generated',
        reply: generated.reply,
        message: generated.status === 'answered'
          ? 'The AI generated a reply.'
          : handoffMessage(generated.reason),
      });
      const completed = await this.complete(
        context,
        request,
        start,
        generated.status,
        generated.reply,
        generated.tokens,
      );

      if (!completed) {
        await recordActivity(context.tenantId, activityId, {
          key: 'channel-changed',
          stage: 'delivery',
          status: 'skipped',
          message: 'The workspace or assistant channel changed before the reply could be returned.',
        });
        throw new ConflictException({
          code: 'assistant_channel_changed',
          message:
            'The assistant channel changed while the reply was being prepared. Retry the request.',
        });
      }

      await recordActivity(context.tenantId, activityId, {
        key: 'returned',
        stage: 'delivery',
        status: generated.status === 'answered' ? 'returned' : 'needs_human',
        message: generated.status === 'answered'
          ? 'Returned by API.'
          : 'Returned by API with a request for human follow-up.',
      });

      return {
        conversationId: request.conversationId,
        messageId: request.messageId,
        status: generated.status,
        reply: generated.reply,
      };
    } catch (error) {
      await this.fail(context, request, start.reservationId);
      const response = error instanceof HttpException ? error.getResponse() : null;
      const channelChanged = typeof response === 'object' && response !== null
        && 'code' in response && response.code === 'assistant_channel_changed';

      if (!channelChanged) {
        await recordActivity(context.tenantId, activityId, {
          key: 'generation-failed',
          stage: 'processing',
          status: 'failed',
          message:
            'The assistant could not complete this request. Check the AI connection and try again.',
        });
      }

      if (Date.now() >= deadline) {
        throw new GatewayTimeoutException({
          code: 'assistant_timeout',
          message:
            'The assistant did not finish within 30 seconds. Retry with the same message ID.',
        });
      }

      throw error;
    }
  }

  private async begin(
    context: ClientApiContext,
    request: DirectReplyRequest,
    requestHash: Buffer,
    text: string,
  ): Promise<DirectReplyStart> {
    return this.db.tenant(context.tenantId, async database => {
      await database.query(
        'DELETE FROM direct_api_replies WHERE tenant_id=$1 AND expires_at <= now()',
        [context.tenantId],
      );
      const tenant = await database.query<{
        active: boolean;
        active_channel: string | null;
        connection_revision: number;
        request_token_limit: number;
        retention_days: number;
      }>(
        `SELECT active, active_channel, connection_revision, request_token_limit, retention_days
        FROM tenants
        WHERE id = $1
        FOR UPDATE`,
        [context.tenantId],
      );
      const policy = tenant.rows[0];

      if (!policy?.active) {
        throw new ConflictException({
          code: 'workspace_paused',
          message: 'This workspace is paused.',
        });
      }
      if (policy.active_channel !== 'direct_api') {
        throw new ConflictException({
          code: 'assistant_channel_inactive',
          message: 'Direct API is not the active assistant channel for this workspace.',
        });
      }

      const previous = await database.query<{
        request_hash: Buffer;
        status: string;
        reply: string | null;
      }>(
        `SELECT request_hash, status, reply
        FROM direct_api_replies
        WHERE tenant_id = $1 AND message_id = $2
        FOR UPDATE`,
        [context.tenantId, request.messageId],
      );

      if (previous.rowCount) {
        const storedHash = previous.rows[0].request_hash;
        const isSameRequest = storedHash.length === requestHash.length
          && timingSafeEqual(storedHash, requestHash);

        if (!isSameRequest) {
          throw new ConflictException({
            code: 'message_id_reused',
            message: 'This message ID was already used with different content.',
          });
        }

        if (previous.rows[0].status === 'answered' || previous.rows[0].status === 'needs_human') {
          return {
            cached: {
              conversationId: request.conversationId,
              messageId: request.messageId,
              status: previous.rows[0].status,
              reply: previous.rows[0].reply,
            } as DirectReplyResult,
            revision: policy.connection_revision,
            reservationId: '',
            maxTokens: 0,
            apiKey: '',
            history: [],
          };
        }

        if (previous.rows[0].status === 'processing') {
          throw new ConflictException({
            code: 'conversation_busy',
            message: 'This message is already being processed.',
          });
        }

        await database.query(
          `UPDATE direct_api_replies
          SET status = 'processing', reply = NULL, usage_tokens = 0, created_at = now(),
            expires_at = now() + make_interval(days => $3)
          WHERE tenant_id = $1 AND message_id = $2`,
          [context.tenantId, request.messageId, policy.retention_days],
        );
      } else {
        await database.query(
          `INSERT INTO direct_api_replies(
            tenant_id, conversation_id, message_id, request_hash, input_content, expires_at
          ) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
          [
            context.tenantId,
            request.conversationId,
            request.messageId,
            requestHash,
            text,
            policy.retention_days,
          ],
        );
      }

      const history = await database.query<{ content: string; reply: string | null; }>(
        `SELECT input_content AS content, reply
        FROM direct_api_replies
        WHERE tenant_id = $1 AND conversation_id = $2
          AND message_id <> $3 AND status IN ('answered', 'needs_human')
          AND expires_at > now()
        ORDER BY created_at DESC, id DESC
        LIMIT 12`,
        [context.tenantId, request.conversationId, request.messageId],
      );
      const integration = await database.query<{
        encrypted_secret: string | null;
        config: Record<string, unknown>;
      }>(
        `SELECT encrypted_secret, config
        FROM integrations
        WHERE tenant_id = $1 AND provider = 'openai'`,
        [context.tenantId],
      );
      const provider = integration.rows[0];
      const usesPlatformKey = provider?.config?.aiMode === 'platform'
        || (!provider?.encrypted_secret && provider?.config?.aiMode !== 'custom');
      const apiKey = provider?.encrypted_secret && !usesPlatformKey
        ? decryptSecret(provider.encrypted_secret)
        : usesPlatformKey
        ? process.env.PLATFORM_OPENAI_API_KEY || ''
        : '';

      if (!apiKey) {
        throw new ServiceUnavailableException({
          code: 'ai_not_configured',
          message: 'No AI provider is configured for this workspace.',
        });
      }

      const reservation = await reserveTokenBudget(
        database,
        context.tenantId,
        policy.request_token_limit,
      );

      if (!reservation) {
        throw new HttpException({
          code: 'monthly_token_limit_reached',
          message: 'This workspace has reached its monthly AI token limit.',
        }, HttpStatus.TOO_MANY_REQUESTS);
      }

      return {
        revision: policy.connection_revision,
        reservationId: reservation.id,
        maxTokens: reservation.reservedTokens,
        apiKey,
        history: history.rows.reverse().flatMap(message => [
          { content: message.content.slice(-500), message_type: 'incoming' },
          ...(message.reply
            ? [{ content: message.reply.slice(-500), message_type: 'outgoing' }]
            : []),
        ]),
      };
    });
  }

  private async complete(
    context: ClientApiContext,
    request: DirectReplyRequest,
    start: DirectReplyStart,
    status: 'answered' | 'needs_human',
    reply: string | null,
    tokens: number,
  ) {
    return this.db.tenant(context.tenantId, async database => {
      const tenant = await database.query<{
        active: boolean;
        active_channel: string | null;
        connection_revision: number;
      }>(
        `SELECT active, active_channel, connection_revision
        FROM tenants
        WHERE id = $1
        FOR UPDATE`,
        [context.tenantId],
      );
      const current = tenant.rows[0];

      if (
        !current?.active
        || current.active_channel !== 'direct_api'
        || current.connection_revision !== start.revision
      ) {
        await releaseTokenBudget(database, context.tenantId, start.reservationId);
        await database.query(
          `UPDATE direct_api_replies SET status = 'failed'
          WHERE tenant_id = $1 AND message_id = $2 AND status = 'processing'`,
          [context.tenantId, request.messageId],
        );

        return false;
      }

      await settleTokenBudget(database, context.tenantId, start.reservationId, tokens);
      await database.query(
        `UPDATE direct_api_replies
        SET status = $3, reply = $4, usage_tokens = $5
        WHERE tenant_id = $1 AND message_id = $2 AND status = 'processing'`,
        [context.tenantId, request.messageId, status, reply, Math.ceil(tokens)],
      );

      return true;
    });
  }

  private async fail(
    context: ClientApiContext,
    request: DirectReplyRequest,
    reservationId: string,
  ) {
    await this.db.tenant(context.tenantId, async database => {
      await releaseTokenBudget(database, context.tenantId, reservationId);
      await database.query(
        `UPDATE direct_api_replies SET status = 'failed'
        WHERE tenant_id = $1 AND message_id = $2 AND status = 'processing'`,
        [context.tenantId, request.messageId],
      );
    });
  }

  private isUniqueConflict(error: unknown) {
    return typeof error === 'object'
      && error !== null
      && 'code' in error
      && (error as { code?: string; }).code === '23505';
  }
}
