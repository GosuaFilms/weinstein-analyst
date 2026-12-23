// Thin wrapper around the Telegram Bot API — no external deps.

const TELEGRAM_API = 'https://api.telegram.org';

/** Sends a message and returns Telegram's own error description on failure (never the token). */
export async function trySendTelegram(
  chatId: number | string,
  text: string,
  botToken: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    if (res.ok) return { ok: true };
    const body = await res.json().catch(() => ({})) as { description?: string };
    const error = `${res.status} ${body.description ?? ''}`.trim();
    console.error(`[Telegram] sendMessage failed: ${error}`);
    return { ok: false, error };
  } catch (err) {
    console.error('[Telegram] fetch error:', err);
    return { ok: false, error: (err as Error).message };
  }
}

export async function sendTelegramMessage(
  chatId: number | string,
  text: string,
  botToken: string,
): Promise<boolean> {
  return (await trySendTelegram(chatId, text, botToken)).ok;
}

/** Private warning to the owner when a scheduled job fails. Needs the secret
 *  TELEGRAM_ADMIN_CHAT_ID (the owner's own chat with the bot); it never falls
 *  back to the public channel. Without it the warning only reaches the logs.
 *  Never throws. */
export async function notifyAdmin(text: string): Promise<boolean> {
  console.error(`[admin-alert] ${text.replace(/<[^>]+>/g, '')}`);
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const chat  = Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
  if (!token || !chat) return false;
  return (await trySendTelegram(chat, text.slice(0, 3500), token)).ok;
}
