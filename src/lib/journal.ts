// Trade journal maths: result of one closed trade and the summary of many.
// Pure functions, no I/O, so the same numbers can be checked outside the app.

export type TradeSource = 'alpha_stage' | 'dip_peak' | 'faro' | 'own' | 'other';
export type ExitReason = 'stop' | 'target' | 'stage_change' | 'manual' | 'other';

export const SOURCES: TradeSource[] = ['alpha_stage', 'dip_peak', 'faro', 'own', 'other'];
export const SOURCE_LABEL: Record<TradeSource, { es: string; en: string }> = {
  alpha_stage: { es: 'Alpha Stage', en: 'Alpha Stage' },
  dip_peak: { es: 'Dip & Peak', en: 'Dip & Peak' },
  faro: { es: 'FARO 25', en: 'FARO 25' },
  own: { es: 'Idea propia', en: 'Own idea' },
  other: { es: 'Otra', en: 'Other' },
};
export const EXIT_REASONS: ExitReason[] = ['stop', 'target', 'stage_change', 'manual', 'other'];
export const EXIT_LABEL: Record<ExitReason, { es: string; en: string }> = {
  stop: { es: 'Saltó el stop', en: 'Stop hit' },
  target: { es: 'Objetivo alcanzado', en: 'Target reached' },
  stage_change: { es: 'Cambio de etapa', en: 'Stage change' },
  manual: { es: 'Decisión propia', en: 'Own decision' },
  other: { es: 'Otro motivo', en: 'Other' },
};

export interface ClosedTrade {
  entryPrice: number; shares: number; entryDate: string;
  exitPrice: number; exitDate: string;
  stopLoss: number | null; fees: number; currency: string; source: string | null;
}

export interface TradeResult {
  pnl: number;            // money, after fees, in the trade's currency
  pnlPct: number;         // % over the money put in
  r: number | null;       // result in units of the initial risk (entry − stop); null without a valid stop
  days: number;           // calendar days held
}

export function tradeResult(t: ClosedTrade): TradeResult {
  const cost = t.entryPrice * t.shares;
  const pnl = (t.exitPrice - t.entryPrice) * t.shares - (t.fees || 0);
  const riskPerShare = t.stopLoss != null ? t.entryPrice - t.stopLoss : 0;
  const days = Math.max(0, Math.round((Date.parse(t.exitDate) - Date.parse(t.entryDate)) / 86400000));
  return {
    pnl,
    pnlPct: cost > 0 ? (pnl / cost) * 100 : 0,
    r: riskPerShare > 0 ? pnl / (riskPerShare * t.shares) : null,
    days,
  };
}

export interface JournalStats {
  n: number; wins: number; losses: number;
  winRatePct: number | null;
  avgWinPct: number | null; avgLossPct: number | null;
  avgPct: number | null;                 // average result per trade (%), the expectancy
  avgR: number | null;                   // average result in R, over trades with a stop
  avgDays: number | null;
  pnlByCurrency: Record<string, number>; // money is never added across currencies
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function journalStats(trades: ClosedTrade[]): JournalStats {
  const res = trades.map(tradeResult);
  const wins = res.filter((r) => r.pnl > 0);
  const losses = res.filter((r) => r.pnl < 0);
  const pnlByCurrency: Record<string, number> = {};
  trades.forEach((t, i) => { pnlByCurrency[t.currency] = (pnlByCurrency[t.currency] ?? 0) + res[i].pnl; });
  return {
    n: res.length, wins: wins.length, losses: losses.length,
    winRatePct: res.length ? (wins.length / res.length) * 100 : null,
    avgWinPct: mean(wins.map((r) => r.pnlPct)), avgLossPct: mean(losses.map((r) => r.pnlPct)),
    avgPct: mean(res.map((r) => r.pnlPct)),
    avgR: mean(res.map((r) => r.r).filter((r): r is number => r != null)),
    avgDays: mean(res.map((r) => r.days)),
    pnlByCurrency,
  };
}

/** Stats per source, in the fixed order of SOURCES; trades without a source count as 'other'. */
export function statsBySource(trades: ClosedTrade[]): { source: TradeSource; stats: JournalStats }[] {
  return SOURCES
    .map((source) => ({ source, stats: journalStats(trades.filter((t) => ((SOURCES as string[]).includes(t.source ?? '') ? t.source : 'other') === source)) }))
    .filter((x) => x.stats.n > 0);
}

/** Shares to buy so that hitting the stop loses `riskPct` of `capital`. Null when the inputs do not allow it. */
export function positionSize(capital: number, riskPct: number, entry: number, stop: number): { shares: number; riskMoney: number; value: number; pctOfCapital: number } | null {
  const perShare = entry - stop;
  if (!(capital > 0) || !(riskPct > 0) || !(entry > 0) || !(perShare > 0)) return null;
  const riskMoney = capital * riskPct / 100;
  const shares = Math.floor(riskMoney / perShare);
  const value = shares * entry;
  return { shares, riskMoney: shares * perShare, value, pctOfCapital: (value / capital) * 100 };
}
