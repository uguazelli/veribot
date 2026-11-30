# Telegram webhook missing: messages do not reach the inbox

### Symptoms and likely causes

- A Telegram inbox exists in Chatwoot, but messages do not appear.
- Telegram reports an empty webhook URL or a growing number of pending updates.
- A webhook points to the wrong URL, or Telegram reports a delivery error such as a TLS error, 403, or 404.

An empty URL means Telegram has no webhook registered for that bot. It does not identify why the webhook is missing. Possible causes include a failed registration, a changed Chatwoot address, or another application reconfiguring the same bot. A configured URL with a delivery error is a different case: investigate the public route, certificate, proxy, and error before changing it.

Telegram retains undelivered updates for at most 24 hours. Restoring the webhook can deliver pending messages and trigger any configured automations. See the [Telegram Bot API](https://core.telegram.org/bots/api#getting-updates).

**Keep tokens private.** The Telegram API URL and this version of Chatwoot's webhook URL both contain the bot token. Do not paste the complete `getWebhookInfo` response, webhook URL, or unredacted logs into tickets or chat. The commands below obtain the token inside Chatwoot and do not print it.

### 1. Check the running services and public URL

Run these commands from this directory:

```sh
docker compose ps
docker compose exec -T rails printenv FRONTEND_URL
```

The `rails` and `sidekiq` services should be running. `FRONTEND_URL` should be the public HTTPS address of this Chatwoot installation, without a trailing slash. At the time of the incident below, it was `https://dev-chatwoot.veridatapro.com`. Verify that the public address and its tunnel or reverse proxy are working; a browser loading the dashboard alone does not prove that Telegram can POST to the webhook.

If `.env` was changed, confirm that the running container actually has the new value. A plain `docker compose restart` does not reload changed environment variables. Recreate the affected services when necessary, for example with `docker compose up -d rails sidekiq`, then check the value again. This may briefly interrupt the services.

### 2. Inspect the Telegram webhook safely

Find the inbox ID in **Settings → Inboxes**. Replace `2` below with the affected inbox ID. The command queries Telegram using the token already stored in Chatwoot, but prints only a summary.

```sh
docker compose exec -T -e INBOX_ID=2 rails bundle exec rails runner - <<'RUBY'
begin
  channel = Inbox.find(Integer(ENV.fetch('INBOX_ID'))).channel
  abort 'The selected inbox is not a Telegram channel.' unless channel.is_a?(Channel::Telegram)

  response = HTTParty.get("#{channel.telegram_api_url}/getWebhookInfo", timeout: 15)
  data = response.parsed_response
  abort "Telegram request failed (HTTP #{response.code})." unless response.success? && data.is_a?(Hash) && data['ok']

  info = data.fetch('result')
  frontend = ENV.fetch('FRONTEND_URL').sub(%r{/+\z}, '')
  expected = "#{frontend}/webhooks/telegram/#{channel.bot_token}"
  puts JSON.pretty_generate(
    bot: channel.bot_name,
    webhook_configured: info['url'].present?,
    points_to_this_chatwoot: info['url'] == expected,
    pending_updates: info['pending_update_count'],
    last_error_at: info['last_error_date'] && Time.at(info['last_error_date']).utc.iso8601,
    last_error: info['last_error_message']&.gsub(channel.bot_token, '[REDACTED]')
  )
rescue StandardError => e
  warn "Check failed: #{e.class}. Check connectivity and credentials."
  exit 1
end
RUBY
```

- `webhook_configured: false`: the bot has no registered webhook. Continue to step 3 if Chatwoot is meant to own the bot.
- `points_to_this_chatwoot: false`: the webhook is missing or points elsewhere. Check whether another application intentionally owns this bot before replacing it.
- A configured webhook with a recent `last_error` or growing `pending_updates`: use the error to investigate the HTTPS endpoint, Cloudflare or other proxy, and Chatwoot's `rails` and `sidekiq` logs. A past error may remain visible after delivery recovers.
- No pending updates or delivery errors, but no visible conversations: check the inbox's **All**, **Unassigned**, and conversation status filters; then inspect Chatwoot job logs. Telegram accepting a webhook does not prove that Chatwoot processed every job.

### 3. Register Chatwoot's webhook

Use this only when the bot should deliver to this Chatwoot installation. A Telegram bot has one webhook: `setWebhook` replaces any existing destination. The command does not request that pending updates be discarded.

Replace `2` with the affected inbox ID:

```sh
docker compose exec -T -e INBOX_ID=2 rails bundle exec rails runner - <<'RUBY'
begin
  channel = Inbox.find(Integer(ENV.fetch('INBOX_ID'))).channel
  abort 'The selected inbox is not a Telegram channel.' unless channel.is_a?(Channel::Telegram)

  frontend = ENV.fetch('FRONTEND_URL').sub(%r{/+\z}, '')
  abort 'FRONTEND_URL must be a public HTTPS address.' unless frontend.start_with?('https://')

  webhook = "#{frontend}/webhooks/telegram/#{channel.bot_token}"
  response = HTTParty.post("#{channel.telegram_api_url}/setWebhook", body: { url: webhook }, timeout: 15)
  data = response.parsed_response
  unless response.success? && data.is_a?(Hash) && data['ok']
    description = data.is_a?(Hash) ? data['description'].to_s.gsub(channel.bot_token, '[REDACTED]') : ''
    abort "Webhook registration failed (HTTP #{response.code}): #{description}"
  end
  puts "Webhook registered for @#{channel.bot_name}."
rescue StandardError => e
  warn "Registration failed: #{e.class}. Check connectivity and credentials."
  exit 1
end
RUBY
```

Run the check in step 2 again. Confirm that the webhook points to this Chatwoot, that pending updates are being delivered, and that a new message appears in the correct inbox. If delivery still fails, examine the most recent Telegram error and the local service logs. Redact tokens before sharing any output.

### Incident: 29 November 2026

- **Environment:** Chatwoot v4.20.2, Docker Compose, public address `https://dev-chatwoot.veridatapro.com`; Telegram inbox 2, `@veribot_test1_bot`.
- **Observed:** Chatwoot's running `FRONTEND_URL` was correct, the bot token worked, and Telegram reported no registered webhook. There were eight pending updates when checked.
- **Resolution:** Registered the webhook using the running Chatwoot address and the inbox's stored token. Telegram accepted it, pending updates fell to zero, and Chatwoot showed eight messages in three conversations.
- **Unconfirmed cause:** The inbox had been created before the most recent `.env` modification and container recreation, but the earlier registration logs were unavailable. This timing does not prove that the URL was wrong or explain whether the webhook was removed later.
- **Follow-up:** The token used during this incident was exposed in a support conversation. Rotate it in BotFather, update the credential in Chatwoot, and verify the webhook again. The old token will stop working after rotation.

### Upstream reports and recurrence

- [Chatwoot issue #6936](https://github.com/chatwoot/chatwoot/issues/6936) reports an inbox whose Telegram webhook was not registered. It was closed as not planned with a request for more information; it does not establish the cause of this incident or a confirmed fix for current versions.
- In [issue #7485](https://github.com/chatwoot/chatwoot/issues/7485), a maintainer explains that Chatwoot should register the webhook when the bot token is saved and points to `FRONTEND_URL` when that fails.
- In the [v4.20.2 Telegram channel code](https://github.com/chatwoot/chatwoot/blob/v4.20.2/app/models/channel/telegram.rb), saving a channel first calls `deleteWebhook` and then `setWebhook`. If the first succeeds and registration fails, the old webhook can be left absent. This is a possible failure mechanism, not proof of what happened here.

If the issue recurs, record the time, deployed Chatwoot version, inbox ID, sanitized status from step 2, and any relevant proxy or service errors. Check whether any other service or script uses the same bot token or calls `setWebhook` or `deleteWebhook`. Capture evidence before manually restoring the webhook; do not include the token or full webhook URL.
