// Automatic, rule-based track record built from the daily Stage 2 scan.
//
// Rules (shown verbatim on /resultados, keep them in sync):
//  • Entry (from ENTRY_RULES_FROM): on the Friday scan (weekly close), a stock in
//    Stage 2 that was not in Stage 2 on the previous Friday's scan, not extended
//    (≤ 15 % over its MM30), with positive Mansfield RS, and whose market is not
//    in Stage 4. Entry = Friday's close. The breakout week's volume is recorded,
//    not required. Before that date: any daily scan, previous scan as reference,
//    only the not-extended filter.
//    Entries are only taken when the reference scan is recent — after a hole in
//    the data we can't tell when the stock really entered.
//    From MARKET_RULE_FROM the market filter is the 2027 plan's: the region's index (S&P 500
//    or STOXX 600) must close the week above a rising MM30. Unknown = no entry.
//    Each entry is labelled: breakout with volume, breakout without it, or just Stage 2.
//  • Exit: the first daily close at or below the initial stop, or the stock no
//    longer being in Stage 2 (exit = that day's close). Since WEEKLY_EXIT_FROM the
//    Stage 2 exit is only confirmed on Friday's scan (weekly close, as Weinstein
//    reads charts); before that date any daily scan closed it. Stops stay daily.
//  • Each signal is measured against its market's index ETF over the same days.
//  • No commissions, slippage or dividends.

import type { SignalType } from './breakouts.ts';
import { getDailyCloses, pickBenchmark, toTdRef, type TdRef } from './marketData.ts';

export const MAX_GAP_DAYS = 5;
/** From this date on, leaving Stage 2 closes a signal only on the Friday (weekly-close) scan. */
export const WEEKLY_EXIT_FROM = '2026-11-26';

/** From this date on, entries follow the weekly rules described above. */
export const ENTRY_RULES_FROM = '2026-11-27';
/** From this date on, the market must be above a rising MM30 (before: just not in Stage 4). */
export const MARKET_RULE_FROM = '2027-01-01';
/** The previous Friday scan must be the one a week before (7 days, plus slack for holidays). */
export const MAX_WEEKLY_GAP_DAYS = 9;

export const isFriday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 5;

export interface ScanRow {
  symbol: string;
  name: string;
  index_id: string;
  currency: string | null;
  current_price: number | null;
  confidence: string | null;
  stop_loss: number | null;
  distance_pct: number | null;
  mansfield_rs: number | null;
  extended: boolean | null;
  volume_ratio?: number | null;
  benchmark_stage?: string | null;
  market_ok?: boolean | null;
  signal_type?: SignalType | null;
}

