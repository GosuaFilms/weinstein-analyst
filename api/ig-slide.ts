// GET /api/ig-slide?date=YYYY-MM-DD&n=1 → one JPEG slide (1080×1350) of the daily
// Instagram carousel. The content comes from ig_posts.spec, written each morning
// by the instagram-daily function from the night scan; this only draws it.
// Instagram only accepts JPEG, so the PNG from @vercel/og is converted with sharp.

import { ImageResponse } from '@vercel/og';
import sharp from 'sharp';

// ── Spec (kept in sync with supabase/functions/instagram-daily) ─────────────
interface Row { symbol: string; name: string | null; label?: string; rs: number | null; extra?: string }
interface Featured {
  symbol: string; name: string | null; stage: string; price: number | null; currency: string | null;
  dist: number | null; rs: number | null; stop: number | null; stop_risk: number | null; entry?: number | null; reason: string;
  chart: { c: number[]; ma: (number | null)[] } | null;
}
export interface Spec {
  scan_date: string;
  breadth: { stage2: number | null; above: number | null; d4: number | null; title: string; tone: 'good' | 'mid' | 'bad';
    indices: { label: string; stage2: number | null }[] };
  entries: Row[]; entries_kind: 'new' | 'strongest';
  breakouts: Row[];
  featured: Featured | null;
  sectors: { us: string[]; eu: string[] };
}

export function slideKinds(spec: Spec): string[] {
  return ['cover', 'entries', ...(spec.breakouts.length ? ['breakouts'] : []), ...(spec.featured ? ['featured'] : []), 'cta'];
}

// ── Tiny element helper (satori takes React-like objects; no JSX needed) ────
type El = { type: string; key?: string; props: Record<string, unknown> };
type Child = El | string | null | false | undefined;
function h(type: string, style: Record<string, unknown>, ...children: Child[]): El {
  const kids = children.filter((c) => c !== null && c !== false && c !== undefined) as (El | string)[];
  return { type, props: { style: { display: 'flex', ...style }, children: kids.length === 1 ? kids[0] : kids } };
}

