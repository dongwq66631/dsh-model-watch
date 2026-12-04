import { execFileSync } from 'node:child_process';

/**
 * Notification channels. Both are optional and best-effort: a notification
 * failure must never make a detection run look like a detection failure.
 */

/** Talk to the user through the Lark/Feishu bot CLI (`lark-cli` on PATH). */
export function notifyFeishu({ to, text, as = 'bot', cli = 'lark-cli' }) {
  const quoted = text.replace(/'/g, "''");
  const command = `& ${cli} im +messages-send --as ${as} --user-id ${to} --text '${quoted}'`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    stdio: 'pipe',
    timeout: 60000,
  });
}

/** POST a plain JSON payload to a webhook (Slack/Discord/generic). */
export async function notifyWebhook(url, text) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`webhook ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
