import { afterEach, describe, expect, it } from '@jest/globals';
import { getChatwootWebhookUrl, validateChatwootWebhookPublicOrigin } from './chatwoot-webhook-url';

const originalWebhookOrigin = process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN;
const originalWebOrigin = process.env.WEB_ORIGIN;

afterEach(() => {
  if (originalWebhookOrigin === undefined) delete process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN;
  else process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN = originalWebhookOrigin;

  if (originalWebOrigin === undefined) delete process.env.WEB_ORIGIN;
  else process.env.WEB_ORIGIN = originalWebOrigin;
});

describe('Chatwoot webhook URL configuration', () => {
  it('uses the explicit public HTTPS origin', () => {
    process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN = 'https://hooks.example.com/';

    expect(getChatwootWebhookUrl('tenant-1'))
      .toBe('https://hooks.example.com/webhooks/chatwoot/tenant-1');
  });

  it('uses an HTTPS web origin when the public webhook origin is blank', () => {
    delete process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN;
    process.env.WEB_ORIGIN = 'http://localhost:5173,https://portal.example.com';

    expect(getChatwootWebhookUrl('tenant-1'))
      .toBe('https://portal.example.com/webhooks/chatwoot/tenant-1');
  });

  it('returns no callback when the only web origin uses local HTTP', () => {
    delete process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN;
    process.env.WEB_ORIGIN = 'http://localhost:5173';

    expect(getChatwootWebhookUrl('tenant-1')).toBeNull();
  });

  it.each([
    'http://hooks.example.com',
    'https://hooks.example.com/path',
    'https://user:password@hooks.example.com',
  ])('rejects an invalid explicit origin: %s', value => {
    process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN = value;

    expect(validateChatwootWebhookPublicOrigin)
      .toThrow('CHATWOOT_WEBHOOK_PUBLIC_ORIGIN must be an HTTPS origin.');
  });
});
