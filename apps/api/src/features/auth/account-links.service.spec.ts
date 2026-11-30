import { AccountLinksService } from './account-links.service';

describe('AccountLinksService', () => {
  const client = {
    query: jest.fn(),
  };
  const db = {
    pool: { query: jest.fn(), connect: jest.fn() },
    tenant: jest.fn(async (_tenantId: string, work: (c: typeof client) => Promise<unknown>) =>
      work(client)
    ),
  };
  let service: AccountLinksService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PORTAL_PUBLIC_ORIGIN = 'https://portal.example.test';
    client.query.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'user-1', email_verified_at: null, suspended_at: null }],
    });
    db.pool.query.mockResolvedValue({ rows: [{ attempts: 1 }] });
    service = new AccountLinksService(db as any);
  });

  afterAll(() => {
    delete process.env.PORTAL_PUBLIC_ORIGIN;
  });

  it('stores only a digest for a time-limited invitation link', async () => {
    const issued = await service.issue('tenant-1', 'user-1', 'invite', 'admin-1');
    const insert = client.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO password_tokens')
    );

    expect(issued.url).toMatch(
      /^https:\/\/portal\.example\.test\/#\/accept-invite\/[A-Za-z0-9_-]{43}$/,
    );
    expect(issued.expiresInSeconds).toBe(172800);
    expect(insert[1][1]).toHaveLength(64);
    expect(issued.url).not.toContain(insert[1][1]);
  });

  it('rejects malformed tokens before accessing the database', async () => {
    await expect(service.redeem('too-short', 'reset', 'a-valid-password-12')).rejects.toThrow(
      'Link is invalid or expired',
    );
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  it('limits repeated authentication attempts by action and IP', async () => {
    db.pool.query.mockResolvedValue({ rows: [{ attempts: 11 }] });

    await expect(service.limit('192.0.2.1', 'login')).rejects.toThrow('Too many attempts');
    expect(db.pool.query.mock.calls[0][1][0]).not.toContain('192.0.2.1');
  });
});
