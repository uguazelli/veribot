function parseHttpsOrigin(value: string, settingName: string) {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error(`${settingName} must be an HTTPS origin.`);
  }

  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) throw new Error(`${settingName} must be an HTTPS origin.`);

  return url.origin;
}

function configuredWebhookOrigin() {
  const value = process.env.CHATWOOT_WEBHOOK_PUBLIC_ORIGIN?.trim();

  return value ? parseHttpsOrigin(value, 'CHATWOOT_WEBHOOK_PUBLIC_ORIGIN') : null;
}

function httpsWebOrigin() {
  const values = (process.env.WEB_ORIGIN || '').split(',');

  for (const value of values) {
    try {
      const url = new URL(value.trim());

      if (
        url.protocol === 'https:'
        && !url.username
        && !url.password
        && !url.search
        && !url.hash
      ) return url.origin;
    } catch {
      continue;
    }
  }

  return null;
}

export function validateChatwootWebhookPublicOrigin() {
  return configuredWebhookOrigin();
}

export function getChatwootWebhookUrl(tenantId: string) {
  const origin = configuredWebhookOrigin() || httpsWebOrigin();

  return origin ? `${origin}/webhooks/chatwoot/${tenantId}` : null;
}
