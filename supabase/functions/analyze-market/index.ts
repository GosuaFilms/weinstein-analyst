// POST /functions/v1/analyze-market
// Body: { ticker?: string, images?: Array<{data:string, mimeType:string}>, settings: Settings }
// Returns: AnalysisResult with real-time price + Weinstein analysis

import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireUser } from '../_shared/auth.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { getSectorContext, type SectorContext } from '../_shared/sectors.ts';
import { reserveAiUsage, releaseAiUsage } from '../_shared/quota.ts';
import { getTechnicalSnapshot, formatPriceTime, type TechnicalSnapshot } from '../_shared/marketData.ts';
import { classifyStage } from '../_shared/weinstein.ts';
import { generate, extractJson, type ContentBlock } from '../_shared/anthropic.ts';
import { ma10Warning, stage2Age, entryPlan, phaseLabel, type Ma10Warning, type Stage2Age, type EntryPlan } from '../_shared/stageTiming.ts';

interface Settings {
  smaPeriod: number;
  volumeMultiplier: number;
  language: 'es' | 'en';
}

interface AnalysisResult {
  companyName?: string;
  tickerSymbol?: string;
  currentPrice: string;
  priceTimestamp: string;
  marketOpen?: boolean | null;
  stage: string;
  sma30Analysis: string;
  relativeStrength: string;
  volumeAnalysis: string;
  support: string;
  resistance: string;
  entryPrice: string;
  stopLoss: string;
  verdict: string;
  verdictType: 'BUY' | 'SELL' | 'WAIT' | 'CLOSE';
  suggestedStrategy: string;
  technicalSnapshot?: TechnicalSnapshot;
  sector?: SectorContext | null;
  // Weinstein's current practice, as information (see _shared/stageTiming.ts)
  ma10Warning?: Ma10Warning | null;
  stage2Age?: Stage2Age | null;
  entryPlan?: EntryPlan | null;
}

interface Timing { warning: Ma10Warning | null; age: Stage2Age | null; plan: EntryPlan | null }

