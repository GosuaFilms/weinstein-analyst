// POST /functions/v1/stage2-daily
// Runs every weekday from 22:00 UTC via pg_cron (after US market close), in batches: 22:00
// and 22:04, plus two spare ones at 22:08 and 22:12 ({"last":true}). Each batch scans the indices still missing
// (see _shared/scanRun.ts); the one that completes them does steps 3 and 4, once a day.
// For each configured index:
//   1. Scans all tickers and keeps only Stage 2 results
//   2. Saves them to stage2_snapshots
//   3. Diffs with yesterday → detects NEW entries and EXITS
//   4. Sends a Telegram summary if there are changes
//
// Auth: header x-cron-secret → the full daily run (snapshots, public pages, track
// record, Telegram). A signed-in user on a paid plan (the panel's "Actualizar"
// button) only refreshes today's Stage 2 list: it never touches the track record,
// the public pages, the breakouts or the Telegram channel, and is throttled.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireUser } from '../_shared/auth.ts';
import { requirePaidPlan } from '../_shared/quota.ts';
import { getTechnicalSnapshot } from '../_shared/marketData.ts';
import { classifyStage } from '../_shared/weinstein.ts';
import { INDICES } from '../_shared/indices.ts';
import { sectorEtfOf } from '../_shared/sectors.ts';
import { breadthByIndex } from '../_shared/breadth.ts';
import { detectBreakout, signalType, weekStart, FAIL_BUFFER } from '../_shared/breakouts.ts';
import { loadMarketFilter, marketRegionOf } from '../_shared/marketFilter.ts';
import { diffScans, finishRun, loadRun, mergeScans, saveScan, startBudgetMs, MIN_SCANNED, type IndexScan } from '../_shared/scanRun.ts';
import { trySendTelegram, notifyAdmin } from '../_shared/telegram.ts';
import {
  stepTrackRecord, saveSignals, symbolCloseOn, daysBetween, isFriday, MAX_GAP_DAYS,
  type ScanRow, type TrackSignal,
} from '../_shared/trackRecord.ts';

// ─── Config ───────────────────────────────────────────────────────────────────

// Indices to scan every day (Venture plan + shared cache: all of them fit in one run)
const DAILY_INDICES = ['IBEX35', 'SP100', 'NASDAQ50', 'DAX40', 'CAC40', 'FTSE100', 'EUROSTOXX50'];

// Manual refreshes (panel button) are shared by all users: at most one every 30 min
const MANUAL_REFRESH_MIN = 30;
const MANUAL_REFRESH_KEY = 'stage2:manual-refresh';

// ─── Concurrency helper ───────────────────────────────────────────────────────

async function pooledMap<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}

// ─── Stage 2 scanner for one index ───────────────────────────────────────────

// Market filter (S&P 500 and STOXX 600), read once per run
let marketFilter: ReturnType<typeof loadMarketFilter> | null = null;

export const slugOf = (symbol: string) => symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const round = (v: number | null | undefined, d = 4) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

