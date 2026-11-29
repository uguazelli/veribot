import type { PoolClient } from 'pg';

export interface ChatwootConversationScope {
  tenantId: string;
  accountId: string;
  conversationId: string;
  inboxId: string | null;
  messageId: string;
}

interface ChatwootMessage {
  id?: string | number;
  message_type?: string | number;
  private?: boolean | string;
  content?: string;
  sender?: Record<string, unknown>;
  conversation?: {
    id?: string | number;
    account_id?: string | number;
    inbox_id?: string | number;
  };
  [key: string]: unknown;
}

interface ChatwootPayload {
  account?: { id?: string | number; };
  account_id?: string | number;
  conversation?: {
    id?: string | number;
    account_id?: string | number;
    inbox_id?: string | number;
    contact_id?: string | number;
  };
  conversation_id?: string | number;
  inbox?: { id?: string | number; };
  inbox_id?: string | number;
  message?: ChatwootMessage;
  message_type?: string | number;
  private?: boolean | string;
  id?: string | number;
  sender?: Record<string, unknown>;
  meta?: { sender?: Record<string, unknown>; };
  [key: string]: unknown;
}

export interface ConversationHistoryMessage {
  content: string;
  message_type: string;
}

function identifier(values: unknown[]) {
  const ids = values
    .filter((value): value is string | number =>
      typeof value === 'string' || typeof value === 'number'
    )
    .map(value => String(value).trim())
    .filter(Boolean);

  if (ids.length === 0 || new Set(ids).size !== 1) return null;

  return ids[0];
}

export function getChatwootMessage(payload: ChatwootPayload): ChatwootMessage {
  return payload.message || payload;
}

export function getChatwootConversationScope(
  tenantId: string,
  payload: ChatwootPayload,
): ChatwootConversationScope | null {
  if (!payload || typeof payload !== 'object') return null;

  const message = getChatwootMessage(payload);
  const conversation = payload.conversation || {};
  const messageConversation = message.conversation || {};
  const accountId = identifier([
    payload.account?.id,
    payload.account_id,
    conversation.account_id,
    message.account_id,
    messageConversation.account_id,
  ]);
  const conversationId = identifier([
    conversation.id,
    payload.conversation_id,
    message.conversation_id,
    messageConversation.id,
  ]);
  const messageId = identifier([message.id]);
  const inboxId = identifier([
    payload.inbox?.id,
    payload.inbox_id,
    conversation.inbox_id,
    message.inbox_id,
    messageConversation.inbox_id,
  ]);

  if (!tenantId || !accountId || !conversationId || !messageId) return null;

  return { tenantId, accountId, conversationId, inboxId, messageId };
}

export function isPublicIncomingMessage(message: ChatwootMessage) {
  const messageType = String(message.message_type);
  const isIncoming = messageType === '0' || messageType === 'incoming';
  const isPrivate = String(message.private).toLowerCase() === 'true';

  return isIncoming && !isPrivate;
}

export function isAllowedInbox(configuredInboxIds: unknown, inboxId: string | null) {
  const inboxIds = Array.isArray(configuredInboxIds)
    ? configuredInboxIds.map(String).map(value => value.trim()).filter(Boolean)
    : typeof configuredInboxIds === 'string'
    ? configuredInboxIds.split(',').map(value => value.trim()).filter(Boolean)
    : [];

  return inboxIds.length === 0 || Boolean(inboxId && inboxIds.includes(inboxId));
}

export async function loadRecentConversationHistory(
  database: Pick<PoolClient, 'query'>,
  scope: ChatwootConversationScope,
) {
  const result = await database.query<ConversationHistoryMessage>(
    `SELECT
      COALESCE(payload->'message'->>'content', payload->>'content') AS content,
      COALESCE(payload->'message'->>'message_type', payload->>'message_type') AS message_type
    FROM webhook_events
    WHERE tenant_id = $1
      AND COALESCE(
        payload#>>'{account,id}',
        payload->>'account_id',
        payload#>>'{conversation,account_id}',
        payload#>>'{message,account_id}',
        payload#>>'{message,conversation,account_id}'
      ) = $2
      AND COALESCE(
        payload#>>'{conversation,id}',
        payload->>'conversation_id',
        payload#>>'{message,conversation_id}',
        payload#>>'{message,conversation,id}'
      ) = $3
      AND COALESCE(payload->>'event', 'message_created') = 'message_created'
      AND LOWER(COALESCE(payload->'message'->>'private', payload->>'private', 'false')) <> 'true'
      AND COALESCE(payload->'message'->>'content', payload->>'content') IS NOT NULL
    ORDER BY received_at DESC, id DESC
    LIMIT 12`,
    [scope.tenantId, scope.accountId, scope.conversationId],
  );

  return result.rows.reverse();
}
