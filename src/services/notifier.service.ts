import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Sends an error alert to the configured Discord webhook, if any.
 */
export async function notifyError(message: string): Promise<void> {
  let webhookUrl = '';
  try {
    webhookUrl = getEnv().DISCORD_WEBHOOK_URL;
  } catch {
    return;
  }

  if (!webhookUrl) return;

  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `❌ **[pg-drive-backup]** ${message}` }),
    });
  } catch (err) {
    logger.warn({ err }, 'Falha ao enviar alerta para o webhook');
  }
}
