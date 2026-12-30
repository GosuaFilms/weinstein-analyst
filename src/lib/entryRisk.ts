import { supabase } from './supabase';

// Risk of a trade = distance from where one would BUY to the stop. While a stock is still
// under its resistance the method buys on the breakout (1 % above it), not at today's
// price, so the distance from today's price makes the trade look safer than it is.
// Same rule as the position calculator of the analysis.

export interface EntryRisk { at: 'entry' | 'price'; level: number; pct: number }

export function entryRisk(price: number | null, resistance: number | null | undefined, stop: number | null): EntryRisk | null {
  if (price == null || stop == null || !(price > 0)) return null;
  const waiting = resistance != null && price <= resistance;
  const level = waiting ? resistance * 1.01 : price;
  if (!(stop < level)) return null;
  return { at: waiting ? 'entry' : 'price', level, pct: (1 - stop / level) * 100 };
}

/** Base resistance of every scanned stock (the daily scan writes stock_pages). Empty map on failure. */
export async function loadResistances(): Promise<Map<string, number>> {
  const { data } = await supabase.from('stock_pages').select('symbol, base_resistance').not('base_resistance', 'is', null);
  return new Map(((data ?? []) as { symbol: string; base_resistance: number }[]).map((r) => [r.symbol, r.base_resistance]));
}
