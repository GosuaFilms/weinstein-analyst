import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { ma10Warning, weekOpenOn, type Ma10Warning, type WeeklyLine } from '../../supabase/functions/_shared/stageTiming';

export interface PortfolioPosition {
  id: string;
  symbol: string;
  name: string;
  currency: string;
  entryPrice: number;
  shares: number;
  entryDate: string;
  stopLoss: number | null;
  notes: string;
  createdAt: string;
  // Trade journal: where the idea came from and, once sold, how it ended. exitDate null = still open.
  source: string | null;
  exitPrice: number | null;
  exitDate: string | null;
  exitReason: string | null;
  fees: number;            // total commissions so far (buy, plus sell once closed)
  broker: string | null;
}

// From the public stock page of the latest daily scan (index constituents only)
export interface TrendWarning { warning: Ma10Warning; stage: string }

export interface CloseData { exitPrice: number; exitDate: string; exitReason: string; fees: number }

export interface PriceData {
  price: number | null;
  name: string;
  currency: string;
  error?: string;
}

type NewPosition = Omit<PortfolioPosition, 'id' | 'createdAt' | 'exitPrice' | 'exitDate' | 'exitReason'>;

function toPosition(row: Record<string, unknown>): PortfolioPosition {
  return {
    id: row.id as string,
    symbol: (row.symbol as string).toUpperCase(),
    name: (row.name as string) || '',
    currency: (row.currency as string) || 'USD',
    entryPrice: Number(row.entry_price),
    shares: Number(row.shares),
    entryDate: row.entry_date as string,
    stopLoss: row.stop_loss != null ? Number(row.stop_loss) : null,
    notes: (row.notes as string) || '',
    createdAt: row.created_at as string,
    source: (row.source as string) ?? null,
    exitPrice: row.exit_price != null ? Number(row.exit_price) : null,
    exitDate: (row.exit_date as string) ?? null,
    exitReason: (row.exit_reason as string) ?? null,
    fees: Number(row.fees ?? 0),
    broker: (row.broker as string) ?? null,
  };
}

export function usePortfolio() {
  const { user } = useAuth();
  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [prices, setPrices] = useState<Record<string, PriceData>>({});
  const [warnings, setWarnings] = useState<Record<string, TrendWarning>>({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!user) { setPositions([]); return; }
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('portfolio_positions')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data) setPositions(data.map(toPosition));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  // 50-day average warning of the open positions: no price credits, it reads the scan
  const openSymbols = [...new Set(positions.filter(p => !p.exitDate).map(p => p.symbol))].sort().join(',');
  useEffect(() => {
    if (!openSymbols) { setWarnings({}); return; }
    let alive = true;
    supabase.from('stock_pages').select('symbol, stage, scan_date, chart').in('symbol', openSymbols.split(',')).then(({ data }) => {
      if (!alive || !data) return;
      const out: Record<string, TrendWarning> = {};
      for (const r of data as { symbol: string; stage: string; scan_date: string; chart: WeeklyLine | null }[]) {
        if (!r.chart?.t.length) continue;
        const w = ma10Warning(r.chart, weekOpenOn(r.scan_date, r.chart.t[r.chart.t.length - 1]));
        if (w) out[r.symbol] = { warning: w, stage: r.stage };
      }
      setWarnings(out);
    });
    return () => { alive = false; };
  }, [openSymbols]);

  const refreshPrices = useCallback(async (pos?: PortfolioPosition[]) => {
    const list = pos ?? positions;
    if (list.length === 0) return;
    setRefreshing(true);
    try {
      const tickers = [...new Set(list.map(p => p.symbol))];
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) supabase.functions.setAuth(session.access_token);
      const { data, error } = await supabase.functions.invoke('portfolio-prices', {
        body: { tickers },
      });
      if (!error && data) setPrices(prev => ({ ...prev, ...data }));
    } finally {
      setRefreshing(false);
    }
  }, [positions]);

  const add = useCallback(async (pos: NewPosition): Promise<PortfolioPosition> => {
    if (!user) throw new Error('Not authenticated');
    const { data, error } = await supabase
      .from('portfolio_positions')
      .insert({
        user_id: user.id,
        symbol: pos.symbol.toUpperCase(),
        name: pos.name,
        currency: pos.currency,
        entry_price: pos.entryPrice,
        shares: pos.shares,
        entry_date: pos.entryDate,
        stop_loss: pos.stopLoss ?? null,
        notes: pos.notes,
        source: pos.source ?? null,
        fees: pos.fees || 0,
        broker: pos.broker || null,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    const newPos = toPosition(data as Record<string, unknown>);
    setPositions(prev => [newPos, ...prev]);
    return newPos;
  }, [user]);

  const update = useCallback(async (id: string, patch: Partial<NewPosition>) => {
    const dbPatch: Record<string, unknown> = {};
    if (patch.stopLoss !== undefined) dbPatch.stop_loss = patch.stopLoss;
    if (patch.shares !== undefined) dbPatch.shares = patch.shares;
    if (patch.entryPrice !== undefined) dbPatch.entry_price = patch.entryPrice;
    if (patch.notes !== undefined) dbPatch.notes = patch.notes;
    if (patch.name !== undefined) dbPatch.name = patch.name;

    const { error } = await supabase
      .from('portfolio_positions')
      .update(dbPatch)
      .eq('id', id);
    if (error) throw new Error(error.message);
    setPositions(prev =>
      prev.map(p => p.id === id ? { ...p, ...patch } : p)
    );
  }, []);

  const close = useCallback(async (id: string, c: CloseData) => {
    const { error } = await supabase
      .from('portfolio_positions')
      .update({ exit_price: c.exitPrice, exit_date: c.exitDate, exit_reason: c.exitReason, fees: c.fees })
      .eq('id', id);
    if (error) throw new Error(error.message);
    setPositions(prev => prev.map(p => p.id === id ? { ...p, ...c } : p));
  }, []);

  /** Undo a close made by mistake: the trade goes back to the open positions. */
  const reopen = useCallback(async (id: string) => {
    const { error } = await supabase
      .from('portfolio_positions')
      .update({ exit_price: null, exit_date: null, exit_reason: null })
      .eq('id', id);
    if (error) throw new Error(error.message);
    setPositions(prev => prev.map(p => p.id === id ? { ...p, exitPrice: null, exitDate: null, exitReason: null } : p));
  }, []);

  const remove = useCallback(async (id: string) => {
    const { error } = await supabase
      .from('portfolio_positions')
      .delete()
      .eq('id', id);
    if (error) throw new Error(error.message);
    setPositions(prev => prev.filter(p => p.id !== id));
  }, []);

  return { positions, prices, warnings, loading, refreshing, load, refreshPrices, add, update, remove, close, reopen };
}
