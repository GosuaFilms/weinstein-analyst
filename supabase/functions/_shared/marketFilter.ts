// Market filter of the 2027 plan: buy only while the market's index closes the week
// above a rising 30-week average. One index per region: S&P 500 for the US and STOXX
// Europe 600 for European stocks. Stricter than "not in Stage 4": it also keeps
// signals out while the market is topping or still building a base.

import { computeSMASeries, getWeeklyBars, isWeekInProgress, toTdRef } from './marketData.ts';
import { REGION_BENCHMARK } from './sectors.ts';

export type MarketRegion = 'US' | 'EU';

const RISING_WEEKS = 4;

/** Close above the MM30 and MM30 above its value 4 weeks ago; null = not enough history. */
export function marketAllowsBuying(weeklyCloses: number[]): boolean | null {
  const ma = computeSMASeries(weeklyCloses, 30);
  if (ma.length <= RISING_WEEKS) return null;
  const now = ma[ma.length - 1];
  return weeklyCloses[weeklyCloses.length - 1] > now && now > ma[ma.length - 1 - RISING_WEEKS];
}

/** Region whose index decides for a ticker: European suffix → STOXX 600; anything else quoted in the US → S&P 500. */
export function marketRegionOf(symbol: string): MarketRegion | null {
  const ref = toTdRef(symbol);
  if (!ref) return null;
  if (ref.country === 'United States') return 'US';
  return ref.mic_code && EUROPE.has(ref.mic_code) ? 'EU' : null;
}
const EUROPE = new Set(['XMAD', 'XETR', 'XFRA', 'XPAR', 'XAMS', 'XBRU', 'XLON', 'XMIL', 'XLIS', 'XSWX', 'XHEL', 'XSTO', 'XCSE', 'XOSL', 'XDUB', 'XWBO']);

/** Both regions at the last completed week; null when the data could not be checked. */
export async function loadMarketFilter(now = new Date()): Promise<Record<MarketRegion, boolean | null>> {
  const check = async (region: MarketRegion) => {
    try {
      const bars = await getWeeklyBars(REGION_BENCHMARK[region].ref, 6 * 60);
      const n = bars.closes.length;
      const running = n > 0 && isWeekInProgress(bars.timestamps[n - 1], now);
      return marketAllowsBuying(running ? bars.closes.slice(0, -1) : bars.closes);
    } catch (e) {
      console.warn(`[marketFilter] ${region}: ${(e as Error).message}`);
      return null;
    }
  };
  const [US, EU] = await Promise.all([check('US'), check('EU')]);
  return { US, EU };
}
