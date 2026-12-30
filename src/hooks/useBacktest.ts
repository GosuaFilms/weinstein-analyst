import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';

export interface Stage2Period {
  entryDate: string;
  entryPrice: number;
  exitDate: string | null;
  exitPrice: number | null;
  returnPct: number;
  weeksInStage2: number;
  active: boolean;
}

/** The first group includes the trade still open; the second, closed trades only. */
export interface BacktestStats {
  totalReturn: number;
  cagr: number | null;
  maxDrawdown: number;
  exposure: number;
  from: string;
  to: string;
  weeks: number;

  completedTrades: number;
  avgWin: number;
  avgLoss: number;
  bestTrade: number;
  worstTrade: number;
  profitFactor: number;
  avgWeeksPerTrade: number;
}

export interface BacktestResult {
  ticker: string;
  currentPrice: number;
  periods: Stage2Period[];
  winRate: number;
  avgReturn: number;
  activeEntry: Stage2Period | null;
  alreadyInside?: boolean;
  stats?: BacktestStats | null;
}

export function useBacktest(ticker: string | undefined) {
  const [data, setData] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!ticker) { setData(null); return; }
    let cancelled = false;
    setLoading(true);
    setData(null);

    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || cancelled) return;
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/backtest?ticker=${encodeURIComponent(ticker)}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } }
        );
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (!cancelled && !json.error) setData(json as BacktestResult);
      } catch {
        // non-critical — fail silently
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [ticker]);

  return { data, loading };
}
