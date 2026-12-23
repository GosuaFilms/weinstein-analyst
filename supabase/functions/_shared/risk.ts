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
