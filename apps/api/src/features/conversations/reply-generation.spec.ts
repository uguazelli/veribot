import { client } from '../../worker/context';
import { generateGroundedReply } from './reply-generation';

const mockEmbeddingsCreate = jest.fn();
const mockResponsesCreate = jest.fn();

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    embeddings: { create: mockEmbeddingsCreate },
    responses: { create: mockResponsesCreate },
  })),
}));
jest.mock('../../worker/context', () => ({ client: jest.fn() }));

describe('grounded reply token budget', () => {
  const database = {
    query: jest.fn(async (sql: string) =>
      sql.includes('FROM knowledge_chunks')
        ? { rows: [{ content: 'Relevant company knowledge. '.repeat(60) }] }
        : { rows: [] }
    ),
    release: jest.fn(),
  };
  const options = {
    tenantId: 'a0000000-0000-4000-8000-000000000001',
    apiKey: 'fake-key',
    query: 'What services are available?',
    history: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (client as jest.Mock).mockResolvedValue(database);
    mockEmbeddingsCreate.mockResolvedValue({
      data: [{ embedding: [0.1, 0.2] }],
      usage: { total_tokens: 20 },
    });
    mockResponsesCreate.mockResolvedValue({
      output_text: JSON.stringify({ status: 'answered', reply: 'Here are our services.' }),
      usage: { total_tokens: 300 },
    });
  });

  it('uses the full reserved request budget while limiting the reply to 700 tokens', async () => {
    const result = await generateGroundedReply({ ...options, maxTotalTokens: 12000 });

    expect(result).toMatchObject({ status: 'answered', tokens: 320 });
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      expect.objectContaining({ max_output_tokens: 700 }),
      expect.any(Object),
    );
  });

  it('reduces the output limit when the reserved budget is mostly used by context', async () => {
    const result = await generateGroundedReply({ ...options, maxTotalTokens: 1200 });
    const request = mockResponsesCreate.mock.calls[0][0];

    expect(result.status).toBe('answered');
    expect(request.max_output_tokens).toBeGreaterThan(0);
    expect(request.max_output_tokens).toBeLessThan(700);
  });

  it('requests human help when the reserved budget cannot fit the prompt', async () => {
    const result = await generateGroundedReply({ ...options, maxTotalTokens: 500 });

    expect(result).toMatchObject({ status: 'needs_human', reason: 'token_limit', tokens: 20 });
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });
});