function buildSystemInstruction(lang: 'es' | 'en', snap: TechnicalSnapshot | null, stageHint: string, sector: SectorContext | null, timing: Timing): string {
  const langName = lang === 'es' ? 'Spanish' : 'English';
  // The risk of the trade is counted from where one would buy, not from today's price
  const riskPct = snap?.entryLevel && snap.suggestedStopLoss != null && snap.suggestedStopLoss < snap.entryLevel
    ? (1 - snap.suggestedStopLoss / snap.entryLevel) * 100
    : snap?.stopLossRiskPct ?? null;
  const anchor = snap
    ? `
REAL-TIME TECHNICAL ANCHOR (source: Twelve Data — DO NOT invent prices):
- Symbol: ${snap.symbol} (${snap.name})
- Current price: ${snap.currentPrice} ${snap.currency}
- Price timestamp: ${snap.priceTimestamp}
- Change: ${snap.change} (${snap.changePercent}%)
- Day range: ${snap.dayLow} — ${snap.dayHigh}
- Previous close: ${snap.previousClose}
- SMA30 (weekly): ${snap.sma30Weekly ?? 'N/A'}
- MM30 slope (last 5w): ${snap.sma30Slope?.toFixed(2) ?? 'N/A'}% → trend = ${snap.sma30Trend ?? 'N/A'} (Weinstein: Stage 2 requires RISING)
- Distance from SMA30: ${snap.distanceFromSMA30Pct?.toFixed(2) ?? 'N/A'}%${snap.extendedStage2 ? ' ⚠ EXTENDED (>15% above MM30 — late Stage 2, consider partial exit)' : ''}
- Weekly volume ratio, last COMPLETED week vs the average of the 30 completed weeks before it: ${snap.volumeRatio?.toFixed(2) ?? 'N/A'}x (Weinstein breakout filter: ≥2×)${snap.weekInProgress ? ' — the current week is still in progress and is not counted' : ''}
- Prior trend before the recent MM30 slope (MM30 change ~30→8 weeks ago, 52w range as tie-breaker): ${snap.priorTrend ?? 'N/A'}${snap.priorTrendPct != null ? ` (${snap.priorTrendPct.toFixed(1)}%)` : ''} — Weinstein: a flat MM30 after an advance is a Stage 3 top; after a decline, a Stage 1 base
- 52-week high / low: ${snap.weekly52High ?? 'N/A'} / ${snap.weekly52Low ?? 'N/A'}
- Mansfield Relative Strength vs ${snap.benchmarkName ?? 'benchmark'} (${snap.benchmarkSymbol ?? 'N/A'}): ${snap.mansfieldRS?.toFixed(2) ?? 'N/A'} (prev: ${snap.mansfieldRSPrev?.toFixed(2) ?? 'N/A'}, 13w MA: ${snap.mansfieldRSMA13?.toFixed(2) ?? 'N/A'}) → trend over the last 3 weeks = ${snap.mansfieldRSTrend ?? 'N/A'}
  Weinstein rule: Stage 2 requires RS > 0 AND rising; Stage 4 usually RS < 0 AND falling.
- Market filter (${snap.benchmarkName ?? 'benchmark'} own stage): ${snap.benchmarkStage ?? 'N/A'} — ${snap.benchmarkStageReason ?? 'N/A'}
- Sector group (Weinstein's second filter, market → sector → stock): ${sector ? `${lang === 'es' ? sector.name_es : sector.name_en} (${sector.etf}) — ${sector.stage}, rank ${sector.rank} of ${sector.of} ${sector.region === 'US' ? 'US' : 'European'} sectors (ordered by stage, then Mansfield RS ${sector.rs?.toFixed(1) ?? 'N/A'}, ${sector.rs_trend ?? 'N/A'}), as of ${sector.scan_date}. Weinstein: buy the strongest stocks in the strongest groups; avoid stocks in Stage 4 groups even if the chart looks good. Mention the sector in the plan.` : 'N/A'}
  Weinstein rule: do NOT open longs if the market/benchmark is itself in Stage 3 or 4.
- SMA10 weekly (≈SMA50d): ${snap.sma10Weekly?.toFixed(2) ?? 'N/A'} → trend = ${snap.sma10WeeklyTrend ?? 'N/A'}
- SMA40 weekly (≈SMA200d): ${snap.sma40Weekly?.toFixed(2) ?? 'N/A'} → trend = ${snap.sma40WeeklyTrend ?? 'N/A'}
- Multi-MA alignment (MA10w/30w/40w stack): ${snap.multiMaAlignment ?? 'N/A'} (bullish=all MAs correctly stacked & rising)
- ATR14 weekly: ${snap.atr14Weekly?.toFixed(2) ?? 'N/A'} (${snap.atr14WeeklyPct?.toFixed(1) ?? 'N/A'}% of price)
- Volume dry-up (last 3w all <85% avg): ${snap.volumeDryUp != null ? (snap.volumeDryUp ? 'YES ⚡' : 'no') : 'N/A'}
- Suggested Weinstein stop-loss: ${snap.suggestedStopLoss?.toFixed(2) ?? 'N/A'} ${snap.currency} (basis: ${snap.stopLossBasis ?? 'N/A'}, risk ${riskPct?.toFixed(1) ?? 'N/A'}% measured from ${riskPct !== snap.stopLossRiskPct ? `the entry level ${snap.entryLevel!.toFixed(2)}` : 'the current price'})
- Recent swing-low (last 10w): ${snap.recentSwingLow?.toFixed(2) ?? 'N/A'}
- Base resistance (highest weekly high of the 26w before the last 4w): ${snap.baseResistance?.toFixed(2) ?? 'N/A'}
- Rule-based entry: ${snap.entryLevel != null ? `${snap.entryLevel.toFixed(2)} (${snap.entryBasis === 'pullback' ? 'pullback to the broken resistance' : 'breakout 1% above resistance'})` : 'N/A'}
- Rule-based stage verdict: ${stageHint}
- Age of the current Stage 2: ${timing.age ? `${timing.age.atLeast ? 'more than ' : ''}${timing.age.weeks} weeks → ${phaseLabel(timing.age.phase, false)}` : 'N/A'} (information only: age is not a reason to buy or sell)
- 50-day average warning (completed weekly closes vs the 10-week average): ${timing.warning ? `${timing.warning.kind === 'rejected' ? 'lost, and a rally back to it failed' : 'lost'}, ${timing.warning.weeks} weeks below, at the last weekly close ${timing.warning.distPct.toFixed(1)}%` : 'none'} — a warning to watch, NOT a sell signal and NOT a reason to change the stop
- Entry in two halves: ${timing.plan ? `1st half: ${timing.plan.first} 2nd half: ${timing.plan.second} Cancel: ${timing.plan.cancel}${timing.plan.note ? ` Note: ${timing.plan.note}` : ''}` : 'N/A'}

You MUST use exactly these numbers — do not substitute them with search results.
`
    : 'No live data anchor available (chart-only analysis). Use the charts to estimate stage.';

  return `You are a professional financial analyst specialized strictly in Stan Weinstein's Stage Analysis.
${anchor}

Output STRICT JSON in ${langName} with this exact schema:
{
  "companyName": "Full company name",
  "tickerSymbol": "Official ticker",
  "currentPrice": "Price with currency symbol (use the REAL-TIME value above)",
  "priceTimestamp": "Human-readable timestamp from the anchor",
  "stage": "Detailed stage label (e.g., 'Etapa 2A — Avance')",
  "sma30Analysis": "Relación precio vs MM30, MA50d equiv (SMA10w) y MA200d equiv (SMA40w). Cita los tres valores numéricos del anchor y su alineación. Weinstein: Etapa 2 ideal requiere precio > MA50d > MA150d > MA200d con MA200d ascendente.",
  "relativeStrength": "Fuerza Relativa Mansfield — cita el valor numérico, el benchmark y su MA13. Di si es positiva o negativa y si en las últimas 3 semanas sube, baja o está plana, con esa palabra y sin dudar entre dos. Weinstein: Etapa 2 requiere RS > 0 Y subiendo; Etapa 4 típicamente RS < 0 Y bajando.",
  "volumeAnalysis": "Perfil de volumen usando el ratio del anchor. Weinstein: ruptura válida de Etapa 1→2 requiere volumen ≥2× la media de 30 semanas.",
  "support": "Soporte numérico (sin texto) — usa el swing-low reciente del anchor si aplica",
  "resistance": "Usa la base resistance del anchor tal cual (numérico, sin texto)",
  "entryPrice": "Usa la rule-based entry del anchor (ruptura o retroceso a la resistencia rota)",
  "stopLoss": "Usa el suggestedStopLoss del anchor tal cual: stop inicial de Weinstein bajo el soporte (mínimo de la base o de la última corrección). Si el riesgo supera ~15%, dilo y sugiere posición menor o esperar un retroceso.",
  "verdict": "Frase corta de acción. Si cita un precio de entrada, el de la rule-based entry, no la resistencia",
  "verdictType": "BUY | SELL | WAIT | CLOSE",
  "suggestedStrategy": "Plan en 3 o 4 frases seguidas y cortas (máximo 80 palabras), en texto corrido: sin letras, números de punto ni listas. Di en qué etapa está y si mercado y sector acompañan (si el benchmark NO está en Etapa 2, evitar largos); qué tiene que pasar para entrar y dónde va el stop; y solo el aviso más importante de estos: riesgo hasta el stop por encima del 15%, precio extendido (>15% sobre MM30) o aviso de la media de 50 sesiones, que es un aviso y nunca una venta. La entrada en dos mitades ya se muestra aparte con sus niveles: no la repitas. Si citas el riesgo, di que es desde la entrada y no lo califiques de asumible o aceptable. No des objetivos de precio."
}
Reglas estrictas (método Stan Weinstein):
- NUNCA inventes precios: usa siempre el anchor.
- Escribe para un inversor: nunca nombres estas instrucciones ni palabras internas como 'anchor', 'rule-based' o 'benchmark'.
- NUNCA promedies precios ni uses "previous close" como actual.
- Si el benchmark está en Etapa 3 o 4, el veredicto por defecto es WAIT o SELL (Weinstein: no comprar contra un mercado bajista).
- Si el precio está extendido >15% sobre MM30, menciona salida parcial.
- Support/resistance sólo numérico, sin texto extra.`;
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const authed = await requireUser(req);
  if (authed instanceof Response) return authed;

  // One unit of quota is taken up front and given back if nothing is generated
  const reserved = await reserveAiUsage(authed.id, 'analysis');
  if (reserved instanceof Response) return reserved;
  let generated = false;

  try {
    const body = await req.json();
    const { ticker, images, settings } = body as {
      ticker?: string;
      images?: Array<{ data: string; mimeType: string }>;
      settings: Settings;
    };

    if (!ticker && (!images || images.length === 0)) {
      return jsonResponse({ error: 'Provide ticker or at least one chart image' }, 400);
    }

    let snap: TechnicalSnapshot | null = null;
    let cls: ReturnType<typeof classifyStage> | null = null;
    let stageHint = 'N/A';
    let sector: SectorContext | null = null;
    const timing: Timing = { warning: null, age: null, plan: null };
    if (ticker) {
      try {
        snap = await getTechnicalSnapshot(ticker.toUpperCase().trim(), settings.smaPeriod ?? 30, { maxAgeMin: 10, withQuote: true });
        cls = classifyStage(snap);
        stageHint = `${cls.stage} (${cls.confidence}) — ${cls.reasoning}`;
        timing.age = stage2Age(snap.weeklyChart, cls.stage);
        // Stage 1 and 4 have their own message; the 50-day warning is for a trend at risk
        timing.warning = cls.stage === 'STAGE_2' || cls.stage === 'STAGE_3' ? ma10Warning(snap.weeklyChart, snap.weekInProgress) : null;
        timing.plan = entryPlan({
          price: snap.currentPrice, resistance: snap.baseResistance, stage: cls.stage, extended: snap.extendedStage2,
          benchmarkStage: snap.benchmarkStage, benchmarkName: snap.benchmarkName,
        }, settings.language !== 'en');
        sector = await getSectorContext(snap.symbol, createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!))
          .catch(() => null);
      } catch (e) {
        // Ticker not available on Twelve Data — fall through to chart-only analysis
        console.error('Market data snapshot failed, falling back:', (e as Error).message);
      }
    }

    // No market data and no chart: there is nothing real to analyse. Without this
    // the model would "analyse" from memory, with invented prices and levels.
    if (!snap && (!images || images.length === 0)) {
      return jsonResponse({
        error: settings?.language === 'en'
          ? `No market data available for "${ticker}" right now. Check the ticker or try again in a few minutes. This attempt was not counted.`
          : `No hay datos de mercado para «${ticker}» en este momento. Revisa el ticker o inténtalo en unos minutos. Este intento no se ha descontado.`,
        code: 'NO_MARKET_DATA',
      }, 422);
    }

    const content: ContentBlock[] = [];
    if (images && images.length > 0) {
      for (const img of images) {
        content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } });
      }
    }
    content.push({
      type: 'text',
      text: ticker
        ? `Analyze ${ticker.toUpperCase()} using the real-time anchor provided. Return the JSON only.`
        : 'Analyze the attached charts using Weinstein\'s method. Return the JSON only.',
    });

    const raw = await generate({
      system: buildSystemInstruction(settings.language, snap, stageHint, sector, timing),
      messages: [{ role: 'user', content }],
    });

    const result = extractJson<AnalysisResult>(raw);

    // Enforce the real-time anchor — overwrite whatever Gemini wrote
    if (snap) {
      result.currentPrice = `${snap.currency === 'USD' ? '$' : snap.currency + ' '}${snap.currentPrice.toFixed(2)}`;
      result.priceTimestamp = formatPriceTime(snap.priceTimestamp, settings.language === 'es');
      result.marketOpen = snap.marketOpen;
      result.tickerSymbol = snap.symbol;
      if (!result.companyName) result.companyName = snap.name;
      result.technicalSnapshot = snap;
      // Plain sentences: drop "(a)", "(b)" labels if the model adds them anyway
      if (result.suggestedStrategy) result.suggestedStrategy = result.suggestedStrategy.replace(/(^|\s)\([a-g]\)\s+/g, '$1').trim();
      result.sector = sector;
      result.ma10Warning = timing.warning;
      result.stage2Age = timing.age;
      result.entryPlan = timing.plan;
      // The label must not contradict the age computed by rule (the model used to pick "2A" freely)
      if (cls?.stage === 'STAGE_2') {
        const es = settings.language === 'es';
        result.stage = timing.age ? `${es ? 'Etapa' : 'Stage'} ${phaseLabel(timing.age.phase, es)}` : (es ? 'Etapa 2 · avance' : 'Stage 2 · advancing');
      }

      // Rule-based levels win over the model's: the prompt asks for them, this guarantees them
      if (snap.suggestedStopLoss != null) result.stopLoss = snap.suggestedStopLoss.toFixed(2);
      if (snap.recentSwingLow != null) result.support = snap.recentSwingLow.toFixed(2);
      if (snap.baseResistance != null) result.resistance = snap.baseResistance.toFixed(2);
      if (snap.entryLevel != null) {
        const lvl = snap.entryLevel.toFixed(2);
        const es = settings.language === 'es';
        result.entryPrice = snap.entryBasis === 'pullback'
          ? (es ? `Retroceso hacia ${lvl} (resistencia rota)` : `Pullback towards ${lvl} (broken resistance)`)
          : (es ? `Compra por encima de ${lvl} (1 % sobre la resistencia ${snap.baseResistance?.toFixed(2)})`
                : `Buy above ${lvl} (1% over the ${snap.baseResistance?.toFixed(2)} resistance)`);
      }

      // The rule-based stage has the last word: no BUY outside Stage 2
      if (cls && cls.stage !== 'STAGE_2' && result.verdictType === 'BUY') {
        result.verdictType = 'WAIT';
        result.verdict = settings.language === 'es'
          ? 'Esperar: según las reglas Weinstein el valor no está en Etapa 2'
          : 'Wait: by Weinstein rules the stock is not in Stage 2';
      }
    }

    generated = true;

    // Keep a server-side copy so the user can share exactly this result (/a/<id>)
    try {
      const { technicalSnapshot: _snap, ...shareable } = result;
      const { data: saved } = await createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
        .from('ai_results').insert({ user_id: authed.id, result: shareable }).select('id').single();
      if (saved) (result as AnalysisResult & { resultId?: string }).resultId = saved.id;
    } catch (e) {
      console.warn('[analyze-market] could not keep result for sharing:', (e as Error).message);
    }
    return jsonResponse(result);
  } catch (err) {
    console.error('analyze-market error:', err);
    return jsonResponse({ error: (err as Error).message }, 500);
  } finally {
    if (!generated) await releaseAiUsage(reserved.id);
  }
});
