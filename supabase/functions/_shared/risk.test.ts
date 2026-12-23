import { assertEquals } from 'jsr:@std/assert@1';
import { isRefuge, riskRegime } from './risk.ts';

Deno.test('a shelter asset counts only above a rising MM30', () => {
  assertEquals(isRefuge(3.2, 'rising'), true);
  assertEquals(isRefuge(3.2, 'flat'), false);
  assertEquals(isRefuge(-1, 'rising'), false);
  assertEquals(isRefuge(null, 'rising'), false);
});

Deno.test('regime from the number of shelter assets in an uptrend', () => {
  assertEquals(riskRegime([false, false, false, false]), 'RISK_ON');
  assertEquals(riskRegime([true, false, false, false]), 'RISK_ON');
  assertEquals(riskRegime([true, true, false, false]), 'MIXED');
  assertEquals(riskRegime([true, true, true, false]), 'RISK_OFF');
  assertEquals(riskRegime([true, true]), null); // too few assets read to say anything
});
