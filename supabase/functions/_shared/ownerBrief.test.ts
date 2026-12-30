import { assertEquals } from 'jsr:@std/assert@1';
import { buildOwnerBrief, scanGap, type BriefInput } from './ownerBrief.ts';

const IDS = ['IBEX35', 'SP100', 'NASDAQ50', 'DAX40', 'CAC40', 'FTSE100', 'EUROSTOXX50'];
const at = (date: string, late: string[] = [], lateDate = '2026-12-25') => IDS.map((id) => ({ id, scanDate: late.includes(id) ? lateDate : date }));
const base: BriefInput = {
  today: '2026-12-29', risk: [], riskDate: '2026-12-28', breadth: null, scanDate: '2026-12-28', sectorDate: '2026-12-28',
  breakouts: [], entries: [], exits: [], portfolio: null, dipPeakDate: '2026-12-28', indices: at('2026-12-28'),
};

Deno.test('a complete scan says everything is on time', () => {
  const t = buildOwnerBrief(base);
  assertEquals(t.includes('Todas las apps se actualizaron a su hora'), true);
  assertEquals(t.includes('FARO'), false);
});

Deno.test('a scan closed without some indices names them', () => {
  const t = buildOwnerBrief({ ...base, indices: at('2026-12-28', ['CAC40', 'FTSE100']) });
  assertEquals(t.includes('quedó sin escanear CAC 40, FTSE 100'), true);
  assertEquals(t.includes('a su hora'), false);
});

Deno.test('the night of 2026-12-28: rows saved, but the day never closed', () => {
  const t = buildOwnerBrief({ ...base, indices: at('2026-12-25') });
  assertEquals(t.includes('el escaneo del 28/12 se cortó'), true);
  assertEquals(t.includes('datos del 25/12'), true);
  assertEquals(t.includes('a su hora'), false);
});

Deno.test('an index retired long ago does not warn forever', () => {
  assertEquals(scanGap('2026-12-28', [...at('2026-12-28'), { id: 'VIEJO', scanDate: '2026-11-02' }]), null);
});
