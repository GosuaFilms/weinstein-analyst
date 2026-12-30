// POST /functions/v1/instagram-daily — weekdays 06:30 UTC via pg_cron.
// 1. Builds the morning carousel from the night scan (thermometer, new Stage 2
//    entries, base breakouts, a stock of the day) and its caption → ig_posts.
// 2. Renders each slide through /api/ig-slide (Vercel, JPEG) and stores it in the
//    public bucket ig-posts/<date>/<n>.jpg.
// 3. If the Instagram token is set (secret IG_ACCESS_TOKEN + IG_USER_ID, kept fresh
//    in ig_auth), publishes the carousel; otherwise it stays 'rendered' so the
//    images can be posted by hand.
//
// Auth: x-cron-secret. Body: { dry_run: true } → returns spec + caption, writes
// nothing; { prepare_only: true } → builds and renders, never publishes;
// { date: 'YYYY-MM-DD' } overrides the post date; { republish: true } retries.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { handleCors, jsonResponse } from '../_shared/cors.ts';

const SITE = 'https://www.alphastage.finance';
const IG_HOST = Deno.env.get('IG_API_HOST') ?? 'graph.instagram.com';      // Instagram API with Instagram Login
const IG_VERSION = Deno.env.get('IG_GRAPH_VERSION') ?? 'v22.0';
const INDEX_LABEL: Record<string, string> = {
  IBEX35: 'IBEX', SP100: 'S&P 100', NASDAQ50: 'NASDAQ', DAX40: 'DAX', CAC40: 'CAC', FTSE100: 'FTSE', EUROSTOXX50: 'Stoxx 50',
};
const IDX_ORDER = ['IBEX35', 'SP100', 'NASDAQ50', 'DAX40', 'CAC40', 'FTSE100', 'EUROSTOXX50'];

// deno-lint-ignore no-explicit-any
type Db = any;
interface Row { symbol: string; name: string | null; label?: string; rs: number | null; extra?: string }