const C = { bg: '#080e1a', card: '#111a2c', line: '#1e293b', text: '#e2e8f0', dim: '#94a3b8', mute: '#64748b', amber: '#f59e0b', green: '#34d399', red: '#f87171', blue: '#93c5fd' };
const STAGE: Record<string, [string, string]> = { STAGE_1: ['Etapa 1', '#cbd5e1'], STAGE_2: ['Etapa 2', C.green], STAGE_3: ['Etapa 3', '#fbbf24'], STAGE_4: ['Etapa 4', C.red] };
const fmtNum = (v: number | null | undefined, d = 1) => (v == null ? '—' : v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmtNum(v, d)}`);
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function frame(n: number, total: number, ...body: Child[]): El {
  return h('div', { width: 1080, height: 1350, background: C.bg, flexDirection: 'column', padding: '72px 72px 56px', fontFamily: 'Inter', color: C.text },
    h('div', { justifyContent: 'space-between', alignItems: 'center' },
      h('div', { alignItems: 'center', gap: 18 },
        h('div', { width: 64, height: 64, borderRadius: 16, background: C.amber, alignItems: 'center', justifyContent: 'center', fontSize: 38, fontWeight: 900, color: C.bg }, 'A'),
        h('div', { flexDirection: 'column' },
          h('div', { fontSize: 30, fontWeight: 900, letterSpacing: 1 }, 'ALPHA STAGE'),
          h('div', { fontSize: 18, fontWeight: 700, color: C.amber, letterSpacing: 4 }, 'MÉTODO WEINSTEIN'))),
      h('div', { fontSize: 24, color: C.mute, fontWeight: 700 }, `${n}/${total}`)),
    h('div', { flexDirection: 'column', flexGrow: 1, marginTop: 56 }, ...body),
    h('div', { justifyContent: 'space-between', color: C.mute, fontSize: 22, borderTop: `2px solid ${C.line}`, paddingTop: 24 },
      h('div', {}, 'Contenido educativo · no es una recomendación'),
      h('div', { color: C.amber, fontWeight: 700 }, 'alphastage.finance')));
}

function rowList(rows: Row[]): El {
  return h('div', { flexDirection: 'column', gap: 14 },
    ...rows.map((r) => h('div', { background: C.card, borderRadius: 20, padding: '22px 28px', justifyContent: 'space-between', alignItems: 'center' },
      h('div', { flexDirection: 'column', maxWidth: 640 },
        h('div', { fontSize: 38, fontWeight: 900, color: '#fff' }, r.symbol),
        h('div', { fontSize: 24, color: C.dim }, `${(r.name ?? '').slice(0, 38)}${r.label ? ` · ${r.label}` : ''}`)),
      h('div', { flexDirection: 'column', alignItems: 'flex-end' },
        h('div', { fontSize: 30, fontWeight: 900, color: (r.rs ?? 0) >= 0 ? C.green : C.red }, `FR ${signed(r.rs)}`),
        r.extra ? h('div', { fontSize: 22, color: C.mute }, r.extra) : null))));
}

function chartSvg(chart: NonNullable<Featured['chart']>): El {
  const W = 936, H = 360, pad = 8;
  const vals = [...chart.c, ...chart.ma.filter((v): v is number => v != null)];
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const x = (i: number) => pad + (i / (chart.c.length - 1)) * (W - 2 * pad);
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - 2 * pad);
  const path = (arr: (number | null)[]) => arr.reduce<string>((acc, v, i) => (v == null ? acc : `${acc}${acc && arr[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`), '');
  return {
    type: 'svg',
    props: {
      width: W, height: H, viewBox: `0 0 ${W} ${H}`,
      children: [
        { type: 'path', props: { d: path(chart.ma), fill: 'none', stroke: C.amber, strokeWidth: 5, strokeDasharray: '14 10' } },
        { type: 'path', props: { d: path(chart.c), fill: 'none', stroke: '#f8fafc', strokeWidth: 5 } },
      ],
    },
  };
}

function render(spec: Spec, kind: string, n: number, total: number): El {
  const b = spec.breadth;
  const toneColor = b.tone === 'good' ? C.green : b.tone === 'bad' ? C.red : '#fbbf24';
  switch (kind) {
    case 'cover':
      return frame(n, total,
        h('div', { fontSize: 30, color: C.amber, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 3 }, `Cierre del ${longDate(spec.scan_date)}`),
        h('div', { fontSize: 96, fontWeight: 900, lineHeight: 1.05, marginTop: 20, color: '#fff' }, '¿Qué está en Etapa 2 hoy?'),
        h('div', { marginTop: 56, background: C.card, borderRadius: 28, padding: 40, flexDirection: 'column' },
          h('div', { fontSize: 26, color: C.dim, fontWeight: 700 }, 'TERMÓMETRO DEL MERCADO'),
          h('div', { alignItems: 'flex-end', gap: 20, marginTop: 12 },
            h('div', { fontSize: 120, fontWeight: 900, color: C.green, lineHeight: 1 }, `${fmtNum(b.stage2, 0)} %`),
            h('div', { fontSize: 30, color: C.dim, marginBottom: 14 }, 'de los valores en Etapa 2')),
          h('div', { fontSize: 40, fontWeight: 900, color: toneColor, marginTop: 18 }, b.title),
          h('div', { fontSize: 26, color: C.mute, marginTop: 6 }, `${fmtNum(b.above, 0)} % sobre su MM30 · ${b.d4 == null ? '' : `${signed(b.d4, 0)} pts en 4 semanas`}`)),
        h('div', { flexWrap: 'wrap', gap: 14, marginTop: 28 },
          ...b.indices.map((i) => h('div', { background: C.card, borderRadius: 16, padding: '14px 22px', fontSize: 26, gap: 12 },
            h('div', { color: C.dim }, i.label), h('div', { color: '#fff', fontWeight: 900 }, `${fmtNum(i.stage2, 0)} %`)))));
    case 'entries':
      return frame(n, total,
        h('div', { fontSize: 64, fontWeight: 900, color: '#fff' }, spec.entries_kind === 'new' ? 'Entran en Etapa 2' : 'Los más fuertes en Etapa 2'),
        h('div', { fontSize: 28, color: C.dim, marginTop: 10, marginBottom: 36 }, spec.entries_kind === 'new'
          ? 'Precio sobre una MM30 semanal que sube. Ordenados por fuerza relativa.'
          : 'Hoy no hay entradas nuevas. Estos son los de mayor fuerza relativa sin estar extendidos.'),
        rowList(spec.entries));
    case 'breakouts': {
      // 'sale de su base' = out of a Stage 1 base; 'nuevo máximo' = continuation inside Stage 2
      const bases = spec.breakouts.filter((r) => r.label === 'sale de su base').length;
      const title = bases === spec.breakouts.length ? 'Rupturas de base' : bases === 0 ? 'Nuevos máximos en Etapa 2' : 'Rupturas';
      const sub = bases === 0
        ? 'Superan la resistencia de su consolidación con la MM30 subiendo: la compra de continuación de Weinstein. Se confirman con el cierre del viernes y volumen de 2× o más.'
        : 'Superan la resistencia de su base con la MM30 sin bajar. Se confirman con el cierre del viernes y volumen de 2× o más.';
      return frame(n, total,
        h('div', { fontSize: 64, fontWeight: 900, color: '#fff' }, title),
        h('div', { fontSize: 28, color: C.dim, marginTop: 10, marginBottom: 36 }, sub),
        rowList(spec.breakouts));
    }
    case 'featured': {
      const f = spec.featured!;
      const [stLabel, stColor] = STAGE[f.stage] ?? ['', C.text];
      return frame(n, total,
        h('div', { fontSize: 28, color: C.amber, fontWeight: 700, letterSpacing: 3 }, 'EL VALOR DEL DÍA'),
        h('div', { alignItems: 'baseline', gap: 20, marginTop: 12 },
          h('div', { fontSize: 88, fontWeight: 900, color: '#fff' }, f.symbol),
          h('div', { fontSize: 34, fontWeight: 900, color: stColor }, stLabel)),
        h('div', { fontSize: 30, color: C.dim }, (f.name ?? '').slice(0, 44)),
        f.chart ? h('div', { marginTop: 36, background: C.card, borderRadius: 28, padding: 0, justifyContent: 'center', paddingTop: 20, paddingBottom: 20 }, chartSvg(f.chart)) : null,
        h('div', { gap: 18, fontSize: 24, color: C.dim, marginTop: 14 },
          h('div', {}, '— cierre semanal'), h('div', { color: C.amber }, '- - MM30')),
        h('div', { gap: 16, marginTop: 28 },
          ...[['Sobre MM30', `${signed(f.dist)} %`], ['Fuerza rel.', signed(f.rs)], ['Stop técnico', fmtNum(f.stop, 2)]].map(([k, v]) =>
            h('div', { flexDirection: 'column', background: C.card, borderRadius: 18, padding: '18px 24px', flexGrow: 1 },
              h('div', { fontSize: 22, color: C.mute, fontWeight: 700 }, k), h('div', { fontSize: 34, fontWeight: 900, color: '#fff' }, v)))),
        f.stop != null && f.stop_risk != null
          ? h('div', { fontSize: 26, color: C.text, fontWeight: 700, marginTop: 20 }, `Riesgo hasta el stop: ${fmtNum(f.stop_risk, 0)} % ${f.entry != null ? `entrando en ${fmtNum(f.entry, 2)}` : 'desde el precio de cierre'}`)
          : null,
        h('div', { fontSize: 26, color: C.dim, marginTop: 14 }, f.reason));
    }
    default:
      return frame(n, total,
        h('div', { fontSize: 76, fontWeight: 900, lineHeight: 1.1, color: '#fff' }, 'La lista completa, gratis'),
        h('div', { fontSize: 34, color: C.dim, marginTop: 28, lineHeight: 1.4 }, 'Todos los valores en Etapa 2 del IBEX 35, S&P 100, NASDAQ, DAX, CAC 40, FTSE 100 y Euro Stoxx 50, con su ficha diaria.'),
        h('div', { marginTop: 48, flexDirection: 'column', gap: 18, fontSize: 34 },
          ...['1 · Compra solo en Etapa 2', '2 · Primero el mercado, luego el sector, luego el valor', '3 · Siempre con stop bajo el soporte'].map((t) => h('div', { color: '#fff', fontWeight: 700 }, t))),
        h('div', { marginTop: 56, background: C.amber, borderRadius: 24, padding: '30px 36px', fontSize: 40, fontWeight: 900, color: C.bg, justifyContent: 'center' }, 'Enlace en la bio → alphastage.finance'),
        spec.sectors.us.length || spec.sectors.eu.length
          ? h('div', { fontSize: 26, color: C.mute, marginTop: 36 }, `Sectores líderes · EE. UU.: ${spec.sectors.us.join(', ') || '—'} · Europa: ${spec.sectors.eu.join(', ') || '—'}`)
          : null);
  }
}

let fonts: { name: string; data: ArrayBuffer; weight: 400 | 700 | 900; style: 'normal' }[] | null = null;
async function loadFonts() {
  if (fonts) return fonts;
  const get = async (w: 400 | 700 | 900) => ({
    name: 'Inter', weight: w, style: 'normal' as const,
    data: await (await fetch(`https://cdn.jsdelivr.net/npm/@fontsource/inter@5.0.18/files/inter-latin-${w}-normal.woff`)).arrayBuffer(),
  });
  fonts = await Promise.all([get(400), get(700), get(900)]);
  return fonts;
}

export async function renderSlide(spec: Spec, n: number): Promise<Buffer> {
  const kinds = slideKinds(spec);
  const kind = kinds[n - 1];
  if (!kind) throw new Error('no such slide');
  // deno-lint-ignore no-explicit-any
  const img = new ImageResponse(render(spec, kind, n, kinds.length) as any, { width: 1080, height: 1350, fonts: await loadFonts() });
  const png = Buffer.from(await img.arrayBuffer());
  return sharp(png).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const date = url.searchParams.get('date') ?? '';
  const n = Number(url.searchParams.get('n') ?? '1');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(n) || n < 1 || n > 10) return new Response('bad request', { status: 400 });
  const base = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!base || !key) return new Response('missing configuration', { status: 503 });
  try {
    const res = await fetch(`${base}/rest/v1/ig_posts?post_date=eq.${date}&select=spec&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const rows = (await res.json()) as { spec: Spec }[];
    if (!rows[0]) return new Response('not found', { status: 404 });
    const jpg = await renderSlide(rows[0].spec, n);
    return new Response(new Uint8Array(jpg), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, s-maxage=86400' } });
  } catch (e) {
    console.error('[ig-slide]', (e as Error).message);
    return new Response('render failed', { status: 500 });
  }
}
