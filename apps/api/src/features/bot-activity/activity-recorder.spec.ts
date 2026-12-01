jest.mock('../../database/pool', () => ({
  createDatabasePool: () => ({
    connect: jest.fn(async () => {
      throw new Error('database offline');
    }),
  }),
}));

import { maskReply, recordActivity, safeIdentifier, startActivity } from './activity-recorder';

describe('Activity recording safety', () => {
  it('does not throw when the activity database is unavailable', async () => {
    await expect(
      startActivity({ tenantId: 'tenant-a', channel: 'direct_api', correlationKey: 'request-1' }),
    ).resolves.toBeNull();
    await expect(
      recordActivity('tenant-a', 'activity-id', {
        key: 'sent',
        stage: 'delivery',
        status: 'returned',
        message: 'Returned by API.',
      }),
    ).resolves.toBeUndefined();
  });

  it('masks recognizable credentials in replies and identifiers', () => {
    const reply = maskReply('Bearer sk-abcdefghijklmnopqrstuv and api_key=private-value');

    expect(reply).not.toContain('abcdefghijklmnopqrstuv');
    expect(reply).not.toContain('private-value');
    expect(safeIdentifier('sk-abcdefghijklmnopqrstuv')).toBeNull();
    expect(safeIdentifier('conversation-12')).toBe('conversation-12');
  });
});