async function scanIndexStage2(indexId: string, maxAgeMin?: number) {
  const indexDef = INDICES[indexId];
  if (!indexDef) throw new Error(`índice desconocido: ${indexId}`);
  // Every stock with a price, any stage: exits need the prices, and /valor/<slug> the pages
  const prices: IndexScan['prices'] = [];
  const pages: IndexScan['pages'] = [];

  const market = await (marketFilter ??= loadMarketFilter());

  const results = await pooledMap(indexDef.tickers, 8, async (ticker: string) => {
    try {
      const snap = await getTechnicalSnapshot(ticker, 30, maxAgeMin ? { maxAgeMin } : {});
      const cls  = classifyStage(snap);
      const sector = await sectorEtfOf(snap.symbol).catch(() => null);
      if (Number.isFinite(snap.currentPrice) && snap.currentPrice > 0) {
        prices.push([snap.symbol, snap.currentPrice]);
        pages.push({
          symbol: snap.symbol, slug: slugOf(snap.symbol), name: snap.name, currency: snap.currency,
          index_ids: [indexId], price: round(snap.currentPrice), change_pct: round(snap.changePercent, 2),
          stage: cls.stage, confidence: cls.confidence, reasoning: cls.reasoning,
          sma30: round(snap.sma30Weekly), sma30_trend: snap.sma30Trend, distance_pct: round(snap.distanceFromSMA30Pct, 2),
          rs: round(snap.mansfieldRS, 2), rs_trend: snap.mansfieldRSTrend, volume_ratio: round(snap.volumeRatio, 2),
          high52: round(snap.weekly52High), low52: round(snap.weekly52Low),
          stop_loss: cls.stage === 'STAGE_2' ? round(snap.suggestedStopLoss) : null,
          stop_risk_pct: cls.stage === 'STAGE_2' ? round(snap.stopLossRiskPct, 2) : null,
          extended: snap.extendedStage2, base_resistance: round(snap.baseResistance),
          benchmark: snap.benchmarkName, benchmark_stage: snap.benchmarkStage, sector_etf: sector,
          chart: snap.weeklyChart ?? null,
        });
      }
      if (cls.stage !== 'STAGE_2') return null;
      const region = marketRegionOf(snap.symbol);
      return {
        index_id:      indexId,
        symbol:        snap.symbol,
        name:          snap.name,
        currency:      snap.currency,
        current_price: snap.currentPrice,
        confidence:    cls.confidence,
        sma30:         snap.sma30Weekly,
        distance_pct:  snap.distanceFromSMA30Pct,
        mansfield_rs:  snap.mansfieldRS,
        volume_ratio:  snap.volumeRatio,
        extended:      snap.extendedStage2,
        stop_loss:     snap.suggestedStopLoss,
        stop_risk_pct: snap.stopLossRiskPct,
        benchmark_stage: snap.benchmarkStage,
        market_ok:     region ? market[region] : null,
        signal_type:   signalType(snap.currentPrice, snap.baseResistance, snap.volumeRatio),
        sector_etf:    sector,
      };
    } catch {
      return null;
    }
  });

  // Too many stocks without data (provider limit or outage): better retry than save half an index
  if (prices.length < indexDef.tickers.length * MIN_SCANNED) {
    throw new Error(`solo ${prices.length} de ${indexDef.tickers.length} valores con datos`);
  }
  return { rows: results.filter((r): r is NonNullable<typeof r> => r !== null), pages, prices };
}
type Stage2Row = Awaited<ReturnType<typeof scanIndexStage2>>['rows'][number];

// ─── Public stock pages ───────────────────────────────────────────────────────

