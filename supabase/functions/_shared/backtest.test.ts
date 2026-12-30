// deno test supabase/functions/_shared/backtest.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { findStage2Periods } from './backtest.ts';

const WEEK = 7 * 86_400, START = Date.parse('2025-01-06T00:00:00Z') / 1000;
const weeks = (closes: number[]) => closes.map((close, i) => ({ ts: START + i * WEEK, close }));

// 34 flat weeks, an advance to 130, then one weekly close back under the MM30
const base = Array.from({ length: 34 }, () => 100);
const advance = [110, 115, 120, 125, 130];

Deno.test('the exit is the close that loses Stage 2, not the last good week', () => {
  const { periods, activeIdx } = findStage2Periods(weeks([...base, ...advance, 90]));
  assertEquals(activeIdx, -1);
  assertEquals(periods.length, 1);
  assertEquals(periods[0].entryPrice, 115);        // at 110 the MM30 had only risen 0.33 %
  assertEquals(periods[0].exitPrice, 90);          // it used to say 130
  assertEquals(periods[0].returnPct, -21.74);      // it used to be a gain
  assertEquals(periods[0].exitDate, '2025-10-06'); // the week after the last good one
  assertEquals(periods[0].weeksInStage2, 4);
});

Deno.test('a one-week entry is a real trade, not a 0 %', () => {
  const { periods } = findStage2Periods(weeks([...base, 120, 95]));
  assertEquals([periods[0].weeksInStage2, periods[0].returnPct], [1, -20.83]);
});

Deno.test('a period still open is valued at the last close', () => {
  const { periods, activeIdx } = findStage2Periods(weeks([...base, ...advance]));
  assertEquals(activeIdx, 35);
  assertEquals([periods[0].active, periods[0].exitPrice, periods[0].returnPct], [true, null, 13.04]);
});

Deno.test('no Stage 2 without enough history', () => {
  assertEquals(findStage2Periods(weeks([100, 110, 120])).periods, []);
});
