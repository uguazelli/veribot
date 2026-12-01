import { ForbiddenException } from '@nestjs/common';
import { BotActivityController } from './bot-activity.controller';
import { BotActivityService } from './bot-activity.service';
import { Session } from '../auth/auth';

describe('Bot activity authorization', () => {
  const activity = { list: jest.fn(), detail: jest.fn() };
  const controller = new BotActivityController(activity as unknown as BotActivityService);
  const tenant: Session = { userId: 'tenant-user', tenantId: 'tenant-a', role: 'tenant_admin' };
  const admin: Session = { userId: 'platform-user', tenantId: null, role: 'platform_admin' };

  beforeEach(() => jest.clearAllMocks());

  it('uses the tenant from the session and denies tenant users the platform routes', () => {
    controller.tenantList(tenant, { search: 'conversation' });
    controller.tenantDetail(tenant, 'activity-id');
    expect(activity.list).toHaveBeenCalledWith('tenant-a', { search: 'conversation' });
    expect(activity.detail).toHaveBeenCalledWith('tenant-a', 'activity-id');
    expect(() => controller.adminDetail(tenant, 'tenant-b', 'activity-id')).toThrow(
      ForbiddenException,
    );
  });

  it('requires an explicit tenant for platform admins and supplies the actor for auditing', () => {
    expect(() => controller.tenantList(admin, {})).toThrow(ForbiddenException);
    controller.adminDetail(admin, 'tenant-b', 'activity-id');
    expect(activity.detail).toHaveBeenCalledWith('tenant-b', 'activity-id', 'platform-user');
  });
});