// Upserts every scanned stock into stock_pages, carrying "in this stage since"
// forward while the stage holds, and appends one row to stock_stage_history.
// deno-lint-ignore no-explicit-any
async function saveStockPages(supabase: any, date: string, rows: IndexScan['pages']): Promise<{ saved: number; changed: number; error?: string; breadth?: string[]; breakouts?: string[] }> {
  if (!rows.length) return { saved: 0, changed: 0 };
  const prev = new Map<string, { stage: string; stage_since: string | null; prev_stage: string | null; scan_date: string; price: number | null; base_resistance: number | null }>();
  for (let i = 0; i < rows.length; i += 200) {
    const { data } = await supabase.from('stock_pages').select('symbol, stage, stage_since, prev_stage, scan_date, price, base_resistance')
      .in('symbol', rows.slice(i, i + 200).map((r) => r.symbol));
    for (const p of data ?? []) prev.set(p.symbol, p);
  }
  let changed = 0;
  // deno-lint-ignore no-explicit-any
  const breakouts: Record<string, any>[] = [];
  for (const r of rows) {
    const p = prev.get(r.symbol);
    // Weinstein's buy point: crossed above the base since the previous scan (not a re-run of the same day)
    const b = p && p.scan_date !== date ? detectBreakout(p, r as { price: number | null; base_resistance: number | null; stage: string; sma30_trend: string | null }) : null;
    if (b) {
      breakouts.push({
        symbol: r.symbol, slug: r.slug, name: r.name, currency: r.currency, index_ids: r.index_ids,
        week: weekStart(date), detected_on: date, kind: b.kind, stage_before: p!.stage,
        resistance: r.base_resistance, entry_level: b.entry, price: r.price, sma30_trend: r.sma30_trend,
        rs: r.rs, rs_trend: r.rs_trend, sector_etf: r.sector_etf, benchmark_stage: r.benchmark_stage,
      });
    }
    if (!p) { r.stage_since = null; r.prev_stage = null; }
    else if (p.stage === r.stage) { r.stage_since = p.stage_since; r.prev_stage = p.prev_stage; }
    else if (p.scan_date === date) { r.stage_since = date; r.prev_stage = p.prev_stage; changed++; } // re-run of the same day
    else { r.stage_since = date; r.prev_stage = p.stage; changed++; }
    r.scan_date = date;
    r.updated_at = new Date().toISOString();
  }
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase.from('stock_pages').upsert(rows.slice(i, i + 100), { onConflict: 'symbol' });
    if (error) return { saved: i, changed, error: error.message };
  }
  const hist = rows.map((r) => ({ scan_date: date, symbol: r.symbol, stage: r.stage, price: r.price, rs: r.rs }));
  for (let i = 0; i < hist.length; i += 200) {
    await supabase.from('stock_stage_history').upsert(hist.slice(i, i + 200), { onConflict: 'symbol,scan_date' });
  }

  // Base breakouts: new ones, Friday confirmation (weekly close + the week's volume), failures
  if (breakouts.length) {
    const { error } = await supabase.from('base_breakouts').upsert(breakouts, { onConflict: 'symbol,week', ignoreDuplicates: true });
    if (error) console.error('[stage2-daily] base_breakouts:', error.message);
  }
  const byPrice = new Map(rows.map((r) => [r.symbol, r]));
  const { data: open } = await supabase.from('base_breakouts').select('id, symbol, week, resistance, entry_level, confirmed')
    .is('failed_on', null).gte('detected_on', new Date(Date.parse(date) - 35 * 86_400_000).toISOString().slice(0, 10));
  for (const o of open ?? []) {
    const cur = byPrice.get(o.symbol);
    if (!cur || cur.price == null) continue;
    // deno-lint-ignore no-explicit-any
    const patch: Record<string, any> = {};
    if (cur.price < Number(o.resistance) * FAIL_BUFFER) patch.failed_on = date;
    if (isFriday(date) && o.week === weekStart(date) && o.confirmed == null) {
      patch.confirmed = cur.price >= Number(o.entry_level);
      patch.confirmed_on = date;
      patch.close_week = cur.price;
      patch.volume_ratio = cur.volume_ratio; // from Friday 21:00 UTC the volume is this week's, completed
    }
    if (Object.keys(patch).length) await supabase.from('base_breakouts').update(patch).eq('id', o.id);
  }

  // Market thermometer: breadth per index from the same rows and their weekly charts
  // deno-lint-ignore no-explicit-any
  const breadth = breadthByIndex(rows as any).map((b) => ({ ...b, scan_date: date, updated_at: new Date().toISOString() }));
  const { error: bErr } = await supabase.from('market_breadth').upsert(breadth, { onConflict: 'index_id' });
  if (bErr) console.error('[stage2-daily] market_breadth:', bErr.message);
  return { saved: rows.length, changed, breakouts: breakouts.map((b) => `${b.symbol} ${b.kind}`), breadth: breadth.map((b) => `${b.index_id} ${b.pct_above}%/${b.pct_uptrend}%`) };
}

// ─── Telegram formatter ───────────────────────────────────────────────────────

