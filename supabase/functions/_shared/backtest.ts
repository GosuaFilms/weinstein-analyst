// Stage 2 periods of one stock from its weekly closes, as they could have been traded.
// Entry = the first weekly close in Stage 2. Exit = the weekly close that shows the stock
// has LEFT Stage 2: that is the first moment anyone can know it. (Until December 2026 the
// exit was the previous week, the last good one, which nobody could have sold at.)

export interface WeeklyClose { ts: number; close: number }

export interface Stage2Period {
  entryDate: string;       // ISO date string
  entryPrice: number;
  exitDate: string | null; // null = still active
  exitPrice: number | null;
  returnPct: number;       // (exit - entry) / entry * 100, or (now - entry) / entry * 100
  weeksInStage2: number;
  active: boolean;
}

export const SMA_PERIOD = 30;
const SLOPE_LOOKBACK = 4;

export function sma(closes: number[], i: number, period: number): number | null {
  if (i < period - 1) return null;
  const slice = closes.slice(i - period + 1, i + 1);
  return slice.reduce((a, b) => a + b, 0) / period;
}

const isoDate = (ts: number) => new Date(ts * 1000).toISOString().split('T')[0];
const pct = (from: number, to: number) => +((to - from) / from * 100).toFixed(2);

/** All Stage 2 periods, oldest first. `activeIdx` = entry index of the one still open (−1 if none). */
export function findStage2Periods(data: WeeklyClose[]): { periods: Stage2Period[]; activeIdx: number } {
  const closes = data.map((d) => d.close);
  const inStage2 = data.map((_, i) => {
    const s = sma(closes, i, SMA_PERIOD), prev = sma(closes, i - SLOPE_LOOKBACK, SMA_PERIOD);
    return s != null && prev != null && closes[i] > s && s > prev;
  });

  const periods: Stage2Period[] = [];
  let entry = -1;
  for (let i = 0; i < data.length; i++) {
    if (entry === -1 && inStage2[i]) entry = i;
    else if (entry !== -1 && !inStage2[i]) {
      periods.push({
        entryDate: isoDate(data[entry].ts), entryPrice: closes[entry],
        exitDate: isoDate(data[i].ts), exitPrice: closes[i],
        returnPct: pct(closes[entry], closes[i]), weeksInStage2: i - entry, active: false,
      });
      entry = -1;
    }
  }
  if (entry !== -1) {
    periods.push({
      entryDate: isoDate(data[entry].ts), entryPrice: closes[entry], exitDate: null, exitPrice: null,
      returnPct: pct(closes[entry], closes[closes.length - 1]), weeksInStage2: data.length - entry, active: true,
    });
  }
  return { periods, activeIdx: entry };
}
