import type { Ma10Warning, Stage2Age, EntryPlan } from '../supabase/functions/_shared/stageTiming';


export enum Language {
  ES = 'es',
  EN = 'en'
}

export enum MarketStage {
  STAGE_1 = 'Etapa 1: Fase de Base (Lateralización)',
  STAGE_2 = 'Etapa 2: Fase de Avance (Tendencia Alcista)',
  STAGE_3 = 'Etapa 3: Fase de Cúspide (Distribución)',
  STAGE_4 = 'Etapa 4: Fase de Declive (Tendencia Bajista)',
}

export enum Verdict {
  BUY = 'Compra',
  WAIT = 'Espera',
  SELL = 'Venta',
  CLOSE = 'Cierre de posición',
}

// Values MUST match the DB CHECK constraint in migrations/0001_initial_schema.sql.
export enum AlertCondition {
  PRICE_CROSS_SMA30_UP = 'PRICE_CROSS_SMA30_UP',
  PRICE_CROSS_SMA30_DOWN = 'PRICE_CROSS_SMA30_DOWN',
  VOLUME_SURGE = 'VOLUME_SURGE',
  RESISTANCE_BREAKOUT = 'RESISTANCE_BREAKOUT',
  SUPPORT_BREAKDOWN = 'SUPPORT_BREAKDOWN',
}

export const ALERT_CONDITION_LABELS: Record<AlertCondition, string> = {
  [AlertCondition.PRICE_CROSS_SMA30_UP]: 'Precio cruza al alza MM30',
  [AlertCondition.PRICE_CROSS_SMA30_DOWN]: 'Precio cruza a la baja MM30',
  [AlertCondition.VOLUME_SURGE]: 'Explosión de volumen (≥2×)',
  [AlertCondition.RESISTANCE_BREAKOUT]: 'Ruptura de Resistencia',
  [AlertCondition.SUPPORT_BREAKDOWN]: 'Ruptura de Soporte',
};

export interface Settings {
  smaPeriod: number;
  volumeMultiplier: number;
  language: Language;
}

export interface User {
  id: string;
  name: string;
  email: string;
  joinedDate: number;
  avatarColor: string;
}

export interface TechnicalSnapshotSummary {
  sma10Weekly?: number | null;
  sma30Weekly?: number | null;
  sma40Weekly?: number | null;
  sma10WeeklyTrend?: string | null;
  sma30Trend?: string | null;
  sma40WeeklyTrend?: string | null;
  multiMaAlignment?: 'bullish' | 'partial' | 'neutral' | 'bearish' | null;
  atr14Weekly?: number | null;
  atr14WeeklyPct?: number | null;
  volumeDryUp?: boolean | null;
  distanceFromSMA30Pct?: number | null;
  extendedStage2?: boolean;
  benchmarkStage?: string | null;
  benchmarkName?: string | null;
  mansfieldRS?: number | null;
  volumeRatio?: number | null;
  currentPrice?: number;
  currency?: string;
  suggestedStopLoss?: number | null;
  stopLossRiskPct?: number | null;
  recentSwingLow?: number | null;
  weekly52High?: number | null;
  weekly52Low?: number | null;
  baseResistance?: number | null;
  entryLevel?: number | null;
  entryBasis?: 'breakout' | 'pullback' | null;
  marketOpen?: boolean | null;
}

export interface AnalysisResult {
  companyName?: string;
  tickerSymbol?: string;
  currentPrice: string;
  priceTimestamp?: string; // time of the price, already formatted in Madrid time
  marketOpen?: boolean | null;
  // Weinstein's sector filter: the stock's sector ETF and its latest ranking
  sector?: { etf: string; region: 'US' | 'EU'; name_es: string; name_en: string; stage: string; rank: number; of: number; rs: number | null; scan_date: string } | null;
  // Weinstein's current practice, as information (supabase/functions/_shared/stageTiming.ts)
  ma10Warning?: Ma10Warning | null;
  stage2Age?: Stage2Age | null;
  entryPlan?: EntryPlan | null;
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
  groundingSources?: Array<{ title: string; uri: string }>;
  technicalSnapshot?: TechnicalSnapshotSummary;
  // Server-side copy of this result (ai_results), needed to share it as /a/<id>
  resultId?: string;
}

export interface OperationAnalysisResult {
  companyName?: string;
  tickerSymbol?: string;
  currentPrice: string;
  priceTimestamp?: string;
  purchasePrice: string;
  purchaseDate: string;
  shares: number;
  profitPercentage: string;
  profitAmount: string;
  stage: string;
  verdict: string;
  verdictType: 'BUY' | 'SELL' | 'WAIT' | 'CLOSE';
  suggestedStrategy: string;
  technicalAnalysis: string;
}

export interface SavedAnalysis {
  id: string;
  timestamp: number;
  label: string;
  result: AnalysisResult;
  previewUrls?: string[];
}

export interface Alert {
  id: string;
  ticker: string;
  condition: AlertCondition;
  status: 'active' | 'triggered' | 'paused';
  createdAt: number;
  lastChecked?: number;
  triggeredAt?: number;
  triggerMessage?: string;
  referenceLevel?: number;
}

export interface AnalysisState {
  isAnalyzing: boolean;
  result: AnalysisResult | null;
  error: string | null;
}

export interface ChatMessage {
  role: 'user' | 'model';
  parts: { text: string }[];
}
