// What an automatic signal was showing (written by the scan, see breakouts.ts in the
// edge functions). Being in Stage 2 is a trend; Weinstein's buy point is the breakout
// above the base with at least twice the usual volume.
export type SignalType = 'breakout_volume' | 'breakout' | 'stage2';

export const SIGNAL_TYPES: SignalType[] = ['breakout_volume', 'breakout', 'stage2'];

export const SIGNAL_TYPE: Record<SignalType, { label: string; hint: string; cls: string }> = {
  breakout_volume: {
    label: 'Ruptura con volumen',
    hint: 'Precio por encima del techo de su base y volumen semanal de 2× su media o más: el punto de compra de Weinstein',
    cls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400',
  },
  breakout: {
    label: 'Sobre su base, sin volumen',
    hint: 'Precio por encima del techo de su base, pero con menos de 2× su volumen medio',
    cls: 'bg-amber-500/10 border-amber-500/30 text-amber-400',
  },
  stage2: {
    label: 'Solo Etapa 2',
    hint: 'En tendencia alcista, pero sin superar el techo de su base: no es un punto de compra de Weinstein',
    cls: 'border-white/10 text-slate-400',
  },
};
