// Regular trading hours by market, to decide when an alert on a ticker is worth
// evaluating. The market comes from the ticker's suffix (SAN.MC → Madrid); no
// suffix means the US. Public holidays are not modelled: on a holiday the price
// simply doesn't move, so nothing fires.

interface Session { tz: string; open: number; close: number }  // minutes from local midnight

const US: Session     = { tz: 'America/New_York', open: 9 * 60 + 30, close: 16 * 60 };
// Continental Europe trades 09:00–17:35 CET; London's 08:00–16:30 is the same window in CET
const EUROPE: Session = { tz: 'Europe/Madrid', open: 9 * 60, close: 17 * 60 + 35 };

const SESSIONS: Record<string, Session> = {
  MC: EUROPE, DE: EUROPE, F: EUROPE, PA: EUROPE, AS: EUROPE, BR: EUROPE, L: EUROPE, MI: EUROPE,
  LS: EUROPE, SW: EUROPE, HE: EUROPE, ST: EUROPE, CO: EUROPE, OL: EUROPE, IR: EUROPE, VI: EUROPE,
  T:  { tz: 'Asia/Tokyo',       open: 9 * 60,       close: 15 * 60 + 30 },
  HK: { tz: 'Asia/Hong_Kong',   open: 9 * 60 + 30,  close: 16 * 60 },
  AX: { tz: 'Australia/Sydney', open: 10 * 60,      close: 16 * 60 },
  TO: US, V: US,   // Toronto keeps New York hours
};

// Evaluate for a while after the bell, so the closing price is checked too
const GRACE_AFTER_CLOSE_MIN = 20;

const CRYPTO = /^(BTC|ETH|SOL|XRP|ADA|DOGE|BNB|LTC|AVAX|DOT|MATIC|LINK|ATOM|TRX|UNI|SHIB)[/-]/;

export function sessionOf(ticker: string): Session | 'always' {
  const t = ticker.trim().toUpperCase();
  if (t.includes('/') || CRYPTO.test(t)) return 'always';
  const dot = t.lastIndexOf('.');
  return (dot > 0 && SESSIONS[t.slice(dot + 1)]) || US;
}

/** True while the ticker's market is in its regular session (plus a short grace after the close). */
export function isSessionOpen(ticker: string, now: Date = new Date()): boolean {
  const s = sessionOf(ticker);
  if (s === 'always') return true;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: s.tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  if (get('weekday') === 'Sat' || get('weekday') === 'Sun') return false;
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return minutes >= s.open && minutes <= s.close + GRACE_AFTER_CLOSE_MIN;
}
