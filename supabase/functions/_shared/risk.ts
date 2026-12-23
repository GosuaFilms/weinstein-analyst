// Risk thermometer (2026-12-23): four assets that show whether money is looking for
// shelter. Each is read with the same weekly rule as the market breadth: in an
// uptrend when it closes above a RISING 30-week MA. The more of them in an
// uptrend, the more defensive the market. Stored daily in risk_gauge by the
// sector-ranking function; shown on /mercado.

export interface RiskAsset { symbol: string; es: string; en: string }

export const RISK_ASSETS: RiskAsset[] = [
  { symbol: 'GLD', es: 'Oro', en: 'Gold' },
  { symbol: 'TLT', es: 'Bonos a largo plazo', en: 'Long-term Treasuries' },
  { symbol: 'UUP', es: 'Dólar', en: 'US dollar' },
  { symbol: 'VXX', es: 'Volatilidad', en: 'Volatility' },
];

/** A shelter asset is "bid" when it closes above a rising 30-week MA. */
export function isRefuge(distPct: number | null, smaTrend: string | null): boolean {
  return distPct != null && distPct > 0 && smaTrend === 'rising';
}

export type RiskRegime = 'RISK_ON' | 'MIXED' | 'RISK_OFF';

/** 0–1 shelter assets in an uptrend → appetite; 2 → mixed; 3–4 → shelter. Null when fewer than 3 were read. */
export function riskRegime(refuges: boolean[]): RiskRegime | null {
  if (refuges.length < 3) return null;
  const n = refuges.filter(Boolean).length;
  return n <= 1 ? 'RISK_ON' : n === 2 ? 'MIXED' : 'RISK_OFF';
}

// ── Early-warning ratios (2026-12-24) ────────────────────────────────────────
// Two ratios that tend to weaken before the index does. They replace the weekly
// "Salud de mercado" report. Each is the weekly close of one ETF divided by
// another, read against the 30-week MA of that ratio. They are context next to
// the four shelter assets and do NOT count towards the regime above.

export interface RiskRatio { symbol: string; num: string; den: string; es: string; en: string }

export const RISK_RATIOS: RiskRatio[] = [
  { symbol: 'HYG/IEF', num: 'HYG', den: 'IEF', es: 'Crédito', en: 'Credit' },
  { symbol: 'XLY/XLP', num: 'XLY', den: 'XLP', es: 'Cíclicos frente a defensivos', en: 'Cyclicals vs defensives' },
];

export type RatioSignal = 'healthy' | 'weak' | 'neutral';
export interface WeeklyCloses { timestamps: number[]; closes: number[] }
export interface RatioReading { ratio: number; distPct: number; smaTrend: 'rising' | 'falling' | 'flat'; signal: RatioSignal }

/** ISO Monday of a unix-seconds timestamp, so weekly candles of two ETFs align. */
function mondayOf(ts: number): string {
  const d = new Date(ts * 1000);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Slopes of a ratio's MA are far smaller than a stock's, hence the narrow flat band. */
export const RATIO_FLAT_BAND_PCT = 0.25;

/**
 * Reads num/den against the 30-week MA of the ratio. Healthy = above a rising MA
 * (money accepts risk); weak = below a falling MA (money leaves risk); else neutral.
 * Null when the two series share fewer than period + 5 weeks.
 */
export function ratioReading(num: WeeklyCloses, den: WeeklyCloses, period = 30, slopeWeeks = 5): RatioReading | null {
  const d = new Map<string, number>();
  den.timestamps.forEach((t, i) => d.set(mondayOf(t), den.closes[i]));
  const r: number[] = [];
  num.timestamps.forEach((t, i) => {
    const b = d.get(mondayOf(t));
    if (b && b > 0 && num.closes[i] > 0) r.push(num.closes[i] / b);
  });
  if (r.length < period + slopeWeeks) return null;
  const sma = (end: number) => r.slice(end - period, end).reduce((a, b) => a + b, 0) / period;
  const now = sma(r.length), before = sma(r.length - slopeWeeks);
  const slopePct = (now / before - 1) * 100;
  const smaTrend = slopePct > RATIO_FLAT_BAND_PCT ? 'rising' : slopePct < -RATIO_FLAT_BAND_PCT ? 'falling' : 'flat';
  const ratio = r[r.length - 1];
  const distPct = (ratio / now - 1) * 100;
  const signal: RatioSignal = distPct > 0 && smaTrend === 'rising' ? 'healthy' : distPct < 0 && smaTrend === 'falling' ? 'weak' : 'neutral';
  return { ratio, distPct, smaTrend, signal };
}