const fmt = (v: number | null | undefined, d = 1) => (v == null ? '—' : v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}`);

function breadthReading(above: number, d4: number): { title: string; tone: 'good' | 'mid' | 'bad' } {
  const trend = d4 >= 5 ? 'mejorando' : d4 <= -5 ? 'empeorando' : 'estable';
  const zone = above >= 70 ? 'Fuerte' : above >= 50 ? 'Sano' : above >= 30 ? 'Débil' : 'Muy débil';
  const tone = above >= 50 && d4 > -5 ? 'good' : above < 30 || (above < 50 && d4 < 0) ? 'bad' : 'mid';
  return { title: `Mercado ${zone.toLowerCase()} y ${trend}`, tone };
}

async function buildSpec(db: Db) {
  const { data: last } = await db.from('stage2_snapshots').select('scan_date').order('scan_date', { ascending: false }).limit(1).maybeSingle();
  if (!last) throw new Error('no scan yet');
  const scanDate: string = last.scan_date;

  // Thermometer
  const { data: breadth } = await db.from('market_breadth').select('index_id, pct_above, pct_uptrend, series');
  const all = (breadth ?? []).find((b: { index_id: string }) => b.index_id === 'ALL');
  const above = Number(all?.pct_above ?? 0);
  const series: number[] = all?.series?.above ?? [];
  const d4 = series.length > 4 ? Math.round(series[series.length - 1] - series[series.length - 5]) : null;
  const reading = breadthReading(above, d4 ?? 0);

  // Stock data for names, index and the chart
  const { data: pages } = await db.from('stock_pages')
    .select('symbol, slug, name, index_ids, stage, price, currency, distance_pct, rs, extended, stop_loss, base_resistance, sma30_trend, chart');
  const page = new Map((pages ?? []).map((p: { symbol: string }) => [p.symbol, p]));
  const label = (sym: string) => INDEX_LABEL[(page.get(sym) as { index_ids?: string[] } | undefined)?.index_ids?.[0] ?? ''] ?? '';

  // New Stage 2 entries vs the previous scan (≤ 5 days earlier)
  const [{ data: today }, { data: prevScan }] = await Promise.all([
    db.from('stage2_snapshots').select('symbol, name, mansfield_rs, distance_pct, extended').eq('scan_date', scanDate),
    db.from('stage2_snapshots').select('scan_date').lt('scan_date', scanDate).order('scan_date', { ascending: false }).limit(1).maybeSingle(),
  ]);
  let entries: Row[] = [];
  let entriesKind: 'new' | 'strongest' = 'strongest';
  if (prevScan && (Date.parse(scanDate) - Date.parse(prevScan.scan_date)) / 86_400_000 <= 5) {
    const { data: prevRows } = await db.from('stage2_snapshots').select('symbol').eq('scan_date', prevScan.scan_date);
    const before = new Set((prevRows ?? []).map((r: { symbol: string }) => r.symbol));
    const seen = new Set<string>();
    entries = (today ?? [])
      .filter((r: { symbol: string }) => !before.has(r.symbol) && !seen.has(r.symbol) && seen.add(r.symbol))
      .sort((a: { mansfield_rs: number | null }, b: { mansfield_rs: number | null }) => (b.mansfield_rs ?? -99) - (a.mansfield_rs ?? -99))
      .slice(0, 6)
      .map((r: { symbol: string; name: string; mansfield_rs: number | null; distance_pct: number | null }) =>
        ({ symbol: r.symbol, name: r.name, label: label(r.symbol), rs: r.mansfield_rs, extra: `${signed(r.distance_pct)} % s/MM30` }));
    if (entries.length) entriesKind = 'new';
  }
  if (!entries.length) {
    entries = (pages ?? [])
      .filter((p: { stage: string; extended: boolean | null }) => p.stage === 'STAGE_2' && !p.extended)
      .sort((a: { rs: number | null }, b: { rs: number | null }) => (b.rs ?? -99) - (a.rs ?? -99))
      .slice(0, 6)
      .map((p: { symbol: string; name: string; rs: number | null; distance_pct: number | null }) =>
        ({ symbol: p.symbol, name: p.name, label: label(p.symbol), rs: p.rs, extra: `${signed(p.distance_pct)} % s/MM30` }));
  }

  // Base breakouts found in that scan
  const { data: bk } = await db.from('base_breakouts').select('symbol, name, kind, price, resistance, rs')
    .eq('detected_on', scanDate).is('failed_on', null).order('rs', { ascending: false }).limit(6);
  const breakouts: Row[] = (bk ?? []).map((b: { symbol: string; name: string; kind: string; price: number; resistance: number; rs: number | null }) =>
    ({ symbol: b.symbol, name: b.name, label: b.kind === 'base' ? 'sale de su base' : 'nuevo máximo', rs: b.rs, extra: `${fmt(Number(b.price), 2)} > ${fmt(Number(b.resistance), 2)}` }));

  // Stock of the day: a base breakout first, else the strongest new entry, else the strongest Stage 2 (never extended)
  const pickSym = [...(bk ?? []).filter((b: { kind: string }) => b.kind === 'base').map((b: { symbol: string }) => b.symbol),
    ...entries.map((e) => e.symbol)]
    .find((s) => { const p = page.get(s) as { extended?: boolean; chart?: unknown } | undefined; return p && !p.extended && p.chart; });
  // deno-lint-ignore no-explicit-any
  const fp = pickSym ? page.get(pickSym) as any : null;
  const reason = !fp ? '' : (bk ?? []).some((b: { symbol: string; kind: string }) => b.symbol === pickSym && b.kind === 'base')
    ? 'Rompe la resistencia de su base: el punto de compra clásico de Weinstein. Falta confirmarlo con el cierre del viernes.'
    : entriesKind === 'new'
      ? 'Acaba de entrar en Etapa 2: precio sobre una MM30 que sube y fuerza relativa positiva.'
      : 'En Etapa 2 con la mayor fuerza relativa de la lista, sin estar extendido sobre su media.';
  // Risk from where one would buy: while it is under its resistance, the breakout level (1 % above)
  const waiting = fp?.base_resistance != null && fp.price != null && Number(fp.price) <= Number(fp.base_resistance);
  const buyAt = fp ? (waiting ? Number(fp.base_resistance) * 1.01 : Number(fp.price)) : 0;
  const stopRisk = fp?.stop_loss != null && buyAt > 0 && Number(fp.stop_loss) < buyAt ? (1 - Number(fp.stop_loss) / buyAt) * 100 : null;
  const featured = fp ? {
    symbol: fp.symbol, name: fp.name, stage: fp.stage, price: fp.price, currency: fp.currency,
    dist: fp.distance_pct, rs: fp.rs, stop: fp.stop_loss, stop_risk: stopRisk, entry: waiting ? buyAt : null, reason,
    chart: fp.chart ? { c: fp.chart.c.slice(-52), ma: fp.chart.ma.slice(-52) } : null,
  } : null;

  // Leading sectors
  const { data: secs } = await db.from('sector_ranking').select('scan_date, region, name_es, stage, rank').order('scan_date', { ascending: false }).limit(60);
  const lastSec = secs?.[0]?.scan_date;
  const lead = (region: string) => (secs ?? []).filter((s: { scan_date: string; region: string; stage: string }) => s.scan_date === lastSec && s.region === region && s.stage === 'STAGE_2')
    .sort((a: { rank: number }, b: { rank: number }) => a.rank - b.rank).slice(0, 3).map((s: { name_es: string }) => s.name_es);

  const spec = {
    scan_date: scanDate,
    breadth: {
      stage2: all?.pct_uptrend != null ? Number(all.pct_uptrend) : null, above: all ? above : null, d4, ...reading,
      indices: IDX_ORDER.map((id) => (breadth ?? []).find((b: { index_id: string }) => b.index_id === id))
        .filter(Boolean).map((b: { index_id: string; pct_uptrend: number | null }) => ({ label: INDEX_LABEL[b.index_id], stage2: b.pct_uptrend != null ? Number(b.pct_uptrend) : null })),
    },
    entries, entries_kind: entriesKind, breakouts, featured,
    sectors: { us: lead('US'), eu: lead('EU') },
  };
  const slides = 3 + (breakouts.length ? 1 : 0) + (featured ? 1 : 0);
  return { spec, slides };
}

function buildCaption(spec: Awaited<ReturnType<typeof buildSpec>>['spec']): string {
  const d = new Date(`${spec.scan_date}T12:00:00Z`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const lines = [
    `📊 Etapa 2 hoy · cierre del ${d}`,
    '',
    `🌡️ ${spec.breadth.title}: ${fmt(spec.breadth.stage2, 0)} % de los valores en Etapa 2${spec.breadth.d4 != null ? ` (${signed(spec.breadth.d4, 0)} pts en 4 semanas)` : ''}.`,
  ];
  if (spec.entries.length) {
    lines.push('', spec.entries_kind === 'new' ? '🟢 Entran en Etapa 2:' : '💪 Los más fuertes en Etapa 2:');
    lines.push(spec.entries.map((e) => `$${e.symbol.replace(/\..*$/, '')}`).join(' · '));
  }
  if (spec.breakouts.length) {
    const allCont = spec.breakouts.every((b) => b.label !== 'sale de su base');
    lines.push('', `🚀 ${allCont ? 'Nuevos máximos en Etapa 2' : 'Rupturas de base'}: ${spec.breakouts.map((b) => `$${b.symbol.replace(/\..*$/, '')}`).join(' · ')}`);
  }
  if (spec.featured) lines.push('', `⭐ Valor del día: ${spec.featured.symbol}. ${spec.featured.reason}`);
  lines.push(
    '',
    'El método de Stan Weinstein: comprar solo en Etapa 2 (precio sobre una media de 30 semanas que sube), primero mirando el mercado y el sector, y siempre con stop.',
    '',
    '👉 Lista completa gratis y la ficha de cada valor: enlace en la bio.',
    '',
    'Contenido educativo, no es una recomendación de inversión.',
    '',
    '#bolsa #inversion #analisistecnico #weinstein #etapa2 #ibex35 #acciones #bolsadevalores #invertir #mercados',
  );
  return lines.join('\n');
}

// ── Instagram publishing ───────────────────────────────────────────────────
async function igToken(db: Db): Promise<string | null> {
  const env = Deno.env.get('IG_ACCESS_TOKEN');
  const { data } = await db.from('ig_auth').select('access_token, refreshed_at').eq('id', 1).maybeSingle();
  let token: string | null = data?.access_token ?? env ?? null;
  if (!token) return null;
  // Long-lived tokens last 60 days: refresh when older than 20
  const age = data ? (Date.now() - Date.parse(data.refreshed_at)) / 86_400_000 : 999;
  if (age > 20) {
    const r = await fetch(`https://${IG_HOST}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.access_token) {
      token = j.access_token as string;
      await db.from('ig_auth').upsert({ id: 1, access_token: token, refreshed_at: new Date().toISOString() });
    } else if (!data && env) {
      await db.from('ig_auth').upsert({ id: 1, access_token: env, refreshed_at: new Date().toISOString() });
    }
  }
  return token;
}

