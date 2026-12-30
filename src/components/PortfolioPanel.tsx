import React, { useState, useEffect } from 'react';
import { Language } from '../types';
import { usePortfolio, PortfolioPosition, PriceData, CloseData, TrendWarning } from '../hooks/usePortfolio';
import { warningText, warningTitle } from '../../supabase/functions/_shared/stageTiming';
import { SOURCES, SOURCE_LABEL, EXIT_REASONS, EXIT_LABEL, positionSize } from '../lib/journal';
import JournalView from './JournalView';

interface Props {
  language: Language;
  onAnalyze: (symbol: string) => void;
  onClose: () => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number, decimals = 2): string {
  return n.toLocaleString('es-ES', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtCurrency(n: number, currency: string): string {
  try {
    return n.toLocaleString('es-ES', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    return `${fmt(n)} ${currency}`;
  }
}

function pnlColor(v: number) {
  if (v > 0) return 'text-emerald-600 dark:text-emerald-400';
  if (v < 0) return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500';
}

function pnlBg(v: number) {
  if (v > 0) return 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30';
  if (v < 0) return 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30';
  return 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700';
}

// ─── Add Position Form ────────────────────────────────────────────────────────

interface AddFormProps {
  onAdd: (p: {
    symbol: string; name: string; currency: string;
    entryPrice: number; shares: number; entryDate: string;
    stopLoss: number | null; notes: string; source: string | null;
    fees: number; broker: string | null;
    closeData?: CloseData;   // set when the trade was already sold: it goes straight to the journal
  }) => Promise<void>;
  onCancel: () => void;
  es: boolean;
}

const AddPositionForm: React.FC<AddFormProps> = ({ onAdd, onCancel, es }) => {
  const [symbol, setSymbol] = useState('');
  const [shares, setShares] = useState('');
  const [entryPrice, setEntryPrice] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [stopLoss, setStopLoss] = useState('');
  const [notes, setNotes] = useState('');
  const [source, setSource] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [buyFee, setBuyFee] = useState('');
  const [broker, setBroker] = useState('');
  const [sold, setSold] = useState(false);
  const [exitPrice, setExitPrice] = useState('');
  const [exitDate, setExitDate] = useState(new Date().toISOString().slice(0, 10));
  const [exitReason, setExitReason] = useState('manual');
  const [sellFee, setSellFee] = useState('');
  // Size helper: capital and risk are remembered in this browser only.
  const [capital, setCapital] = useState(() => { try { return localStorage.getItem('as.size.capital') ?? ''; } catch { return ''; } });
  const [riskPct, setRiskPct] = useState(() => { try { return localStorage.getItem('as.size.risk') ?? '1'; } catch { return '1'; } });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = positionSize(parseFloat(capital), parseFloat(riskPct), parseFloat(entryPrice), parseFloat(stopLoss));
  const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!symbol.trim() || !entryPrice || !shares) return;
    const ep = parseFloat(entryPrice);
    const sh = parseFloat(shares);
    if (isNaN(ep) || ep <= 0 || isNaN(sh) || sh <= 0) {
      setError(es ? 'Precio y acciones deben ser números positivos.' : 'Price and shares must be positive numbers.');
      return;
    }
    const bf = buyFee.trim() ? parseFloat(buyFee) : 0;
    const sf = sellFee.trim() ? parseFloat(sellFee) : 0;
    if (isNaN(bf) || bf < 0 || isNaN(sf) || sf < 0) {
      setError(es ? 'Las comisiones deben ser cero o un número positivo.' : 'Fees must be zero or a positive number.');
      return;
    }
    let closeData: CloseData | undefined;
    if (sold) {
      const xp = parseFloat(exitPrice);
      if (isNaN(xp) || xp <= 0) { setError(es ? 'Indica el precio de venta.' : 'Enter the sale price.'); return; }
      if (!exitDate || exitDate < entryDate) { setError(es ? 'La fecha de venta no puede ser anterior a la de compra.' : 'The sale date cannot be before the purchase date.'); return; }
      closeData = { exitPrice: xp, exitDate, exitReason, fees: bf + sf };
    }
    setError(null);
    setSubmitting(true);
    try {
      await onAdd({
        symbol: symbol.trim().toUpperCase(),
        name: '',
        currency,
        entryPrice: ep,
        shares: sh,
        entryDate,
        stopLoss: stopLoss ? parseFloat(stopLoss) : null,
        notes,
        source: source || null,
        fees: bf,
        broker: broker.trim() || null,
        closeData,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4">
      <h3 className="font-black text-slate-900 dark:text-white text-sm uppercase tracking-widest">
        <i className="fas fa-plus-circle text-emerald-500 mr-2"></i>
        {es ? 'Nueva Posición' : 'New Position'}
      </h3>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="col-span-2 sm:col-span-1">
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Símbolo' : 'Symbol'} *
          </label>
          <input
            type="text"
            placeholder="AAPL, SAN.MC…"
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm font-bold uppercase focus:ring-2 focus:ring-emerald-500/50 outline-none"
            value={symbol}
            onChange={e => setSymbol(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Acciones' : 'Shares'} *
          </label>
          <input
            type="number" step="any" min="0.000001" placeholder="100"
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none"
            value={shares}
            onChange={e => setShares(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Precio Entrada' : 'Entry Price'} *
          </label>
          <input
            type="number" step="any" min="0.000001" placeholder="150.00"
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none"
            value={entryPrice}
            onChange={e => setEntryPrice(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Fecha Entrada' : 'Entry Date'}
          </label>
          <input
            type="date"
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none"
            value={entryDate}
            onChange={e => setEntryDate(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Stop Loss
          </label>
          <input
            type="number" step="any" min="0" placeholder={es ? 'Opcional' : 'Optional'}
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-rose-400/50 outline-none"
            value={stopLoss}
            onChange={e => setStopLoss(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="pos-currency" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Moneda' : 'Currency'}</label>
          <select id="pos-currency" value={currency} onChange={e => setCurrency(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none">
            {['USD', 'EUR', 'GBP', 'CHF'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="pos-buyfee" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Comisión de compra' : 'Buy fee'}</label>
          <input id="pos-buyfee" type="number" step="any" min="0" placeholder="0" value={buyFee} onChange={e => setBuyFee(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none" />
        </div>
        <div>
          <label htmlFor="pos-broker" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Bróker' : 'Broker'}</label>
          <input id="pos-broker" type="text" list="pos-brokers" placeholder={es ? 'Opcional' : 'Optional'} value={broker} onChange={e => setBroker(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none" />
          <datalist id="pos-brokers">
            {['DEGIRO', 'Interactive Brokers', 'Bit2Me', 'Coinbase'].map(b => <option key={b} value={b} />)}
          </datalist>
        </div>
        <div>
          <label htmlFor="pos-source" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Origen de la idea' : 'Idea source'}
          </label>
          <select id="pos-source" value={source} onChange={e => setSource(e.target.value)}
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none">
            <option value="">{es ? 'Sin indicar' : 'Not set'}</option>
            {SOURCES.map(s => <option key={s} value={s}>{SOURCE_LABEL[s][es ? 'es' : 'en']}</option>)}
          </select>
        </div>
        <div className="col-span-2">
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            {es ? 'Notas' : 'Notes'}
          </label>
          <input
            type="text" placeholder={es ? 'Breakout Stage 2, setup Weinstein…' : 'Stage 2 breakout, Weinstein setup…'}
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none"
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-3">
        <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
          <input type="checkbox" checked={sold} onChange={e => setSold(e.target.checked)} className="w-4 h-4" />
          {es ? 'Ya la he vendido (apuntar también la venta)' : 'Already sold (record the sale too)'}
        </label>
        {sold && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
            <div>
              <label htmlFor="pos-exitprice" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Precio de venta' : 'Sale price'} *</label>
              <input id="pos-exitprice" type="number" step="any" min="0.000001" value={exitPrice} onChange={e => setExitPrice(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none" />
            </div>
            <div>
              <label htmlFor="pos-exitdate" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Fecha de venta' : 'Sale date'}</label>
              <input id="pos-exitdate" type="date" value={exitDate} onChange={e => setExitDate(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none" />
            </div>
            <div>
              <label htmlFor="pos-exitreason" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Motivo' : 'Reason'}</label>
              <select id="pos-exitreason" value={exitReason} onChange={e => setExitReason(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none">
                {EXIT_REASONS.map(r => <option key={r} value={r}>{EXIT_LABEL[r][es ? 'es' : 'en']}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="pos-sellfee" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">{es ? 'Comisión de venta' : 'Sell fee'}</label>
              <input id="pos-sellfee" type="number" step="any" min="0" placeholder="0" value={sellFee} onChange={e => setSellFee(e.target.value)} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none" />
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-3">
        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
          <i className="fas fa-calculator mr-1.5"></i>{es ? '¿Cuántas acciones? (opcional)' : 'How many shares? (optional)'}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="size-capital" className="block text-[10px] text-slate-500 mb-1">{es ? 'Capital total' : 'Total capital'}</label>
            <input id="size-capital" type="number" step="any" min="0" placeholder="25000" value={capital}
              onChange={e => { setCapital(e.target.value); remember('as.size.capital', e.target.value); }}
              className="w-32 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm outline-none" />
          </div>
          <div>
            <label htmlFor="size-risk" className="block text-[10px] text-slate-500 mb-1">{es ? 'Riesgo por operación (%)' : 'Risk per trade (%)'}</label>
            <input id="size-risk" type="number" step="0.1" min="0.1" max="10" value={riskPct}
              onChange={e => { setRiskPct(e.target.value); remember('as.size.risk', e.target.value); }}
              className="w-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm outline-none" />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 flex-grow min-w-[180px]">
            {size
              ? (es
                ? `${size.shares} acciones: arriesgas ${fmt(size.riskMoney)} si salta el stop y ocupan el ${fmt(size.pctOfCapital, 1)} % del capital.`
                : `${size.shares} shares: you risk ${fmt(size.riskMoney)} if the stop is hit, ${fmt(size.pctOfCapital, 1)}% of capital.`)
              : (es ? 'Rellena capital, precio de entrada y un stop por debajo de la entrada.' : 'Fill in capital, entry price and a stop below the entry.')}
          </p>
          {size && size.shares > 0 && (
            <button type="button" onClick={() => setShares(String(size.shares))}
              className="px-3 py-2 rounded-lg text-xs font-bold bg-slate-800 dark:bg-white text-white dark:text-slate-900">
              {es ? `Usar ${size.shares}` : `Use ${size.shares}`}
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
          {error}
        </p>
      )}

      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="px-5 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-all">
          {es ? 'Cancelar' : 'Cancel'}
        </button>
        <button type="submit" disabled={submitting} className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-black rounded-xl text-sm transition-all flex items-center gap-2">
          {submitting ? <i className="fas fa-circle-notch animate-spin"></i> : <i className="fas fa-plus"></i>}
          {sold ? (es ? 'Guardar en el diario' : 'Save to journal') : (es ? 'Añadir Posición' : 'Add Position')}
        </button>
      </div>
    </form>
  );
};

// ─── Position Card ────────────────────────────────────────────────────────────

interface CardProps {
  pos: PortfolioPosition;
  priceData: PriceData | undefined;
  trend: TrendWarning | undefined;
  es: boolean;
  onAnalyze: () => void;
  onRemove: () => void;
  onUpdateStop: (stop: number | null) => void;
  onClose: (c: CloseData) => Promise<void>;
}

const PositionCard: React.FC<CardProps> = ({ pos, priceData, trend, es, onAnalyze, onRemove, onUpdateStop, onClose }) => {
  const [editingStop, setEditingStop] = useState(false);
  const [stopInput, setStopInput] = useState(pos.stopLoss?.toString() ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [closing, setClosing] = useState(false);
  const [exitPrice, setExitPrice] = useState('');
  const [exitDate, setExitDate] = useState(new Date().toISOString().slice(0, 10));
  const [exitReason, setExitReason] = useState('manual');
  const [fees, setFees] = useState(pos.fees ? String(pos.fees) : '');
  const [closeError, setCloseError] = useState<string | null>(null);

  const submitClose = async (e: React.FormEvent) => {
    e.preventDefault();
    const px = parseFloat(exitPrice);
    const fe = fees.trim() ? parseFloat(fees) : 0;
    if (isNaN(px) || px <= 0 || isNaN(fe) || fe < 0) { setCloseError(es ? 'Revisa el precio de salida y las comisiones.' : 'Check the exit price and fees.'); return; }
    if (exitDate < pos.entryDate) { setCloseError(es ? 'La fecha de salida no puede ser anterior a la de entrada.' : 'The exit date cannot be before the entry date.'); return; }
    try { await onClose({ exitPrice: px, exitDate, exitReason, fees: fe }); }
    catch (err) { setCloseError((err as Error).message); }
  };

  const currentPrice = priceData?.price ?? null;
  const cost = pos.entryPrice * pos.shares;
  const currentValue = currentPrice !== null ? currentPrice * pos.shares : null;
  const pnlAbs = currentValue !== null ? currentValue - cost : null;
  const pnlPct = pnlAbs !== null ? (pnlAbs / cost) * 100 : null;
  const distToStop = pos.stopLoss && currentPrice ? ((currentPrice - pos.stopLoss) / currentPrice) * 100 : null;
  const atRisk = cost * (distToStop !== null ? Math.abs(distToStop) / 100 : 0);

  const saveStop = () => {
    const v = stopInput.trim() ? parseFloat(stopInput) : null;
    onUpdateStop(v && !isNaN(v) ? v : null);
    setEditingStop(false);
  };

  return (
    <div className={`relative p-5 rounded-2xl border transition-all ${pnlPct !== null ? pnlBg(pnlPct) : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>

      {/* Header row */}
      <div className="flex items-start justify-between mb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-black text-slate-900 dark:text-white">{pos.symbol}</span>
            {priceData?.currency && (
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{priceData.currency}</span>
            )}
          </div>
          {(priceData?.name && priceData.name !== pos.symbol) && (
            <p className="text-xs text-slate-500 truncate max-w-[180px]" title={priceData.name}>{priceData.name}</p>
          )}
          <p className="text-[10px] text-slate-400 mt-0.5">{es ? 'Entrada' : 'Entry'}: {pos.entryDate}</p>
        </div>

        {/* P&L badge */}
        {pnlPct !== null && (
          <div className={`text-right ${pnlColor(pnlPct)}`}>
            <p className="text-lg font-black leading-none">
              {pnlPct > 0 ? '+' : ''}{fmt(pnlPct)}%
            </p>
            {pnlAbs !== null && (
              <p className="text-xs font-bold opacity-80">
                {pnlAbs > 0 ? '+' : ''}{fmtCurrency(pnlAbs, priceData?.currency ?? pos.currency)}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Metrics grid */}
      <div className="grid grid-cols-3 gap-3 mb-4 text-xs">
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'Precio entrada' : 'Entry price'}</p>
          <p className="font-bold text-slate-800 dark:text-slate-200">{fmt(pos.entryPrice)}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'Precio actual' : 'Current price'}</p>
          <p className="font-bold text-slate-800 dark:text-slate-200">
            {currentPrice !== null ? fmt(currentPrice) : <span className="text-slate-400">—</span>}
          </p>
        </div>
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'Acciones' : 'Shares'}</p>
          <p className="font-bold text-slate-800 dark:text-slate-200">{fmt(pos.shares, pos.shares % 1 === 0 ? 0 : 3)}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'Coste total' : 'Total cost'}</p>
          <p className="font-bold text-slate-800 dark:text-slate-200">{fmtCurrency(cost, priceData?.currency ?? pos.currency)}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'Valor actual' : 'Current value'}</p>
          <p className={`font-bold ${currentValue !== null ? pnlColor(pnlPct ?? 0) : 'text-slate-400'}`}>
            {currentValue !== null ? fmtCurrency(currentValue, priceData?.currency ?? pos.currency) : '—'}
          </p>
        </div>
        <div>
          <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">{es ? 'En riesgo' : 'At risk'}</p>
          <p className="font-bold text-rose-600 dark:text-rose-400">
            {distToStop !== null ? fmtCurrency(atRisk, priceData?.currency ?? pos.currency) : '—'}
          </p>
        </div>
      </div>

      {/* Stop loss row */}
      <div className="flex items-center gap-2 mb-4 p-2 bg-white/60 dark:bg-slate-900/40 rounded-xl border border-slate-200/60 dark:border-slate-700/40">
        <i className="fas fa-shield text-rose-400 text-sm flex-shrink-0"></i>
        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Stop Loss</span>
        {editingStop ? (
          <>
            <input
              type="number" step="any" min="0"
              autoFocus
              className="flex-grow bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-700 rounded-lg px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-rose-400 w-24"
              value={stopInput}
              onChange={e => setStopInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveStop(); if (e.key === 'Escape') setEditingStop(false); }}
            />
            <button onClick={saveStop} className="text-xs px-2 py-1 bg-rose-500 text-white rounded-lg font-bold">✓</button>
            <button onClick={() => setEditingStop(false)} className="text-xs px-2 py-1 bg-slate-200 dark:bg-slate-700 rounded-lg">✕</button>
          </>
        ) : (
          <>
            <span className={`flex-grow text-sm font-bold ${pos.stopLoss ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}`}>
              {pos.stopLoss ? fmt(pos.stopLoss) : (es ? 'No definido' : 'Not set')}
            </span>
            {distToStop !== null && (
              <span className={`text-[10px] font-bold ${distToStop >= 0 ? 'text-slate-500' : 'text-rose-600 dark:text-rose-400 animate-pulse'}`}>
                {distToStop >= 0 ? `-${fmt(distToStop)}%` : `⚠ ${fmt(Math.abs(distToStop))}% bajo stop`}
              </span>
            )}
            <button
              onClick={() => { setStopInput(pos.stopLoss?.toString() ?? ''); setEditingStop(true); }}
              className="text-[10px] px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-500 hover:text-rose-500 rounded-lg transition-all font-bold"
            >
              <i className="fas fa-pen text-[9px]"></i>
            </button>
          </>
        )}
      </div>

      {/* 50-day average warning (information, not a sell signal) */}
      {trend && (
        <div className="flex items-start gap-2 mb-4 p-3 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10">
          <i className="fas fa-triangle-exclamation text-amber-500 text-xs mt-0.5"></i>
          <div>
            <p className="text-xs font-black text-amber-800 dark:text-amber-300">
              {warningTitle(trend.warning, es)}{trend.stage !== 'STAGE_2' && ` · ${es ? 'Etapa' : 'Stage'} ${trend.stage.slice(-1)}`}
            </p>
            <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80 mt-0.5 leading-snug">{warningText(trend.warning, es)}</p>
          </div>
        </div>
      )}

      {/* Notes */}
      {pos.notes && (
        <p className="text-[10px] text-slate-500 italic mb-3 bg-white/40 dark:bg-slate-900/20 rounded px-2 py-1 truncate" title={pos.notes}>
          "{pos.notes}"
        </p>
      )}

      {closing && (
        <form onSubmit={submitClose} className="mb-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{es ? 'Cerrar operación' : 'Close trade'}</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`exit-price-${pos.id}`} className="block text-[10px] text-slate-500 mb-1">{es ? 'Precio de salida' : 'Exit price'}</label>
              <input id={`exit-price-${pos.id}`} type="number" step="any" min="0.000001" required autoFocus value={exitPrice} onChange={e => setExitPrice(e.target.value)}
                placeholder={currentPrice !== null ? fmt(currentPrice) : ''}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-sm outline-none" />
            </div>
            <div>
              <label htmlFor={`exit-date-${pos.id}`} className="block text-[10px] text-slate-500 mb-1">{es ? 'Fecha de salida' : 'Exit date'}</label>
              <input id={`exit-date-${pos.id}`} type="date" required value={exitDate} onChange={e => setExitDate(e.target.value)}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-sm outline-none" />
            </div>
            <div>
              <label htmlFor={`exit-reason-${pos.id}`} className="block text-[10px] text-slate-500 mb-1">{es ? 'Motivo' : 'Reason'}</label>
              <select id={`exit-reason-${pos.id}`} value={exitReason} onChange={e => setExitReason(e.target.value)}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-sm outline-none">
                {EXIT_REASONS.map(r => <option key={r} value={r}>{EXIT_LABEL[r][es ? 'es' : 'en']}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`exit-fees-${pos.id}`} className="block text-[10px] text-slate-500 mb-1">{es ? 'Comisiones totales (compra + venta)' : 'Total fees (buy + sell)'}</label>
              <input id={`exit-fees-${pos.id}`} type="number" step="any" min="0" value={fees} onChange={e => setFees(e.target.value)} placeholder="0"
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-sm outline-none" />
            </div>
          </div>
          {closeError && <p className="text-xs text-rose-600 dark:text-rose-400">{closeError}</p>}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => { setClosing(false); setCloseError(null); }} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{es ? 'Cancelar' : 'Cancel'}</button>
            <button type="submit" className="px-3 py-1.5 rounded-lg text-xs font-black bg-blue-600 hover:bg-blue-500 text-white">{es ? 'Guardar en el diario' : 'Save to journal'}</button>
          </div>
        </form>
      )}

      {/* Actions */}
      <div className="flex gap-2">
        <button
          onClick={onAnalyze}
          className="flex-grow py-2 bg-slate-800 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-xs hover:bg-slate-700 dark:hover:bg-slate-100 transition-all flex items-center justify-center gap-1.5"
        >
          <i className="fas fa-chart-simple"></i>
          {es ? 'Analizar' : 'Analyze'}
        </button>
        {!closing && (
          <button onClick={() => setClosing(true)}
            className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl text-xs transition-all flex items-center gap-1.5">
            <i className="fas fa-flag-checkered"></i>{es ? 'Cerrar' : 'Close'}
          </button>
        )}
        {confirmDelete ? (
          <>
            <button onClick={onRemove} className="px-3 py-2 bg-rose-500 text-white font-bold rounded-xl text-xs hover:bg-rose-400 transition-all">
              {es ? 'Confirmar' : 'Confirm'}
            </button>
            <button onClick={() => setConfirmDelete(false)} className="px-3 py-2 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold rounded-xl text-xs hover:bg-slate-300 dark:hover:bg-slate-600 transition-all">
              {es ? 'No' : 'No'}
            </button>
          </>
        ) : (
          <button onClick={() => setConfirmDelete(true)} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl text-xs transition-all">
            <i className="fas fa-trash-alt"></i>
          </button>
        )}
      </div>
    </div>
  );
};

// ─── Main Panel ───────────────────────────────────────────────────────────────

const PortfolioPanel: React.FC<Props> = ({ language, onAnalyze, onClose }) => {
  const { positions: allPositions, prices, warnings, loading, refreshing, refreshPrices, add, update, remove, close, reopen } = usePortfolio();
  const [showAddForm, setShowAddForm] = useState(false);
  const [tab, setTab] = useState<'open' | 'journal'>('open');
  // Open positions drive the cards and prices; closed ones are the journal.
  const positions = allPositions.filter(p => !p.exitDate);
  const closed = allPositions.filter(p => p.exitDate);
  const es = language === Language.ES;

  // Auto-fetch prices when positions load
  useEffect(() => {
    if (positions.length > 0) refreshPrices(positions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions.length]);

  // Summary metrics
  const totalCost = positions.reduce((sum, p) => sum + p.entryPrice * p.shares, 0);
  const totalValue = positions.reduce((sum, p) => {
    const price = prices[p.symbol]?.price;
    return price !== null && price !== undefined ? sum + price * p.shares : sum;
  }, 0);
  const totalPnL = totalValue - totalCost;
  const totalPnLPct = totalCost > 0 ? (totalPnL / totalCost) * 100 : 0;
  const hasPrices = positions.some(p => prices[p.symbol]?.price != null);

  const handleAdd = async ({ closeData, ...pos }: Parameters<typeof add>[0] & { closeData?: CloseData }) => {
    const newPos = await add(pos);
    setShowAddForm(false);
    if (closeData) { await close(newPos.id, closeData); setTab('journal'); return; }
    // Fetch price for the new position
    refreshPrices([newPos]);
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-start justify-center overflow-y-auto">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full max-w-6xl mx-4 my-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col">

        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-500/10 rounded-xl flex items-center justify-center">
              <i className="fas fa-briefcase text-blue-500 text-lg"></i>
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
                {es ? 'Portfolio' : 'Portfolio'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {es ? 'Posiciones abiertas y diario de operaciones cerradas' : 'Open positions and journal of closed trades'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => refreshPrices()}
              disabled={refreshing || positions.length === 0}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-500 disabled:opacity-50 transition-all"
            >
              <i className={`fas fa-rotate-right ${refreshing ? 'animate-spin' : ''}`}></i>
              {es ? 'Actualizar' : 'Refresh'}
            </button>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-white transition-colors p-2">
              <i className="fas fa-times text-xl"></i>
            </button>
          </div>
        </div>

        <div className="px-6 pt-4 flex gap-2">
          {(['open', 'journal'] as const).map(k => (
            <button key={k} onClick={() => setTab(k)}
              className={`px-4 py-2 rounded-xl text-sm font-bold border transition-all ${tab === k ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'}`}>
              {k === 'open' ? `${es ? 'Abiertas' : 'Open'} · ${positions.length}` : `${es ? 'Diario' : 'Journal'} · ${closed.length}`}
            </button>
          ))}
        </div>

        {/* Summary cards */}
        {tab === 'open' && positions.length > 0 && hasPrices && (
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{es ? 'Posiciones' : 'Positions'}</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white">{positions.length}</p>
            </div>
            <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{es ? 'Invertido' : 'Invested'}</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white">{fmt(totalCost)}</p>
            </div>
            <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{es ? 'Valor actual' : 'Current value'}</p>
              <p className={`text-2xl font-black ${pnlColor(totalPnL)}`}>{fmt(totalValue)}</p>
            </div>
            <div className={`rounded-xl p-4 border ${pnlBg(totalPnL)}`}>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">P&L Total</p>
              <p className={`text-2xl font-black ${pnlColor(totalPnL)}`}>
                {totalPnL >= 0 ? '+' : ''}{fmt(totalPnLPct)}%
              </p>
              <p className={`text-xs font-bold ${pnlColor(totalPnL)}`}>
                {totalPnL >= 0 ? '+' : ''}{fmt(totalPnL)}
              </p>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="p-6 overflow-y-auto" style={{ maxHeight: 'calc(100vh - 200px)' }}>
          {tab === 'journal' && <JournalView closed={closed} es={es} onReopen={reopen} onRemove={remove} />}
          {tab === 'open' && (<>

          {/* Add button */}
          {!showAddForm && (
            <button
              onClick={() => setShowAddForm(true)}
              className="w-full mb-6 py-3 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-bold text-slate-400 hover:border-emerald-400 hover:text-emerald-500 dark:hover:border-emerald-600 dark:hover:text-emerald-400 transition-all flex items-center justify-center gap-2"
            >
              <i className="fas fa-plus-circle"></i>
              {es ? 'Añadir posición' : 'Add position'}
            </button>
          )}

          {/* Add form */}
          {showAddForm && (
            <div className="mb-6">
              <AddPositionForm onAdd={handleAdd} onCancel={() => setShowAddForm(false)} es={es} />
            </div>
          )}

          {/* Loading */}
          {loading && (
            <div className="flex items-center justify-center py-16">
              <i className="fas fa-circle-notch animate-spin text-3xl text-blue-500"></i>
            </div>
          )}

          {/* Empty state */}
          {!loading && positions.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center opacity-50">
              <i className="fas fa-briefcase text-5xl mb-4 text-slate-300 dark:text-slate-600"></i>
              <p className="font-bold text-slate-500">{es ? 'Sin posiciones abiertas' : 'No open positions'}</p>
              <p className="text-sm text-slate-400 mt-1">{es ? 'Añade tu primera posición arriba' : 'Add your first position above'}</p>
            </div>
          )}

          {/* Positions grid */}
          {!loading && positions.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {positions.map(pos => (
                <PositionCard
                  key={pos.id}
                  pos={pos}
                  priceData={prices[pos.symbol]}
                  trend={warnings[pos.symbol]}
                  es={es}
                  onAnalyze={() => { onAnalyze(pos.symbol); onClose(); }}
                  onRemove={() => remove(pos.id)}
                  onUpdateStop={(stop) => update(pos.id, { stopLoss: stop ?? undefined })}
                  onClose={(c) => close(pos.id, c)}
                />
              ))}
            </div>
          )}

          {/* Refresh tip */}
          {!loading && positions.length > 0 && (
            <p className="text-center text-[10px] text-slate-400 mt-6">
              <i className="fas fa-info-circle mr-1"></i>
              {es
                ? 'Los precios son orientativos. Pulsa "Actualizar" para refrescar.'
                : 'Prices are indicative. Press "Refresh" to update.'}
            </p>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
};

export default PortfolioPanel;
