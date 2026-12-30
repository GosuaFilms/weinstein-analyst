// Stage 2 periods of one stock from its weekly closes, as they could have been traded.
// Entry = the first weekly close in Stage 2. Exit = the weekly close that shows the stock
// has LEFT Stage 2: that is the first moment anyone can know it. (Until December 2026 the
// exit was the previous week, the last good one, which nobody could have sold at.)

import { isWeekInProgress, type WeeklyBars } from './marketData.ts';

export interface WeeklyClose { ts: number; close: number }

/** Weekly closes without the running week: its close is provisional, so it neither confirms nor
 *  cancels a signal. Judged when the prices were fetched: a Friday-noon close is not the final one. */
export function completedCloses(bars: Pick<WeeklyBars, 'timestamps' | 'closes' | 'fetchedAt'>): WeeklyClose[] {
  const data = bars.timestamps.map((ts, i) => ({ ts, close: bars.closes[i] }));
  if (data.length && isWeekInProgress(data[data.length - 1].ts, new Date(bars.fetchedAt))) data.pop();
  return data;
}

export interface Stage2Period {
  entryDate: string;       // ISO date string
  entryPrice: number;
  exitDate: string | null; // null = still active
  exitPrice: number | null;
  returnPct: number;       // (exit - entry) / entry * 100, or (now - entry) / entry * 100
  weeksInStage2: number;
  active: boolean;
}

// Same rule as the stage classifier (weinstein.ts): close above a MM30 that has risen more
// than 0.5 % in 5 weeks. It used to accept any rise in 4 weeks, so the page showed two ages.
export const SMA_PERIOD = 30;
const SLOPE_LOOKBACK = 5, SLOPE_PCT = 0.5;

export function sma(closes: number[], i: number, period: number): number | null {
  if (i < period - 1) return null;
  const slice = closes.slice(i - period + 1, i + 1);
  return slice.reduce((a, b) => a + b, 0) / period;
}

const isoDate = (ts: number) => new Date(ts * 1000).toISOString().split('T')[0];
const pct = (from: number, to: number) => +((to - from) / from * 100).toFixed(2);

/** Index of the first week whose stage can be told (the weeks before only feed the average). */
export const FIRST_WEEK = SMA_PERIOD - 1 + SLOPE_LOOKBACK;

/** All Stage 2 periods, oldest first. `activeIdx` = entry index of the one still open (−1 if none).
 *  A stock already in Stage 2 on the first week is not an entry: nobody knows when it began
 *  (`alreadyInside`), so the count starts at its next entry. */
export function findStage2Periods(data: WeeklyClose[]): { periods: Stage2Period[]; activeIdx: number; alreadyInside: boolean } {
  const closes = data.map((d) => d.close);
  const inStage2 = data.map((_, i) => {
    const s = sma(closes, i, SMA_PERIOD), prev = sma(closes, i - SLOPE_LOOKBACK, SMA_PERIOD);
    return s != null && prev != null && closes[i] > s && (s / prev - 1) * 100 > SLOPE_PCT;
  });

  const periods: Stage2Period[] = [];
  const alreadyInside = inStage2[FIRST_WEEK] ?? false;
  let entry = -1, start = 0;
  if (alreadyInside) while (start < data.length && (start < FIRST_WEEK || inStage2[start])) start++;
  for (let i = start; i < data.length; i++) {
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
  return { periods, activeIdx: entry, alreadyInside };
}

export interface BacktestStats {
  // Every figure here includes the trade still open, valued at the last completed week
  totalReturn: number;         // % compounded
  cagr: number | null;         // % a year over the real dates; null with less than a year
  maxDrawdown: number;         // % (negative), measured on every weekly close
  exposure: number;            // % of the weeks holding the stock
  from: string; to: string;    // first and last week evaluated (their Mondays)
  weeks: number;
  // Closed trades only
  completedTrades: number;
  avgWin: number; avgLoss: number;
  bestTrade: number; worstTrade: number;
  profitFactor: number;        // sum(wins) / sum(|losses|); 999 = no losses
  avgWeeksPerTrade: number;
}

/** What the money did week by week: it follows the stock inside each period and is cash outside. */
export function computeStats(data: WeeklyClose[], periods: Stage2Period[]): BacktestStats | null {
  const last = data.length - 1;
  if (last <= FIRST_WEEK || periods.length === 0) return null;
  const at = new Map(data.map((d, i) => [isoDate(d.ts), i]));
  const spans = periods.map((p) => [at.get(p.entryDate)!, p.exitDate ? at.get(p.exitDate)! : last]);

  let equity = 1, peak = 1, maxDD = 0, held = 0;
  for (let i = FIRST_WEEK + 1; i <= last; i++) {
    if (spans.some(([from, to]) => i > from && i <= to)) {
      held++;
      equity *= data[i].close / data[i - 1].close;
    }
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, 1 - equity / peak);
  }

  const years = (data[last].ts - data[FIRST_WEEK].ts) / (365.25 * 86_400);
  const closed = periods.filter((p) => !p.active);
  const returns = closed.map((p) => p.returnPct);
  const wins = returns.filter((r) => r > 0), losses = returns.filter((r) => r <= 0);
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const mean = (v: number[]) => (v.length ? sum(v) / v.length : 0);
  const grossLoss = Math.abs(sum(losses));
  return {
    totalReturn: +((equity - 1) * 100).toFixed(2),
    cagr: years >= 1 ? +((Math.pow(equity, 1 / years) - 1) * 100).toFixed(2) : null,
    maxDrawdown: maxDD > 0 ? -+(maxDD * 100).toFixed(2) : 0,
    exposure: +(held / (last - FIRST_WEEK) * 100).toFixed(1),
    from: isoDate(data[FIRST_WEEK].ts), to: isoDate(data[last].ts), weeks: last - FIRST_WEEK,
    completedTrades: closed.length,
    avgWin: +mean(wins).toFixed(2), avgLoss: +mean(losses).toFixed(2),
    bestTrade: returns.length ? Math.max(...returns) : 0, worstTrade: returns.length ? Math.min(...returns) : 0,
    profitFactor: grossLoss > 0 ? +(sum(wins) / grossLoss).toFixed(2) : wins.length ? 999 : 0,
    avgWeeksPerTrade: +mean(closed.map((p) => p.weeksInStage2)).toFixed(1),
  };
}