function formatTelegramMessage(
  date: string,
  newEntries: { symbol: string; name: string; index_id: string; confidence: string; signal_type?: string }[],
  exits:      { symbol: string; name: string; index_id: string }[],
  total:      number,
  gapDays:    number | null,
): string {
  const lines: string[] = [
    `📊 <b>Stage 2 Monitor — ${date}</b>`,
    `Total en Stage 2: <b>${total}</b> acciones`,
    '',
  ];

  if (gapDays === null || gapDays > MAX_GAP_DAYS) {
    // After a hole in the scan history the diff is meaningless
    lines.push(gapDays === null
      ? '🔄 Primer escaneo: a partir de mañana verás las entradas y salidas del día.'
      : `🔄 Primer escaneo tras ${gapDays} días sin datos: mañana vuelven las entradas y salidas del día.`);
    lines.push('');
    lines.push('<i>#Stage2Monitor #Weinstein</i>');
    return lines.join('\n');
  }

  if (newEntries.length > 0) {
    lines.push(`🆕 <b>NUEVAS entradas en Stage 2 (${newEntries.length})</b>`);
    for (const s of newEntries.slice(0, 10)) {
      const conf = s.confidence === 'high' ? '🟢' : s.confidence === 'medium' ? '🟡' : '🔵';
      const buy = s.signal_type === 'breakout_volume' ? ' · 🚀 ruptura con volumen' : '';
      lines.push(`  ${conf} <b>${s.symbol}</b> — ${s.name} [${s.index_id}]${buy}`);
    }
    if (newEntries.length > 10) lines.push(`  … y ${newEntries.length - 10} más`);
    lines.push('');
  }

  if (exits.length > 0) {
    lines.push(`📤 <b>SALIDAS de Stage 2 (${exits.length})</b>`);
    for (const s of exits.slice(0, 10)) {
      lines.push(`  🔴 <b>${s.symbol}</b> — ${s.name} [${s.index_id}]`);
    }
    if (exits.length > 10) lines.push(`  … y ${exits.length - 10} más`);
    lines.push('');
  }

  if (newEntries.length === 0 && exits.length === 0) {
    lines.push('✅ Sin cambios respecto a ayer.');
  }

  lines.push('📋 Lista completa: https://www.alphastage.finance/etapa-2?utm_source=telegram&utm_medium=canal');
  lines.push('<i>#Stage2Monitor #Weinstein</i>');
  return lines.join('\n');
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  marketFilter = null; // a warm instance must not reuse yesterday's

  // Auth: cron secret (full run) or a valid user JWT (data refresh only)
  const cronSecret     = Deno.env.get('CRON_SECRET');
  const providedSecret = req.headers.get('x-cron-secret');
  const isCron = !!cronSecret && providedSecret === cronSecret;
  let manualUserId: string | null = null;
  if (!isCron) {
    const authed = await requireUser(req);
    if (authed instanceof Response) return authed;
    manualUserId = authed.id;
  }

  // Cron-only diagnostic: which bot is configured and what the channel id points to
  const body = await req.clone().json().catch(() => ({})) as { diagnose?: string };
  if (body.diagnose === 'telegram') {
    if (!isCron) return jsonResponse({ error: 'forbidden' }, 403);
    const token = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
    const chat  = Deno.env.get('TELEGRAM_CHANNEL_ID') || Deno.env.get('TELEGRAM_CHAT_ID') || '';
    const tg = (method: string, params = '') =>
      fetch(`https://api.telegram.org/bot${token}/${method}${params}`).then((r) => r.json()).catch((e) => ({ error: String(e) }));
    const me = await tg('getMe');
    const chatInfo = await tg('getChat', `?chat_id=${encodeURIComponent(chat)}`);
    const hook = await tg('getWebhookInfo');
    return jsonResponse({
      bot: me.ok ? `@${me.result.username}` : me.description ?? me,
      bot_username_setting: Deno.env.get('TELEGRAM_BOT_USERNAME') ?? null,
      webhook: hook.ok ? { url: hook.result.url, pending: hook.result.pending_update_count, last_error: hook.result.last_error_message ?? null } : hook.description ?? hook,
      channel_id: chat,
      channel: chatInfo.ok ? { title: chatInfo.result.title, type: chatInfo.result.type, username: chatInfo.result.username ?? null } : chatInfo.description ?? chatInfo,
    });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // Cron-only, read-only: classify one index with the current rules (no writes)
  if ((body as { action?: string }).action === 'classify') {
    if (!isCron) return jsonResponse({ error: 'forbidden' }, 403);
    const idx = INDICES[(body as { index?: string }).index ?? 'IBEX35'];
    if (!idx) return jsonResponse({ error: 'unknown index' }, 400);
    const out = await pooledMap(idx.tickers, 8, async (t: string) => {
      try {
        const snap = await getTechnicalSnapshot(t, 30, { maxAgeMin: 24 * 60 });
        const cls = classifyStage(snap);
        return {
          t, stage: cls.stage, conf: cls.confidence, dist: snap.distanceFromSMA30Pct?.toFixed(1), slope: snap.sma30Trend,
          prior: snap.priorTrend, priorPct: snap.priorTrendPct?.toFixed(0), rs: snap.mansfieldRS?.toFixed(2), rsTrend: snap.mansfieldRSTrend,
          vol: snap.volumeRatio?.toFixed(2), inProgress: snap.weekInProgress,
          price: snap.currentPrice, sma30: snap.sma30Weekly, swing: snap.recentSwingLow, stop: snap.suggestedStopLoss, risk: snap.stopLossRiskPct,
        };
      } catch (e) { return { t, error: (e as Error).message }; }
    });
    return jsonResponse(out);
  }

  // Cron-only: rebuild the track record by replaying the stored scans
  if ((body as { action?: string; from?: string }).action === 'backfill_track') {
    if (!isCron) return jsonResponse({ error: 'forbidden' }, 403);
    return jsonResponse(await backfillTrack(supabase, (body as { from?: string }).from ?? '2026-10-13'));
  }

  // Cron-only: refresh the public stock pages without the Telegram post or the
  // track record (uses cached bars up to `max_age_min`, default 24 h)
  if ((body as { action?: string }).action === 'pages_only') {
    if (!isCron) return jsonResponse({ error: 'forbidden' }, 403);
    const b = body as { date?: string; max_age_min?: number };
    const scans = new Map<string, IndexScan>();
    for (const indexId of DAILY_INDICES) {
      try { scans.set(indexId, await scanIndexStage2(indexId, b.max_age_min ?? 24 * 60)); } catch (e) { console.error(`[pages_only] ${indexId}:`, e); }
    }
    return jsonResponse(await saveStockPages(supabase, b.date ?? new Date().toISOString().slice(0, 10), mergeScans(DAILY_INDICES, scans).pages));
  }

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const startedAt = Date.now();
  const lastBatch = (body as { last?: boolean }).last === true;

  // Manual refresh: paid plans only, not at weekends, and throttled for everyone
  if (!isCron) {
    const notPaid = await requirePaidPlan(manualUserId!);
    if (notPaid) return notPaid;
    const weekday = new Date().getUTCDay();
    if (weekday === 0 || weekday === 6) return jsonResponse({ ok: true, skipped: 'market closed' });
    const { data: last } = await supabase.from('market_cache').select('fetched_at').eq('key', MANUAL_REFRESH_KEY).maybeSingle();
    if (last && Date.now() - new Date(last.fetched_at).getTime() < MANUAL_REFRESH_MIN * 60_000) {
      return jsonResponse({ ok: true, skipped: 'recent refresh', last_refresh: last.fetched_at });
    }
    await supabase.from('market_cache').upsert({
      key: MANUAL_REFRESH_KEY, payload: { by: manualUserId }, fetched_at: new Date().toISOString(),
    });
  }

  try {
    // ── 1. Scan indices sequentially, saving after each one ──────────────────
    // Sequential, to stay within the provider's per-minute limit. Each index is saved as
    // soon as it is done; the nightly run continues where the previous batch stopped.
    const run = isCron ? await loadRun(supabase, today) : { scans: new Map<string, IndexScan>(), finished: false };
    if (run.finished) return jsonResponse({ ok: true, date: today, skipped: 'already finished' });
    console.log(`[stage2-daily] ${today}: ${run.scans.size} of ${DAILY_INDICES.length} indices already scanned`);
    for (const indexId of DAILY_INDICES) {
      if (run.scans.has(indexId)) continue;
      if (isCron && Date.now() - startedAt > startBudgetMs(lastBatch)) break;
      try {
        console.log(`[stage2-daily] scanning ${indexId}…`);
        const scan = await scanIndexStage2(indexId);
        const rows = scan.rows;
        if (rows.length > 0) {
          const toSave = rows.map(r => ({ ...r, scan_date: today }));
          const { error: saveErr } = await supabase.from('stage2_snapshots').upsert(toSave, { onConflict: 'scan_date,index_id,symbol' });
          if (saveErr) throw new Error(saveErr.message);
          // An earlier run today (manual refresh) may have left stocks that are no longer Stage 2
          const keep = rows.map((r) => `"${r.symbol.replace(/["\\]/g, '')}"`).join(',');
          const { error: delErr } = await supabase.from('stage2_snapshots').delete()
            .eq('scan_date', today).eq('index_id', indexId).not('symbol', 'in', `(${keep})`);
          if (delErr) console.error(`[stage2-daily] ${indexId} cleanup failed:`, delErr.message);
          console.log(`[stage2-daily] ${indexId}: ${rows.length} Stage 2 stocks saved`);
        }
        if (isCron) await saveScan(supabase, today, indexId, scan);
        run.scans.set(indexId, scan);
      } catch (e) {
        console.error(`[stage2-daily] ${indexId} failed:`, e);
      }
    }

    const failedIndices = DAILY_INDICES.filter((id) => !run.scans.has(id));
    // The next batch scans what is missing; only the last one closes the day without it
    if (isCron && failedIndices.length && !lastBatch) {
      console.log(`[stage2-daily] left for the next batch: ${failedIndices.join(', ')}`);
      return jsonResponse({ ok: true, date: today, partial: true, scanned: [...run.scans.keys()], pending: failedIndices });
    }
    const merged = mergeScans(DAILY_INDICES, run.scans);
    const allStage2 = merged.stage2 as Stage2Row[];
    const scannedPrices = merged.prices;
    console.log(`[stage2-daily] total Stage 2 stocks found: ${allStage2.length}`);

    // A manual refresh stops here: only today's Stage 2 list was updated
    if (!isCron) {
      return jsonResponse({ ok: true, manual: true, date: today, total: allStage2.length, failed_indices: failedIndices });
    }

    // ── 2. Public stock pages (every stock, any stage) ───────────────────────
    try {
      const pages = await saveStockPages(supabase, today, merged.pages);
      console.log(`[stage2-daily] stock pages: ${pages.saved} saved, ${pages.changed} stage changes${pages.error ? `, error ${pages.error}` : ''}`);
    } catch (e) {
      console.error('[stage2-daily] stock pages failed:', e);
    }

    // ── 3. Load the previous scan (not the calendar day before: Mondays and
    //       holidays have no scan the day before) to compute the diff ────────
    const { data: prevScan } = await supabase
      .from('stage2_snapshots')
      .select('scan_date')
      .lt('scan_date', today)
      .order('scan_date', { ascending: false })
      .limit(1)
      .maybeSingle();
    const prevDate: string | null = prevScan?.scan_date ?? null;
    const gapDays = prevDate ? daysBetween(prevDate, today) : null;
    const { data: yesterdayRows } = prevDate
      ? await supabase.from('stage2_snapshots').select('symbol, name, index_id').eq('scan_date', prevDate)
      : { data: [] as { symbol: string; name: string; index_id: string }[] };

    const { newEntries, exits } = diffScans(
      allStage2, (yesterdayRows ?? []) as { symbol: string; name: string; index_id: string }[], run.scans.keys(),
    );

    console.log(`[stage2-daily] new=${newEntries.length} exits=${exits.length} prev=${prevDate}`);

    // ── 3b. Track record: open/close signals for today ───────────────────────
    let track: unknown = null;
    try {
      const { data: openRows, error } = await supabase
        .from('track_signals')
        .select('*')
        .or(`status.eq.open,exit_date.eq.${today}`);
      if (error) throw new Error(error.message);
      const signals = (openRows ?? []) as TrackSignal[];
      // Weekly entry rules compare Friday with the previous Friday scan
      const { data: recentDates } = await supabase
        .from('stage2_snapshots').select('scan_date').lt('scan_date', today)
        .order('scan_date', { ascending: false }).limit(2000);
      const prevFridayDate = [...new Set((recentDates ?? []).map((r: { scan_date: string }) => r.scan_date))].find(isFriday) ?? null;
      let prevFriday: { date: string; symbols: Set<string> } | null = null;
      if (prevFridayDate) {
        const { data: fr } = await supabase.from('stage2_snapshots').select('symbol').eq('scan_date', prevFridayDate);
        prevFriday = { date: prevFridayDate, symbols: new Set((fr ?? []).map((r: { symbol: string }) => r.symbol)) };
      }
      const res = await stepTrackRecord(signals, {
        prevFriday,
        date: today,
        prevDate,
        stage2: allStage2 as ScanRow[],
        prevSymbols: new Set((yesterdayRows ?? []).map((r: { symbol: string }) => r.symbol)),
        scannedIndices: new Set(allStage2.map((r) => r.index_id)),
        priceOn: async (symbol) => scannedPrices.get(symbol) ?? null,
        dailyStopCheck: false,
      });
      await saveSignals(supabase, signals);
      track = res;
    } catch (e) {
      console.error('[stage2-daily] track record failed:', e);
      track = { error: String(e) };
    }

    // ── 4. Send Telegram summary ─────────────────────────────────────────────
    const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
    const chatId   = Deno.env.get('TELEGRAM_CHANNEL_ID') || Deno.env.get('TELEGRAM_CHAT_ID');
    // One channel summary per day: re-runs (the panel's "Actualizar" button) refresh data only
    let telegram = 'not configured';
    const sentKey = `tg:stage2:${today}`;
    const { data: alreadySent } = await supabase.from('market_cache').select('key').eq('key', sentKey).maybeSingle();
    if (alreadySent) {
      telegram = 'already sent today';
    } else if (botToken && chatId) {
      const msg = formatTelegramMessage(today, newEntries, exits, allStage2.length, gapDays);
      const sent = await trySendTelegram(chatId, msg, botToken);
      telegram = sent.ok ? 'sent' : `failed: ${sent.error}`;
      if (sent.ok) await supabase.from('market_cache').upsert({ key: sentKey, payload: { sent_at: new Date().toISOString() } });
    }

    // Tell the owner when the nightly run did not go clean
    const problems: string[] = [];
    if (failedIndices.length) problems.push(`índices sin escanear: ${failedIndices.join(', ')}`);
    if (scannedPrices.size === 0) problems.push('no se obtuvo ningún precio (¿proveedor de datos caído?)');
    if (track && typeof track === 'object' && 'error' in track) problems.push(`track record: ${(track as { error: string }).error}`);
    if (telegram.startsWith('failed')) problems.push(`canal de Telegram: ${telegram}`);
    // A track record that failed (a passing database error) is tried again by the next batch
    const retry = !lastBatch && !!track && typeof track === 'object' && 'error' in track;
    if (problems.length && !retry) await notifyAdmin(`⚠️ <b>Alpha Stage · escaneo diario ${today}</b>\n${problems.join('\n')}`);

    if (!retry) await finishRun(supabase, today);
    return jsonResponse({
      ok:          true,
      date:        today,
      failed_indices: failedIndices,
      total:       allStage2.length,
      new_entries: newEntries.length,
      exits:       exits.length,
      indices:     DAILY_INDICES.length,
      telegram,
      prev_scan:   prevDate,
      track,
    });
  } catch (err) {
    console.error('[stage2-daily] error:', err);
    if (isCron) await notifyAdmin(`🛑 <b>Alpha Stage · el escaneo diario ${today} ha fallado</b>\n${String(err).slice(0, 300)}`);
    return jsonResponse({ error: String(err) }, 500);
  }
});