export interface TrackSignal {
  id?: number;
  symbol: string;
  name: string;
  index_id: string;
  currency: string | null;
  confidence: string | null;
  entry_date: string;
  entry_price: number;
  stop_loss: number | null;
  distance_pct: number | null;
  mansfield_rs: number | null;
  benchmark_symbol: string | null;
  benchmark_entry: number | null;
  status: 'open' | 'closed';
  exit_date: string | null;
  exit_price: number | null;
  exit_reason: 'stage_exit' | 'stop' | null;
  benchmark_exit: number | null;
  last_date: string | null;
  last_price: number | null;
  benchmark_last: number | null;
  data_gap: boolean;
  volume_ratio?: number | null;
  benchmark_stage?: string | null;
  market_ok?: boolean | null;
  signal_type?: SignalType | null;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Close on `date`, or the last one before it (holidays, different calendars). */
export function closeOn(closes: Record<string, number> | null, date: string): number | null {
  if (!closes) return null;
  let best: string | null = null;
  for (const d of Object.keys(closes)) if (d <= date && (!best || d > best)) best = d;
  return best ? closes[best] : null;
}

// One fetch per instrument per run
const dailyMemo = new Map<string, Promise<Record<string, number> | null>>();
export function dailyClosesFor(ref: TdRef | null): Promise<Record<string, number> | null> {
  if (!ref) return Promise.resolve(null);
  const key = JSON.stringify(ref);
  let p = dailyMemo.get(key);
  if (!p) {
    p = getDailyCloses(ref, 90).catch((e) => {
      console.warn(`[trackRecord] daily closes ${ref.symbol}: ${(e as Error).message}`);
      return null;
    });
    dailyMemo.set(key, p);
  }
  return p;
}

const stockCloses = (symbol: string) => dailyClosesFor(toTdRef(symbol));

async function benchmarkOn(symbol: string, currency: string | null, date: string) {
  const b = pickBenchmark(symbol, currency ?? '');
  return { symbol: b.symbol, price: closeOn(await dailyClosesFor(b.ref), date) };
}

export interface StepInput {
  date: string;
  prevDate: string | null;
  /** Stage 2 rows on `date` (any index; duplicates across indices are fine). */
  stage2: ScanRow[];
  /** Symbols in Stage 2 on prevDate. */
  prevSymbols: Set<string>;
  /** Weekly rules: date of the previous Friday scan and its Stage 2 symbols (null = none). */
  prevFriday?: { date: string; symbols: Set<string> } | null;
  /** Indices that actually produced results on `date`: a failed index says nothing about its stocks. */
  scannedIndices: Set<string>;
  /** Price of any symbol on `date`; null = unknown (keep the signal as it is). */
  priceOn: (symbol: string) => Promise<number | null>;
  /** Check stops against every daily close since the last check (backfill, or after a data hole). */
  dailyStopCheck: boolean;
}

/** Advances the signals one scan day. Mutates and returns `signals` (open + newly opened/closed). */
export async function stepTrackRecord(signals: TrackSignal[], input: StepInput): Promise<{ opened: number; closed: number }> {
  const { date, prevDate } = input;
  const gap = !prevDate || daysBetween(prevDate, date) > MAX_GAP_DAYS;
  const today = new Map<string, ScanRow>();
  for (const r of input.stage2) if (!today.has(r.symbol)) today.set(r.symbol, r);

  let opened = 0, closed = 0;
  const openSymbols = new Set<string>();

  for (const s of signals) {
    if (s.status !== 'open') continue;
    if (s.entry_date >= date) { openSymbols.add(s.symbol); continue; }
    const since = s.last_date ?? s.entry_date;

    let exit: { date: string; price: number; reason: 'stage_exit' | 'stop'; gap: boolean } | null = null;

    if (s.stop_loss != null) {
      if (input.dailyStopCheck || gap) {
        const closes = await stockCloses(s.symbol);
        if (closes) {
          for (const d of Object.keys(closes).sort()) {
            if (d > since && d <= date && closes[d] <= s.stop_loss) {
              exit = { date: d, price: closes[d], reason: 'stop', gap: false };
              break;
            }
          }
        }
      } else {
        const p = await input.priceOn(s.symbol);
        if (p != null && p <= s.stop_loss) exit = { date, price: p, reason: 'stop', gap: false };
      }
    }

    const price = await input.priceOn(s.symbol);
    if (!exit) {
      if (price == null || !input.scannedIndices.has(s.index_id)) { openSymbols.add(s.symbol); continue; }
      const exitDay = date < WEEKLY_EXIT_FROM || isFriday(date);
      if (!today.has(s.symbol) && exitDay) exit = { date, price, reason: 'stage_exit', gap };
    }

    if (exit) {
      const bench = await benchmarkOn(s.symbol, s.currency, exit.date);
      Object.assign(s, {
        status: 'closed', exit_date: exit.date, exit_price: exit.price, exit_reason: exit.reason,
        benchmark_exit: bench.price, last_date: exit.date, last_price: exit.price, benchmark_last: bench.price,
        data_gap: s.data_gap || exit.gap,
      });
      closed++;
    } else {
      const bench = await benchmarkOn(s.symbol, s.currency, date);
      Object.assign(s, { last_date: date, last_price: price, benchmark_last: bench.price ?? s.benchmark_last });
      openSymbols.add(s.symbol);
    }
  }

  const weekly = date >= ENTRY_RULES_FROM;
  const canEnter = weekly
    ? isFriday(date) && !!input.prevFriday && daysBetween(input.prevFriday.date, date) <= MAX_WEEKLY_GAP_DAYS
    : !gap;
  if (canEnter) {
    const reference = weekly ? input.prevFriday!.symbols : input.prevSymbols;
    for (const r of today.values()) {
      if (reference.has(r.symbol) || openSymbols.has(r.symbol)) continue;
      if (r.extended || r.current_price == null || r.current_price <= 0) continue;
      if (weekly && !((r.mansfield_rs ?? 0) > 0)) continue;
      if (date >= MARKET_RULE_FROM ? r.market_ok !== true : weekly && r.benchmark_stage === 'STAGE_4') continue;
      if (signals.some((s) => s.symbol === r.symbol && s.entry_date === date)) continue;
      const bench = await benchmarkOn(r.symbol, r.currency, date);
      signals.push({
        symbol: r.symbol, name: r.name, index_id: r.index_id, currency: r.currency, confidence: r.confidence,
        entry_date: date, entry_price: r.current_price, stop_loss: r.stop_loss,
        distance_pct: r.distance_pct, mansfield_rs: r.mansfield_rs,
        benchmark_symbol: bench.symbol, benchmark_entry: bench.price,
        status: 'open', exit_date: null, exit_price: null, exit_reason: null, benchmark_exit: null,
        last_date: date, last_price: r.current_price, benchmark_last: bench.price, data_gap: false,
        volume_ratio: r.volume_ratio ?? null, benchmark_stage: r.benchmark_stage ?? null,
        market_ok: r.market_ok ?? null, signal_type: r.signal_type ?? null,
      });
      openSymbols.add(r.symbol);
      opened++;
    }
  }
  return { opened, closed };
}

const COLUMNS = [
  'symbol', 'name', 'index_id', 'currency', 'confidence', 'entry_date', 'entry_price', 'stop_loss',
  'distance_pct', 'mansfield_rs', 'benchmark_symbol', 'benchmark_entry', 'status', 'exit_date',
  'exit_price', 'exit_reason', 'benchmark_exit', 'last_date', 'last_price', 'benchmark_last', 'data_gap',
  'volume_ratio', 'benchmark_stage', 'market_ok', 'signal_type',
] as const;

/** Writes signals back: updates by id, inserts the new ones. */
// deno-lint-ignore no-explicit-any
export async function saveSignals(db: any, signals: TrackSignal[]): Promise<void> {
  const pick = (s: TrackSignal) => Object.fromEntries(COLUMNS.map((c) => [c, s[c]]));
  const existing = signals.filter((s) => s.id != null).map((s) => ({ id: s.id, ...pick(s) }));
  const fresh = signals.filter((s) => s.id == null).map(pick);
  // Close before inserting so the "one open signal per symbol" index never collides
  for (let i = 0; i < existing.length; i += 200) {
    const { error } = await db.from('track_signals').upsert(existing.slice(i, i + 200), { onConflict: 'id' });
    if (error) throw new Error(`track_signals update: ${error.message}`);
  }
  for (let i = 0; i < fresh.length; i += 200) {
    const { error } = await db.from('track_signals').insert(fresh.slice(i, i + 200));
    if (error) throw new Error(`track_signals insert: ${error.message}`);
  }
}

/** Daily close of an app ticker on a date (backfill). */
export async function symbolCloseOn(symbol: string, date: string): Promise<number | null> {
  return closeOn(await stockCloses(symbol), date);
}
