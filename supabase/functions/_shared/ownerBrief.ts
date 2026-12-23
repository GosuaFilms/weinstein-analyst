// Owner's morning brief (2026-12-23): one private Telegram message that joins
// what the apps found overnight and warns when one of them has stopped
// updating. Pure text building here, so it can be checked without the network.

export interface BriefInput {
  today: string;                                   // YYYY-MM-DD (UTC) the message is sent
  risk: { name: string; refuge: boolean }[];       // latest risk_gauge rows
  weakRatios?: string[];                           // early-warning ratios reading 'weak' (Spanish names)
  riskDate: string | null;
  breadth: { pctAbove: number | null; pctStage2: number | null; scanDate: string } | null;
  scanDate: string | null;                         // latest stage2_snapshots date
  sectorDate: string | null;
  breakouts: { symbol: string; name: string }[];   // detected on scanDate
  entries: { symbol: string; name: string }[];     // track record entries opened on scanDate
  exits: { symbol: string; name: string; reason: string | null }[];
  portfolio: { open: number; closed: number } | null;
  dipPeakDate: string | null;                      // last session published by Dip & Peak; null = could not be read
}

/** Weekdays strictly between `from` and `to` plus `to` itself (0 when to <= from). Holidays are not known. */
export function weekdaysBehind(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  while (d.getTime() < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const list = (xs: { symbol: string; name: string }[], max = 6) =>
  xs.slice(0, max).map((x) => esc(x.symbol)).join(', ') + (xs.length > max ? ` y ${xs.length - max} más` : '');

/** Warnings about apps that have not updated. Empty when everything is on time. */
export function healthWarnings(i: BriefInput): string[] {
  const w: string[] = [];
  // Alpha Stage scans every weekday night, so on a weekday morning its last scan is yesterday's (1 weekday behind).
  const late = (label: string, date: string | null, tolerance: number) => {
    if (!date) { w.push(`${label}: sin datos.`); return; }
    const behind = weekdaysBehind(date, i.today);
    if (behind > tolerance) w.push(`${label}: último dato del ${dmy(date)} (${behind} días hábiles).`);
  };
  late('Alpha Stage · escáner', i.scanDate, 1);
  late('Alpha Stage · sectores', i.sectorDate, 1);
  late('Alpha Stage · termómetro de riesgo', i.riskDate, 1);
  // Dip & Peak follows the US calendar: one extra day of margin for market holidays.
  if (i.dipPeakDate === null) w.push('Dip &amp; Peak: no se ha podido leer su estado.');
  else late('Dip &amp; Peak', i.dipPeakDate, 2);
  return w;
}

export function buildOwnerBrief(i: BriefInput): string {
  const out: string[] = [`<b>Buenos días · ${dmy(i.today)}</b>`];

  const warnings = healthWarnings(i);
  out.push(warnings.length
    ? `\n⚠️ <b>Revisar</b>\n${warnings.map((x) => `• ${x}`).join('\n')}`
    : '\n✅ Todas las apps se actualizaron a su hora.');

  out.push('');
  if (i.risk.length >= 3) {
    const up = i.risk.filter((r) => r.refuge);
    const title = up.length <= 1 ? 'Apetito por el riesgo' : up.length === 2 ? 'Señales mixtas' : 'El dinero busca refugio';
    out.push(`<b>Riesgo:</b> ${title}${up.length ? ` (suben: ${up.map((r) => esc(r.name.toLowerCase())).join(', ')})` : ''}.`);
  }
  if (i.weakRatios?.length) out.push(`<b>Alerta temprana:</b> ${i.weakRatios.map((n) => esc(n.toLowerCase())).join(' y ')} en deterioro.`);
  if (i.breadth) {
    const a = i.breadth.pctAbove, s = i.breadth.pctStage2;
    out.push(`<b>Mercado:</b> ${a != null ? `${Math.round(a)} %` : '—'} de valores sobre su MM30, ${s != null ? `${Math.round(s)} %` : '—'} en Etapa 2.`);
  }

  out.push(`\n<b>Alpha Stage${i.scanDate ? ` · cierre del ${dmy(i.scanDate)}` : ''}</b>`);
  out.push(i.breakouts.length ? `• Rupturas de base: ${list(i.breakouts)}` : '• Sin rupturas de base nuevas.');
  if (i.entries.length) out.push(`• Entradas del registro: ${list(i.entries)}`);
  if (i.exits.length) out.push(`• Salidas del registro: ${list(i.exits)}`);
  if (i.portfolio) out.push(`• Tu cartera: ${i.portfolio.open} abiertas, ${i.portfolio.closed} en el diario.`);

  if (i.dipPeakDate) out.push(`\n<b>Dip &amp; Peak:</b> datos del ${dmy(i.dipPeakDate)}. Su resumen llega aparte por Telegram.`);
  out.push('\n<i>FARO 25 vive en tu Mac y no aparece aquí: si falla, te avisa el propio Mac.</i>');
  return out.join('\n');
}
