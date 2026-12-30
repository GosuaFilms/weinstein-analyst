// deno test supabase/functions/_shared/backtest.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { completedCloses, computeStats, findStage2Periods } from './backtest.ts';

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
  const { periods } = findStage2Periods(weeks([...base, 100, 120, 95]));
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

Deno.test('a stock already in Stage 2 on the first week is not an entry', () => {
  const rising = Array.from({ length: 45 }, (_, i) => 100 + 2 * i);
  const all = findStage2Periods(weeks(rising));
  assertEquals([all.periods.length, all.alreadyInside, all.activeIdx], [0, true, -1]);
  // it leaves, and only the next entry counts
  const back = findStage2Periods(weeks([...rising, 90, ...Array.from({ length: 40 }, () => 150), 170]));
  assertEquals(back.alreadyInside, true);
  assertEquals(back.periods.every((p) => p.entryPrice === 150 || p.entryPrice === 170), true);
});

Deno.test('the drawdown counts the falls inside a trade and the open one', () => {
  // in at 120, up to 200, down to 150 and still in Stage 2: no closed trade, a 25 % fall
  const w = weeks([...base, 100, 120, 200, 150]);
  const { periods } = findStage2Periods(w);
  const s = computeStats(w, periods)!;
  assertEquals([periods.length, periods[0].active], [1, true]);
  assertEquals([s.maxDrawdown, s.totalReturn, s.completedTrades], [-25, 25, 0]);
  assertEquals(s.cagr, null);            // three weeks are not a year
});

Deno.test('the yearly return uses the real dates', () => {
  // flat until week 88, in at 120, closed at 95 the week after: −20.83 % over 71 weeks
  const w = weeks([...Array.from({ length: 88 }, () => 100), 120, 95, ...Array.from({ length: 16 }, () => 95)]);
  const s = computeStats(w, findStage2Periods(w).periods)!;
  assertEquals([s.weeks, s.totalReturn, s.maxDrawdown], [71, -20.83, -20.83]);
  assertEquals(s.cagr, -15.78);          // (95/120)^(365.25/497) − 1; the old fixed 2 years said −11.02
  assertEquals([s.from, s.exposure], ['2025-09-01', 1.4]);
});

Deno.test('total return equals the compounded trades', () => {
  const w = weeks([...base, ...advance, 90, 90, 90, 160, 170, 180]);
  const { periods } = findStage2Periods(w);
  const compounded = periods.reduce((e, p) => e * (1 + p.returnPct / 100), 1);
  assertEquals(Math.abs(computeStats(w, periods)!.totalReturn - (compounded - 1) * 100) < 0.05, true);
});

Deno.test('the running week changes nothing until it closes', () => {
  const bars = (lastClose: number, fetchedAt: string) => {
    const w = weeks([...base, ...advance, lastClose]);           // last candle: Monday 2025-10-06
    return completedCloses({ timestamps: w.map((d) => d.ts), closes: w.map((d) => d.close), fetchedAt });
  };
  const wednesday = '2025-10-08T12:00:00Z', fridayNight = '2025-10-10T22:00:00Z';
  assertEquals(findStage2Periods(bars(90, wednesday)), findStage2Periods(bars(140, wednesday)));
  assertEquals(findStage2Periods(bars(90, wednesday)).periods[0].active, true);
  assertEquals(findStage2Periods(bars(90, fridayNight)).periods[0].exitPrice, 90);
});
