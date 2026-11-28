import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { DbService } from '../../database/db.service';

@Injectable()
export class ClientApiRateLimitService {
  constructor(private readonly db: DbService) {}

  async assertAllowed(
    dimension: 'ip' | 'key' | 'tenant',
    subject: string,
    limit: number,
    requestId: string,
    response: { setHeader(name: string, value: string): void; },
  ) {
    const pepper = process.env.API_RATE_LIMIT_PEPPER || process.env.JWT_SECRET || '';
    const subjectHash = createHmac('sha256', pepper).update(subject).digest();
    const result = await this.db.pool.query<{ request_count: number; retry_after: number; }>(
      `
      INSERT INTO client_api_rate_limits(bucket_start, dimension, subject_hash, request_count)
      VALUES (date_trunc('minute', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', $1, $2, 1)
      ON CONFLICT (bucket_start, dimension, subject_hash)
      DO UPDATE SET request_count = client_api_rate_limits.request_count + 1
      RETURNING request_count,
        greatest(1, ceil(extract(epoch FROM (date_trunc('minute', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 minute' - now())))::integer) AS retry_after
    `,
      [dimension, subjectHash],
    );
    const { request_count: requestCount, retry_after: retryAfter } = result.rows[0];

    if (requestCount > limit) {
      response.setHeader('Retry-After', String(retryAfter));
      throw new HttpException({
        code: 'rate_limit_exceeded',
        message: 'Request limit exceeded. Retry after the indicated delay.',
        requestId,
        retryAfter,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }

    await this.db.pool.query(`
      DELETE FROM client_api_rate_limits
      WHERE bucket_start < date_trunc('minute', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '2 hours'
    `);

    return requestCount;
  }
}
