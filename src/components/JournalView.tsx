import React, { useState } from 'react';
import type { PortfolioPosition } from '../hooks/usePortfolio';
import { tradeResult, journalStats, statsBySource, SOURCE_LABEL, EXIT_LABEL, type ClosedTrade, type TradeSource, type ExitReason, type JournalStats } from '../lib/journal';

// Trade journal: closed positions with their result, and the summary per idea
// source, so the user can see which source of ideas actually pays.

interface Props {
  closed: PortfolioPosition[];
  es: boolean;
  onReopen: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

const num = (n: number, d = 2) => n.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n: number, d = 2) => `${n > 0 ? '+' : ''}${num(n, d)}`;
const tone = (v: number) => (v > 0 ? 'text-emerald-600 dark:text-emerald-400' : v < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500');

function toTrade(p: PortfolioPosition): ClosedTrade {
  return {
    entryPrice: p.entryPrice, shares: p.shares, entryDate: p.entryDate,
    exitPrice: p.exitPrice as number, exitDate: p.exitDate as string,
    stopLoss: p.stopLoss, fees: p.fees, currency: p.currency, source: p.source,
  };
}

const money = (byCur: Record<string, number>) =>
  Object.entries(byCur).map(([c, v]) => `${signed(v)} ${c}`).join(' · ') || '—';

const Stat: React.FC<{ label: string; value: string; cls?: string; sub?: string }> = ({ label, value, cls, sub }) => (
  <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200 dark:border-slate-700">
    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{label}</p>
    <p className={`text-xl font-black ${cls ?? 'text-slate-900 dark:text-white'}`}>{value}</p>
    {sub && <p className="text-[11px] text-slate-500 mt-0.5">{sub}</p>}
  </div>
);

const JournalView: React.FC<Props> = ({ closed, es, onReopen, onRemove }) => {
  const [confirm, setConfirm] = useState<string | null>(null);
  const lang = es ? 'es' : 'en';

  if (closed.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <i className="fas fa-book-open text-5xl mb-4 text-slate-300 dark:text-slate-600"></i>
        <p className="font-bold text-slate-500">{es ? 'El diario está vacío' : 'The journal is empty'}</p>
        <p className="text-sm text-slate-400 mt-1 max-w-md">
          {es
            ? 'Cuando vendas, pulsa «Cerrar» en la posición y apunta el precio de salida. Aquí verás el resultado de cada operación y de cada origen de ideas.'
            : 'When you sell, press “Close” on the position and enter the exit price. You will see the result of each trade and of each idea source here.'}
        </p>
      </div>
    );
  }

  const trades = closed.map(toTrade);
  const all: JournalStats = journalStats(trades);
  const bySource = statsBySource(trades);
  const rows = [...closed].sort((a, b) => (b.exitDate as string).localeCompare(a.exitDate as string));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label={es ? 'Operaciones cerradas' : 'Closed trades'} value={String(all.n)} sub={es ? `${all.wins} ganadoras · ${all.losses} perdedoras` : `${all.wins} winners · ${all.losses} losers`} />
        <Stat label={es ? 'Aciertos' : 'Win rate'} value={all.winRatePct != null ? `${num(all.winRatePct, 0)} %` : '—'} />
        <Stat label={es ? 'Resultado medio' : 'Average result'} value={all.avgPct != null ? `${signed(all.avgPct)} %` : '—'} cls={tone(all.avgPct ?? 0)}
          sub={all.avgWinPct != null || all.avgLossPct != null ? `${es ? 'gana' : 'win'} ${all.avgWinPct != null ? signed(all.avgWinPct, 1) : '—'} % · ${es ? 'pierde' : 'loss'} ${all.avgLossPct != null ? signed(all.avgLossPct, 1) : '—'} %` : undefined} />
        <Stat label={es ? 'Resultado en dinero' : 'Money result'} value={money(all.pnlByCurrency)} cls={Object.keys(all.pnlByCurrency).length === 1 ? tone(Object.values(all.pnlByCurrency)[0]) : undefined}
          sub={all.avgR != null ? `${es ? 'media' : 'avg'} ${signed(all.avgR)} R` : undefined} />
      </div>

      <div>
        <h3 className="text-sm font-black text-slate-900 dark:text-white mb-2">{es ? 'Por origen de la idea' : 'By idea source'}</h3>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
          <table className="w-full text-sm">
            <thead className="text-[10px] uppercase tracking-wider text-slate-400 bg-slate-50 dark:bg-slate-800/50">
              <tr>
                <th className="text-left px-3 py-2">{es ? 'Origen' : 'Source'}</th>
                <th className="text-right px-3 py-2">{es ? 'Operaciones' : 'Trades'}</th>
                <th className="text-right px-3 py-2">{es ? 'Aciertos' : 'Win rate'}</th>
                <th className="text-right px-3 py-2">{es ? 'Resultado medio' : 'Avg result'}</th>
                <th className="text-right px-3 py-2">{es ? 'Dinero' : 'Money'}</th>
              </tr>
            </thead>
            <tbody>
              {bySource.map(({ source, stats }) => (
                <tr key={source} className="border-t border-slate-200 dark:border-slate-700">
                  <td className="px-3 py-2 font-bold text-slate-800 dark:text-slate-200">{SOURCE_LABEL[source as TradeSource][lang]}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{stats.n}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{stats.winRatePct != null ? `${num(stats.winRatePct, 0)} %` : '—'}</td>
                  <td className={`px-3 py-2 text-right tabular-nums font-bold ${tone(stats.avgPct ?? 0)}`}>{stats.avgPct != null ? `${signed(stats.avgPct)} %` : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(stats.pnlByCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {all.n < 20 && (
          <p className="text-[11px] text-slate-500 mt-2">
            {es
              ? `Con ${all.n} ${all.n === 1 ? 'operación' : 'operaciones'} estos números todavía dicen poco. Empiezan a ser fiables a partir de unas 20 o 30 por origen.`
              : `With ${all.n} ${all.n === 1 ? 'trade' : 'trades'} these numbers say little yet. They start to mean something from 20–30 per source.`}
          </p>
        )}
      </div>

      <div>
        <h3 className="text-sm font-black text-slate-900 dark:text-white mb-2">{es ? 'Operaciones' : 'Trades'}</h3>
        <div className="space-y-2">
          {rows.map((p) => {
            const r = tradeResult(toTrade(p));
            const src = p.source && p.source in SOURCE_LABEL ? SOURCE_LABEL[p.source as TradeSource][lang] : (es ? 'Sin origen' : 'No source');
            const why = p.exitReason && p.exitReason in EXIT_LABEL ? EXIT_LABEL[p.exitReason as ExitReason][lang] : '';
            return (
              <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="min-w-[120px]">
                  <p className="font-black text-slate-900 dark:text-white">{p.symbol}</p>
                  <p className="text-[10px] text-slate-400">{src}{why ? ` · ${why}` : ''}{p.broker ? ` · ${p.broker}` : ''}</p>
                </div>
                <p className="text-xs text-slate-500 tabular-nums">
                  {p.entryDate} → {p.exitDate} · {r.days} {es ? 'días' : 'days'}<br />
                  {num(p.shares, p.shares % 1 === 0 ? 0 : 3)} × {num(p.entryPrice)} → {num(p.exitPrice as number)}
                  {p.fees > 0 ? ` · ${es ? 'comisiones' : 'fees'} ${num(p.fees)}` : ''}
                </p>
                <div className={`ml-auto text-right ${tone(r.pnl)}`}>
                  <p className="font-black tabular-nums">{signed(r.pnlPct)} %</p>
                  <p className="text-xs font-bold tabular-nums">{signed(r.pnl)} {p.currency}{r.r != null ? ` · ${signed(r.r)} R` : ''}</p>
                </div>
                <div className="flex gap-1">
                  {confirm === p.id ? (
                    <>
                      <button onClick={() => { onRemove(p.id); setConfirm(null); }} className="px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-500 text-white">{es ? 'Borrar' : 'Delete'}</button>
                      <button onClick={() => setConfirm(null)} className="px-2 py-1 rounded-lg text-[11px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">No</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => onReopen(p.id)} title={es ? 'Deshacer el cierre' : 'Undo the close'} aria-label={es ? 'Deshacer el cierre' : 'Undo the close'}
                        className="px-2 py-1 rounded-lg text-[11px] text-slate-400 hover:text-blue-500 bg-slate-100 dark:bg-slate-900"><i className="fas fa-rotate-left"></i></button>
                      <button onClick={() => setConfirm(p.id)} title={es ? 'Borrar del diario' : 'Delete from journal'} aria-label={es ? 'Borrar del diario' : 'Delete from journal'}
                        className="px-2 py-1 rounded-lg text-[11px] text-slate-400 hover:text-rose-500 bg-slate-100 dark:bg-slate-900"><i className="fas fa-trash-alt"></i></button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-500 mt-3">
          {es
            ? 'R es el resultado medido en veces lo que arriesgabas (entrada menos stop). +2 R: ganaste el doble de tu riesgo. Solo se calcula si la posición tenía stop.'
            : 'R is the result in multiples of what you risked (entry minus stop). +2 R: you made twice your risk. Only shown when the position had a stop.'}
        </p>
      </div>
    </div>
  );
};

export default JournalView;
