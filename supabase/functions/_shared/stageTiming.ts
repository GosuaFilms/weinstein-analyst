// Weinstein's current practice (TraderLion interview, 9 Nov 2026) as INFORMATION:
//   1. the 50-day average (here the 10-week one) as an early warning,
//   2. how old the Stage 2 is (2A early … 2B late),
//   3. buying in two halves: the breakout and the pullback that holds.
// None of this changes a stage, a signal, a stop or the track record. In our own
// simulation (S&P 500 2014-18, NASDAQ 2019-23, FTSE 2001-23) selling on the 50-day
// loss was worse in two of three markets, and the age of a Stage 2 predicted nothing.
// Pure module without Deno imports: the web app imports it too.

export interface WeeklyLine { t: number[]; c: number[]; ma: (number | null)[] }

export interface Ma10Warning {
  kind: 'lost' | 'rejected';
  ma: number;        // 10-week average at the last completed week
  weeks: number;     // completed weeks closed below it, in a row
  since: number;     // unix seconds of the week it was lost
  distPct: number;   // last completed close vs the average (negative)
}

export type Phase = 'early' | 'mid' | 'late';
export interface Stage2Age { phase: Phase; weeks: number; atLeast: boolean }

export const EARLY_WEEKS = 13;     // our cut-offs: Weinstein gives no numbers
export const LATE_WEEKS = 39;
const GAP_WEEKS = 4;               // a short pullback does not restart the count
const SLOPE_WEEKS = 5, SLOPE_PCT = 0.5;  // same rule as the stage classifier

/** Is the last weekly candle still open on that scan day? (daily scan, after the US close) */
export function weekOpenOn(scanDate: string, lastCandle: number): boolean {
  const d = new Date(`${scanDate}T00:00:00Z`);
  const day = d.getUTCDay();
  if (day === 0 || day >= 5) return false;
  const monday = d.getTime() / 1000 - (day - 1) * 86400;
  return lastCandle >= monday - 86400;
}

/** Early warning: weekly closes below the 10-week average (≈ 50 sessions). */
export function ma10Warning(line: WeeklyLine | null | undefined, weekInProgress: boolean): Ma10Warning | null {
  if (!line) return null;
  const c = weekInProgress ? line.c.slice(0, -1) : line.c;
  const n = c.length;
  if (n < 12) return null;
  const ma = (i: number) => { let s = 0; for (let j = i - 9; j <= i; j++) s += c[j]; return s / 10; };
  if (c[n - 1] >= ma(n - 1)) return null;
  let first = n - 1;
  while (first > 10 && c[first - 1] < ma(first - 1)) first--;
  if (c[first - 1] < ma(first - 1)) return null;   // below since before the history: not a loss we saw

  // Rejected: it moved at least 3 % away, came back to within 2 % and closed lower again
  let away = false, near = -1;
  for (let i = first; i < n - 1; i++) {
    const gap = c[i] / ma(i) - 1;
    if (gap <= -0.03) away = true;
    else if (away && gap >= -0.02) near = c[i];
  }
  const m = ma(n - 1);
  return {
    kind: near > 0 && c[n - 1] < near ? 'rejected' : 'lost',
    ma: m, weeks: n - first, since: line.t[first], distPct: (c[n - 1] / m - 1) * 100,
  };
}

/** Weeks since the current Stage 2 began. null when the stock is not in Stage 2. */
export function stage2Age(line: WeeklyLine | null | undefined, stage: string | null | undefined): Stage2Age | null {
  if (!line || stage !== 'STAGE_2') return null;
  const { c, ma } = line, n = c.length;
  const s2 = (i: number): boolean | null => {
    const m = ma[i], p = ma[i - SLOPE_WEEKS];
    if (m == null || p == null || p <= 0) return null;
    return c[i] > m && (m / p - 1) * 100 > SLOPE_PCT;
  };
  let first = n - 1, gap = 0, i = n - 2, cut = false;
  for (; i >= SLOPE_WEEKS; i--) {
    const v = s2(i);
    if (v === null) { cut = true; break; }
    if (v) { first = i; gap = 0; } else if (++gap > GAP_WEEKS) break;
  }
  const atLeast = (cut || i < SLOPE_WEEKS) && gap <= GAP_WEEKS;   // it began before the history we have
  const weeks = n - first;
  if (atLeast && weeks <= LATE_WEEKS) return null;                 // too little history to tell
  return { phase: weeks <= EARLY_WEEKS ? 'early' : weeks > LATE_WEEKS ? 'late' : 'mid', weeks, atLeast };
}

