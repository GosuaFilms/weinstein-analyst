// POST /functions/v1/sector-ranking
// Weekdays 22:15 UTC via pg_cron (after the Stage 2 scan). Classifies the 28 sector
// ETFs (11 US, 17 STOXX Europe 600) with the same Weinstein rules as stocks, with
// Mansfield RS against S&P 500 / STOXX 600, ranks them per region (Stage 2 first,
// then Stage 1, 3, 4; within a stage by RS) and stores the day in sector_ranking.
// It also reads the four shelter assets of the risk thermometer (risk_gauge).
//
// Auth: x-cron-secret. Body: {} → run · { action: 'map', symbols } → sector of each
// ticker (read-only) · { action: 'probe', path, symbols } → raw Twelve Data check.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { getTechnicalSnapshot, getWeeklyBars, tdRequest, toTdRef } from '../_shared/marketData.ts';
import { classifyStage } from '../_shared/weinstein.ts';
import { SECTORS, REGION_BENCHMARK, sectorEtfOf, sectorByEtf } from '../_shared/sectors.ts';
import { RISK_ASSETS, RISK_RATIOS, isRefuge, ratioReading, riskRegime } from '../_shared/risk.ts';

const STAGE_ORDER: Record<string, number> = { STAGE_2: 0, STAGE_1: 1, STAGE_3: 2, STAGE_4: 3 };

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await req.json().catch(() => ({})) as { action?: string; symbols?: string[]; path?: string };

  if (body.action === 'probe') {
    const out: Record<string, unknown> = {};
    for (const s of body.symbols ?? []) {
      const ref = toTdRef(s);
      out[s] = ref ? await tdRequest(body.path ?? 'quote', ref).catch((e) => String(e)) : 'bad ticker';
    }
    return jsonResponse(out);
  }

  if (body.action === 'map') {
    const out: Record<string, string | null> = {};
    for (const s of body.symbols ?? []) {
      const etf = await sectorEtfOf(s);
      out[s] = etf ? `${etf} ${sectorByEtf.get(etf)?.es}` : null;
    }
    return jsonResponse(out);
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const today = new Date().toISOString().slice(0, 10);

  const results = await Promise.all(SECTORS.map(async (sec) => {
    try {
      const snap = await getTechnicalSnapshot(sec.etf, 30, { benchmark: REGION_BENCHMARK[sec.region] });
      const cls = classifyStage(snap);
      return {
        scan_date: today, etf: sec.etf, region: sec.region, name_es: sec.es, name_en: sec.en,
        stage: cls.stage, confidence: cls.confidence, rs: snap.mansfieldRS, rs_trend: snap.mansfieldRSTrend,
        dist_pct: snap.distanceFromSMA30Pct, sma_trend: snap.sma30Trend, price: snap.currentPrice, rank: 0,
      };
    } catch (e) {
      console.warn(`[sector-ranking] ${sec.etf}: ${(e as Error).message}`);
      return null;
    }
  }));
  const rows = results.filter((r): r is NonNullable<typeof r> => r !== null);

  for (const region of ['US', 'EU'] as const) {
    rows.filter((r) => r.region === region)
      .sort((a, b) => (STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]) || ((b.rs ?? -Infinity) - (a.rs ?? -Infinity)))
      .forEach((r, i) => { r.rank = i + 1; });
  }

  if (rows.length) {
    const { error } = await db.from('sector_ranking').upsert(rows, { onConflict: 'scan_date,etf' });
    if (error) return jsonResponse({ error: error.message }, 500);
  }
  // Risk thermometer. A failure here never undoes the sector ranking above.
  const risk = (await Promise.all(RISK_ASSETS.map(async (a) => {
    try {
      const snap = await getTechnicalSnapshot(a.symbol, 30, { benchmark: REGION_BENCHMARK.US });
      return {
        scan_date: today, symbol: a.symbol, name_es: a.es, name_en: a.en,
        stage: classifyStage(snap).stage, dist_pct: snap.distanceFromSMA30Pct, sma_trend: snap.sma30Trend,
        price: snap.currentPrice, refuge: isRefuge(snap.distanceFromSMA30Pct, snap.sma30Trend),
      };
    } catch (e) {
      console.warn(`[sector-ranking] risk ${a.symbol}: ${(e as Error).message}`);
      return null;
    }
  }))).filter((r): r is NonNullable<typeof r> => r !== null);
  // Early-warning ratios (credit, cyclicals vs defensives). Same table, kind = 'ratio'.
  const ratios = (await Promise.all(RISK_RATIOS.map(async (q) => {
    try {
      const [n, d] = await Promise.all([getWeeklyBars(toTdRef(q.num)!), getWeeklyBars(toTdRef(q.den)!)]);
      const rd = ratioReading(n, d);
      if (!rd) throw new Error('not enough shared weeks');
      return {
        scan_date: today, symbol: q.symbol, name_es: q.es, name_en: q.en, kind: 'ratio', stage: null,
        dist_pct: rd.distPct, sma_trend: rd.smaTrend, price: rd.ratio, refuge: false, signal: rd.signal,
      };
    } catch (e) {
      console.warn(`[sector-ranking] ratio ${q.symbol}: ${(e as Error).message}`);
      return null;
    }
  }))).filter((r): r is NonNullable<typeof r> => r !== null);
  let riskError: string | null = null;
  if (risk.length || ratios.length) {
    const all = [...risk.map((r) => ({ ...r, kind: 'asset', signal: null as string | null })), ...ratios];
    const { error } = await db.from('risk_gauge').upsert(all, { onConflict: 'scan_date,symbol' });
    if (error) { riskError = error.message; console.error(`[sector-ranking] risk_gauge: ${error.message}`); }
  }

  return jsonResponse({
    ok: true, date: today, stored: rows.length, failed: SECTORS.length - rows.length,
    risk: { stored: riskError ? 0 : risk.length, failed: RISK_ASSETS.length - risk.length, error: riskError,
      regime: riskRegime(risk.map((r) => r.refuge)), refuges: risk.filter((r) => r.refuge).map((r) => r.symbol),
      ratios: ratios.map((r) => `${r.symbol} ${r.signal}`), ratios_failed: RISK_RATIOS.length - ratios.length },
    top: rows.filter((r) => r.rank <= 3).sort((a, b) => a.region.localeCompare(b.region) || a.rank - b.rank)
      .map((r) => `${r.region} ${r.rank}. ${r.name_es} ${r.stage} RS ${r.rs?.toFixed(1)}`),
  });
});
