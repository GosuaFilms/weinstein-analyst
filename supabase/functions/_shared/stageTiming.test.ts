import { assert, assertEquals } from 'jsr:@std/assert@1';
import { ma10Warning, stage2Age, entryPlan, weekOpenOn, warningText } from './stageTiming.ts';

const line = (c: number[]) => ({
  t: c.map((_, i) => i * 604800), c,
  ma: c.map((_, i) => i < 29 ? null : c.slice(i - 29, i + 1).reduce((a, b) => a + b, 0) / 30),
});
const up = (n: number, s = 100, k = 1) => Array.from({ length: n }, (_, i) => s + i * k);

Deno.test('no warning above the 10-week average; one weekly close below it warns', () => {
  assertEquals(ma10Warning(line(up(40)), false), null);
  const w = ma10Warning(line([...up(40), 128]), false)!;
  assertEquals([w.kind, w.weeks], ['lost', 1]);
  assert(w.distPct < 0);
});
Deno.test('the unfinished week does not count', () => {
  assertEquals(ma10Warning(line([...up(40), 128]), true), null);
});
Deno.test('a rally that fails near the average is the second warning', () => {
  const c = [...up(40), 126, 124, 131, 123];
  assertEquals(ma10Warning(line(c), false)!.kind, 'rejected');
  assertEquals(ma10Warning(line(c.slice(0, -1)), false)!.kind, 'lost');
});
Deno.test('regaining the average clears the warning', () => {
  assertEquals(ma10Warning(line([...up(40), 126, 145]), false), null);
});
Deno.test('age of Stage 2: early, mid, late, and only in Stage 2', () => {
  const age = (weeks: number) => stage2Age(line([...Array(40).fill(100), ...up(weeks, 103, 2)]), 'STAGE_2')!;
  assertEquals(age(10).phase, 'early');
  assertEquals(age(30).phase, 'mid');
  assertEquals(age(50).phase, 'late');
  assertEquals(age(50).atLeast, false);
  assertEquals(stage2Age(line(up(60)), 'STAGE_3'), null);
});
Deno.test('a short pullback does not restart the age; a long one does', () => {
  const a = [...Array(40).fill(100), ...up(20, 103, 2)];
  const short = stage2Age(line([...a, 110, 112, 145, 147, 149]), 'STAGE_2')!;
  assertEquals([short.weeks, short.phase], [22, "mid"]);
  const long = stage2Age(line([...a, ...Array(12).fill(95), ...up(6, 150, 3)]), 'STAGE_2')!;
  assertEquals(long.phase, 'early');
});
Deno.test('a trend older than the history is shown as "more than"', () => {
  const a = stage2Age(line(up(78)), 'STAGE_2')!;
  assertEquals([a.phase, a.atLeast], ['late', true]);
  assertEquals(stage2Age(line(up(45)), 'STAGE_2'), null);
});
Deno.test('entry plan: levels of the app, none in Stages 3 and 4', () => {
  const b = { price: 95, resistance: 100, stage: 'STAGE_1', extended: false, benchmarkStage: 'STAGE_2', benchmarkName: 'S&P 500' };
  const p = entryPlan(b, true)!;
  assert(p.first.includes('101.00') && p.second.includes('100.00') && p.cancel.includes('98.00'));
  assertEquals(p.note, null);
  assert(entryPlan({ ...b, price: 104, stage: 'STAGE_2' }, true)!.first.includes('ya ha pasado'));
  assert(entryPlan({ ...b, benchmarkStage: 'STAGE_4' }, true)!.note!.includes('Etapa 4'));
  assert(entryPlan({ ...b, benchmarkStage: 'STAGE_1' }, true)!.note!.includes('Etapa 1'));
  assertEquals(entryPlan({ ...b, stage: 'STAGE_4' }, true), null);
  assertEquals(entryPlan({ ...b, resistance: null }, true), null);
});
Deno.test('week open on Mon-Thu scans, closed on Friday', () => {
  const mon = Date.UTC(2026, 11, 28) / 1000;
  assertEquals(weekOpenOn('2026-12-29', mon), true);
  assertEquals(weekOpenOn('2027-01-01', mon), false);
  assertEquals(weekOpenOn('2026-12-29', mon - 7 * 86400), false);
});
Deno.test('the warning says it is not a sell signal', () => {
  assert(warningText({ kind: 'lost', ma: 1, weeks: 1, since: 0, distPct: -2.34 }, true).includes('no una señal de venta'));
});
