// GET /functions/v1/backtest?ticker=AAPL
// Takes the completed weekly closes (about 2.5 years, Twelve Data), applies rolling SMA30,
// classifies each week as Stage 2 or not, and returns all Stage 2 periods
// with their entry/exit prices, return % and duration.

import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireUser } from '../_shared/auth.ts';
import { requirePaidPlan } from '../_shared/quota.ts';
import { getWeeklyBars, toTdRef } from '../_shared/marketData.ts';
import { completedCloses, computeStats, findStage2Periods, FIRST_WEEK, type BacktestStats, type Stage2Period } from '../_shared/backtest.ts';

export interface BacktestResult {
  ticker: string;
  currentPrice: number;            // last completed weekly close
  periods: Stage2Period[];
  winRate: number;                 // % of closed periods with a gain
  avgReturn: number;               // mean of the closed periods (0 when there are none)
  activeEntry: Stage2Period | null;
  alreadyInside: boolean;          // in Stage 2 since before the first week: not counted as an entry
  stats: BacktestStats | null;
  metrics: null;                   // retired 2026-12-30; tabs opened before then hide their panel with null
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const authed = await requireUser(req);
  if (authed instanceof Response) return authed;
  const notPaid = await requirePaidPlan(authed.id);
  if (notPaid) return notPaid;

  const ticker = new URL(req.url).searchParams.get('ticker')?.toUpperCase();
  if (!ticker) return jsonResponse({ error: 'ticker required' }, 400);

  try {
    const ref = toTdRef(ticker);
    if (!ref) return jsonResponse({ error: 'ticker no reconocido' }, 400);
    let bars;
    try {
      bars = await getWeeklyBars(ref, 6 * 60);
    } catch {
      return jsonResponse({ error: 'market data unavailable' }, 502);
    }
    const data = completedCloses(bars);
    if (data.length <= FIRST_WEEK + 1) return jsonResponse({ error: 'not enough history' }, 422);

    const { periods, alreadyInside } = findStage2Periods(data);
    const closed = periods.filter(p => !p.active);

    const payload: BacktestResult = {
      ticker,
      currentPrice: data[data.length - 1].close,
      periods,
      winRate: closed.length ? +(closed.filter(p => p.returnPct > 0).length / closed.length * 100).toFixed(1) : 0,
      avgReturn: closed.length ? +(closed.reduce((s, p) => s + p.returnPct, 0) / closed.length).toFixed(2) : 0,
      activeEntry: periods.find(p => p.active) ?? null,
      alreadyInside,
      stats: computeStats(data, periods),
      metrics: null,
    };

    return jsonResponse(payload);
  } catch (err) {
    console.error('[backtest]', err);
    return jsonResponse({ error: 'internal error' }, 500);
  }
});