// ─── Track record backfill ────────────────────────────────────────────────────

// deno-lint-ignore no-explicit-any
async function backfillTrack(supabase: any, from: string) {
  const rows: (ScanRow & { scan_date: string })[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await supabase
      .from('stage2_snapshots')
      .select('scan_date, symbol, name, index_id, currency, current_price, confidence, stop_loss, distance_pct, mansfield_rs, extended, volume_ratio, benchmark_stage, market_ok, signal_type')
      .gte('scan_date', from)
      .order('scan_date')
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const byDate = new Map<string, (ScanRow & { scan_date: string })[]>();
  for (const r of rows) (byDate.get(r.scan_date) ?? byDate.set(r.scan_date, []).get(r.scan_date)!).push(r);
  const dates = [...byDate.keys()].sort();

  const { error: delErr } = await supabase.from('track_signals').delete().gte('id', 0);
  if (delErr) throw new Error(delErr.message);

  const signals: TrackSignal[] = [];
  const log: { date: string; opened: number; closed: number }[] = [];
  for (let i = 1; i < dates.length; i++) {
    const date = dates[i], prevDate = dates[i - 1];
    const today = byDate.get(date)!;
    const prevFridayDate = dates.slice(0, i).reverse().find(isFriday) ?? null;
    const res = await stepTrackRecord(signals, {
      date,
      prevDate,
      prevFriday: prevFridayDate ? { date: prevFridayDate, symbols: new Set(byDate.get(prevFridayDate)!.map((r) => r.symbol)) } : null,
      stage2: today,
      prevSymbols: new Set(byDate.get(prevDate)!.map((r) => r.symbol)),
      scannedIndices: new Set(today.map((r) => r.index_id)),
      priceOn: (symbol) => symbolCloseOn(symbol, date),
      dailyStopCheck: true,
    });
    log.push({ date, ...res });
  }
  await saveSignals(supabase, signals);
  return {
    ok: true,
    from,
    scans: dates.length,
    signals: signals.length,
    open: signals.filter((s) => s.status === 'open').length,
    log,
  };
}