export interface EntryPlanInput {
  price: number; resistance: number | null; stage: string | null;
  extended: boolean; benchmarkStage: string | null; benchmarkName: string | null;
}
export interface EntryPlan { first: string; second: string; cancel: string; note: string | null }

/** Weinstein's two halves, with the levels the app already uses. null outside Stages 1 and 2. */
export function entryPlan(i: EntryPlanInput, es: boolean): EntryPlan | null {
  if (i.resistance == null || (i.stage !== 'STAGE_1' && i.stage !== 'STAGE_2')) return null;
  const f = (v: number) => v.toFixed(2);   // same format as the other levels of the analysis
  const r = f(i.resistance), trigger = f(i.resistance * 1.01), fail = f(i.resistance * 0.98);
  const broken = i.price > i.resistance;
  const first = broken
    ? (es ? `La ruptura de ${r} ya ha pasado: no persigas el precio.` : `The ${r} breakout is behind: do not chase the price.`)
    : (es ? `Al cerrar la semana por encima de ${trigger}, con al menos el doble de su volumen medio.` : `On a weekly close above ${trigger}, with at least twice its average volume.`);
  const second = es
    ? `En el primer retroceso hacia ${r}, si aguanta y el volumen baja.`
    : `On the first pullback towards ${r}, if it holds on lower volume.`;
  const cancel = es
    ? `Si vuelve a cerrar por debajo de ${fail}, la ruptura ha fallado: Weinstein no añade y empieza a reducir.`
    : `If it closes back below ${fail}, the breakout has failed: Weinstein adds nothing and starts to reduce.`;
  const badMarket = i.benchmarkStage != null && i.benchmarkStage !== 'STAGE_2';   // same filter as the analysis
  const bench = i.benchmarkName ?? (es ? 'El mercado' : 'The market');
  const note = badMarket
    ? (es ? `${i.benchmarkName ? 'El ' : ''}${bench} no acompaña (Etapa ${i.benchmarkStage!.slice(-1)}): con este mercado el método no abre ninguna de las dos.` : `${bench} is in Stage ${i.benchmarkStage!.slice(-1)}: the method opens neither half in this market.`)
    : i.extended
    ? (es ? 'Ahora está extendido (más de un 15 % sobre su MM30): toca esperar.' : 'It is extended now (over 15% above its MM30): wait.')
    : null;
  return { first, second, cancel, note };
}

export const phaseLabel = (p: Phase, es: boolean): string => es
  ? { early: '2A · temprana', mid: '2 · en marcha', late: '2B · avanzada' }[p]
  : { early: '2A · early', mid: '2 · under way', late: '2B · late' }[p];

export function ageText(a: Stage2Age, es: boolean): string {
  const w = `${a.atLeast ? (es ? 'más de ' : 'over ') : ''}${a.weeks} ${es ? (a.weeks === 1 ? 'semana' : 'semanas') : (a.weeks === 1 ? 'week' : 'weeks')}`;
  // "The trend", not "Stage 2": the count bridges pauses that the daily stage history shows
  if (es) return `Esta tendencia alcista empezó hace ${w}. ${{
    early: 'Weinstein prefiere poner aquí el dinero nuevo.',
    mid: 'Ya no es el inicio, pero tampoco está avanzada.',
    late: 'Weinstein la mantiene si ya está dentro, pero para dinero nuevo busca valores que empiezan.',
  }[a.phase]}`;
  return `This uptrend began ${w} ago. ${{
    early: 'This is where Weinstein prefers to put new money.',
    mid: 'No longer the start, not late either.',
    late: 'Weinstein holds it if already in, but looks for younger trends for new money.',
  }[a.phase]}`;
}

export function warningTitle(w: Ma10Warning, es: boolean): string {
  return w.kind === 'rejected'
    ? (es ? 'Ha rebotado y ha fallado en su media de 50 sesiones' : 'Rally failed at its 50-day average')
    : (es ? 'Ha perdido su media de 50 sesiones' : 'Lost its 50-day average');
}

export function warningText(w: Ma10Warning, es: boolean): string {
  const d = Math.abs(w.distPct).toFixed(1);
  const wk = es ? `${w.weeks} ${w.weeks === 1 ? 'semana' : 'semanas'}` : `${w.weeks} ${w.weeks === 1 ? 'week' : 'weeks'}`;
  return es
    ? `Lleva ${wk} cerrando por debajo de su media de 10 semanas (≈50 sesiones); en el último cierre semanal, un ${d.replace('.', ',')} %. Es un aviso para vigilar, no una señal de venta: manda tu stop.`
    : `${wk} closing below its 10-week average (≈50 sessions); by ${d}% at the last weekly close. A warning to watch, not a sell signal: your stop rules.`;
}
