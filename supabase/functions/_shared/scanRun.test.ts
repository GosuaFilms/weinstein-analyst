import { assertEquals } from 'jsr:@std/assert@1';
import { INDICES } from './indices.ts';
import { profileDays, toTdRef } from './marketData.ts';
import { diffScans, mergeScans, type IndexScan } from './scanRun.ts';

const scan = (id: string, symbols: string[]): IndexScan => ({
  rows: symbols.map((symbol) => ({ index_id: id, symbol })),
  pages: symbols.map((symbol) => ({ symbol, index_ids: [id] })),
  prices: symbols.map((symbol, i) => [symbol, i + 1]),
});

Deno.test('indices scanned in different batches add up; a stock in two of them keeps one page', () => {
  const scans = new Map([['EUROSTOXX50', scan('EUROSTOXX50', ['SAN.MC', 'SAP.DE'])], ['IBEX35', scan('IBEX35', ['SAN.MC', 'BKT.MC'])]]);
  const m = mergeScans(['IBEX35', 'EUROSTOXX50'], scans);
  assertEquals(m.stage2.map((r) => `${r.index_id}:${r.symbol}`), ['IBEX35:SAN.MC', 'IBEX35:BKT.MC', 'EUROSTOXX50:SAN.MC', 'EUROSTOXX50:SAP.DE']);
  assertEquals(m.pages.find((p) => p.symbol === 'SAN.MC')!.index_ids, ['IBEX35', 'EUROSTOXX50']);
  assertEquals(m.pages.length, 3);
  // Merging again must not pile up indices on the stored pages
  assertEquals(mergeScans(['IBEX35', 'EUROSTOXX50'], scans).pages.find((p) => p.symbol === 'SAN.MC')!.index_ids.length, 2);
});

Deno.test('an index missing from one of the scans gives neither entries nor exits', () => {
  const dax = scan('DAX40', ['SAP.DE', 'RWE.DE']).rows as { index_id: string; symbol: string }[];
  const ftse = scan('FTSE100', ['BA.L', 'RR.L']).rows as { index_id: string; symbol: string }[];
  // Today London was not scanned: its stocks have not left
  assertEquals(diffScans([dax[0]], [...dax, ...ftse], ['DAX40']), { newEntries: [], exits: [dax[1]] });
  // Next day it is back: its stocks are not new
  assertEquals(diffScans([...dax, ...ftse], [dax[0]], ['DAX40', 'FTSE100']), { newEntries: [dax[1]], exits: [] });
});

Deno.test('stock profiles do not all expire on the same day', () => {
  const perDay = new Map<number, number>();
  for (const t of new Set(Object.values(INDICES).flatMap((i) => i.tickers))) {
    const ref = toTdRef(t)!;
    const d = profileDays(`p:${ref.symbol}@${ref.mic_code ?? ref.country ?? ''}`);
    assertEquals(d >= 30 && d < 90, true);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  assertEquals(Math.max(...perDay.values()) <= 20, true); // 200 of the ~610 credits a minute
});
