import { PoolClient } from 'pg';
import { reserveTokenBudget } from './token-budget';

describe('reserveTokenBudget', () => {
  it('serializes reservations by tenant and denies a concurrent request beyond the monthly limit', async () => {
    let reservedTokens = 0;
    const queries: string[] = [];
    const database = {
      query: jest.fn(async (sql: string, values: unknown[] = []) => {
        queries.push(sql);

        if (sql.includes('SELECT monthly_token_limit, request_token_limit')) {
          return { rows: [{ monthly_token_limit: '1000', request_token_limit: 100 }], rowCount: 1 };
        }
        if (sql.includes('AS used_tokens')) {
          return {
            rows: [{ used_tokens: '900', reserved_tokens: String(reservedTokens) }],
            rowCount: 1,
          };
        }
        if (sql.includes('INSERT INTO token_reservations')) {
          reservedTokens += Number(values[2]);
          return { rows: [], rowCount: 1 };
        }

        return { rows: [], rowCount: 0 };
      }),
    };

    const first = await reserveTokenBudget(
      database as unknown as Pick<PoolClient, 'query'>,
      'a0000000-0000-4000-8000-000000000001',
      100,
    );
    const second = await reserveTokenBudget(
      database as unknown as Pick<PoolClient, 'query'>,
      'a0000000-0000-4000-8000-000000000001',
      100,
    );

    expect(first?.reservedTokens).toBe(100);
    expect(second).toBeNull();
    expect(queries.filter(query => query.includes('FOR UPDATE'))).toHaveLength(2);
    expect(database.query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE tenant_id = $1'),
      ['a0000000-0000-4000-8000-000000000001'],
    );
  });
});