async function ig(path: string, params: Record<string, string>, token: string, method = 'POST') {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(`https://${IG_HOST}/${IG_VERSION}/${path}${method === 'GET' ? `?${qs}` : ''}`, method === 'GET' ? {} : { method, body: qs });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(`Instagram ${path}: ${j.error?.message ?? res.status}`);
  return j;
}

async function waitReady(id: string, token: string) {
  for (let i = 0; i < 20; i++) {
    const s = await ig(id, { fields: 'status_code' }, token, 'GET');
    if (s.status_code === 'FINISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`container ${s.status_code}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error('container not ready in time');
}

async function publish(imageUrls: string[], caption: string, token: string, userId: string) {
  const children: string[] = [];
  for (const url of imageUrls) {
    const c = await ig(`${userId}/media`, { image_url: url, is_carousel_item: 'true' }, token);
    children.push(c.id);
  }
  for (const id of children) await waitReady(id, token);
  const carousel = await ig(`${userId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption }, token);
  await waitReady(carousel.id, token);
  const done = await ig(`${userId}/media_publish`, { creation_id: carousel.id }, token);
  const info = await ig(done.id, { fields: 'permalink' }, token, 'GET').catch(() => ({}));
  return { media_id: done.id as string, permalink: (info as { permalink?: string }).permalink ?? null };
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await req.json().catch(() => ({})) as { dry_run?: boolean; prepare_only?: boolean; date?: string; republish?: boolean };
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const postDate = body.date ?? new Date().toISOString().slice(0, 10);

  try {
    const { data: existing } = await db.from('ig_posts').select('status').eq('post_date', postDate).maybeSingle();
    if (existing?.status === 'published' && !body.republish) return jsonResponse({ ok: true, skipped: 'already published', post_date: postDate });

    const { spec, slides } = await buildSpec(db);
    const caption = buildCaption(spec);
    if (body.dry_run) return jsonResponse({ post_date: postDate, slides, caption, spec });

    await db.from('ig_posts').upsert({ post_date: postDate, scan_date: spec.scan_date, spec, caption, slides, status: 'prepared', error: null, updated_at: new Date().toISOString() });

    // Render through Vercel and keep the JPEGs in Storage (Instagram fetches them from there)
    const urls: string[] = [];
    for (let n = 1; n <= slides; n++) {
      const r = await fetch(`${SITE}/api/ig-slide?date=${postDate}&n=${n}&v=${Date.now()}`);
      if (!r.ok) throw new Error(`slide ${n}: ${r.status}`);
      const path = `${postDate}/${n}.jpg`;
      const { error } = await db.storage.from('ig-posts').upload(path, new Uint8Array(await r.arrayBuffer()), { contentType: 'image/jpeg', upsert: true });
      if (error) throw new Error(`upload ${n}: ${error.message}`);
      urls.push(`${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/ig-posts/${path}?v=${Date.now()}`);
    }
    await db.from('ig_posts').update({ status: 'rendered', updated_at: new Date().toISOString() }).eq('post_date', postDate);

    const userId = Deno.env.get('IG_USER_ID');
    const token = body.prepare_only || !userId ? null : await igToken(db);
    if (!token || !userId) return jsonResponse({ ok: true, post_date: postDate, status: 'rendered', slides, images: urls, note: 'not published (no Instagram token or prepare_only)' });

    const res = await publish(urls, caption, token, userId);
    await db.from('ig_posts').update({ status: 'published', media_id: res.media_id, permalink: res.permalink, updated_at: new Date().toISOString() }).eq('post_date', postDate);
    return jsonResponse({ ok: true, post_date: postDate, status: 'published', ...res });
  } catch (e) {
    const msg = (e as Error).message;
    console.error('[instagram-daily]', msg);
    await db.from('ig_posts').update({ status: 'failed', error: msg.slice(0, 500), updated_at: new Date().toISOString() }).eq('post_date', postDate);
    return jsonResponse({ error: msg }, 500);
  }
});
