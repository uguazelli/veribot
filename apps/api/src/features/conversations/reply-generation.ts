import OpenAI from 'openai';
import { client } from '../../worker/context';
import { ConversationHistoryMessage } from './conversation-context';

export interface GroundedReply {
  status: 'answered' | 'needs_human';
  reply: string | null;
  tokens: number;
  reason?: 'knowledge_missing' | 'token_limit' | 'model_handoff' | 'invalid_model_response';
}

export async function generateGroundedReply(options: {
  tenantId: string;
  apiKey: string;
  query: string;
  history: ConversationHistoryMessage[];
  maxTotalTokens: number;
  timeoutMs?: number;
}): Promise<GroundedReply> {
  const deadline = Date.now() + (options.timeoutMs || 25_000);
  const remainingMs = () => Math.max(1, deadline - Date.now());
  const ai = new OpenAI({
    apiKey: options.apiKey,
    maxRetries: 0,
    timeout: options.timeoutMs || 25_000,
  });
  const embed = await ai.embeddings.create({
    model: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
    input: options.query,
  }, { timeout: remainingMs() });
  const database = await client(options.tenantId);
  let documents: { content: string; }[];

  try {
    documents = (await database.query(
      `SELECT left(content, 2000) AS content
      FROM knowledge_chunks
      WHERE tenant_id = $1
      ORDER BY embedding <=> $2::vector
      LIMIT 5`,
      [options.tenantId, `[${embed.data[0].embedding.join(',')}]`],
    )).rows;
  } finally {
    await database.query('ROLLBACK');
    database.release();
  }

  if (documents.length === 0) {
    return {
      status: 'needs_human',
      reply: null,
      tokens: Number(embed.usage?.total_tokens || 0),
      reason: 'knowledge_missing',
    };
  }

  const context = options.history.map(message => {
    const speaker = message.message_type === '0' || message.message_type === 'incoming'
      ? 'Customer'
      : 'Team';

    return `${speaker}: ${message.content.slice(-1200)}`;
  }).join('\n');
  const input = [
    {
      role: 'system' as const,
      content:
        `You are the company's customer assistant. Use only the supplied company knowledge and conversation context. If the knowledge does not directly support an answer, return needs_human. Never guess, invent business facts, or perform actions.\n\nCompany knowledge:\n${
          documents.map(document => document.content).join('\n---\n')
        }`,
    },
    {
      role: 'user' as const,
      content: `Conversation context:\n${context}\nCustomer: ${options.query}`,
    },
  ];
  const inputTokenEstimate = Math.ceil(Buffer.byteLength(JSON.stringify(input), 'utf8') / 3) + 150;
  const inputTokens = inputTokenEstimate + Number(embed.usage?.total_tokens || 0);
  const maxOutputTokens = Math.min(700, options.maxTotalTokens - inputTokens);

  if (maxOutputTokens <= 0) {
    return {
      status: 'needs_human',
      reply: null,
      tokens: Number(embed.usage?.total_tokens || 0),
      reason: 'token_limit',
    };
  }

  const result = await ai.responses.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-5.4-mini',
    input,
    max_output_tokens: maxOutputTokens,
    text: {
      format: {
        type: 'json_schema',
        name: 'grounded_reply',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['answered', 'needs_human'] },
            reply: { type: ['string', 'null'] },
          },
          required: ['status', 'reply'],
          additionalProperties: false,
        },
      },
    },
  }, { timeout: remainingMs() });
  const tokens = Number(embed.usage?.total_tokens || 0)
    + Number(result.usage?.total_tokens || 0);

  try {
    const decision = JSON.parse(result.output_text || '') as GroundedReply;

    if (decision.status !== 'answered' || !decision.reply?.trim()) {
      return { status: 'needs_human', reply: null, tokens, reason: 'model_handoff' };
    }

    return { status: 'answered', reply: decision.reply.trim(), tokens };
  } catch {
    return { status: 'needs_human', reply: null, tokens, reason: 'invalid_model_response' };
  }
}
