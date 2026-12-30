// deno test --allow-env supabase/functions/_shared/marketFilter.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { marketAllowsBuying, marketRegionOf } from './marketFilter.ts';
import { signalType } from './breakouts.ts';

const ramp = (from: number, step: number, n: number) => Array.from({ length: n }, (_, i) => from + step * i);

Deno.test('above a rising MM30 → buying allowed', () => assertEquals(marketAllowsBuying(ramp(100, 1, 40)), true));
Deno.test('below the MM30 → not allowed', () => assertEquals(marketAllowsBuying([...ramp(100, 1, 40), 80]), false));
Deno.test('above a falling MM30 → not allowed', () => assertEquals(marketAllowsBuying([...ramp(200, -2, 40), 190]), false));
Deno.test('not enough history → unknown', () => assertEquals(marketAllowsBuying(ramp(100, 1, 33)), null));

Deno.test('each stock follows the index of its region', () => {
  assertEquals(['AAPL', 'BRK-B', 'SAN.MC', 'SAP.DE', 'AZN.L', '7203.T'].map(marketRegionOf), ['US', 'US', 'EU', 'EU', 'EU', null]);
});

Deno.test('signal type: breakout with volume, without it, or just Stage 2', () => {
  assertEquals(signalType(102, 100, 2), 'breakout_volume');
  assertEquals(signalType(102, 100, 1.9), 'breakout');
  assertEquals(signalType(102, 100, null), 'breakout');
  assertEquals(signalType(100.5, 100, 3), 'stage2'); // not 1 % above the base yet
  assertEquals(signalType(102, null, 3), 'stage2');
});
