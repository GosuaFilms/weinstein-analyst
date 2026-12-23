import { assertEquals } from 'jsr:@std/assert@1';
import { isSessionOpen } from './sessions.ts';

const at = (iso: string) => new Date(iso);

Deno.test('European stock is open in the European morning, when the US is closed', () => {
  // Wednesday 23 Dec 2026, 10:00 UTC = 11:00 Madrid, 05:00 New York
  assertEquals(isSessionOpen('SAN.MC', at('2026-12-23T10:00:00Z')), true);
  assertEquals(isSessionOpen('SAP.DE', at('2026-12-23T10:00:00Z')), true);
  assertEquals(isSessionOpen('AAPL', at('2026-12-23T10:00:00Z')), false);
});

Deno.test('US stock is open in the US afternoon, when Europe is closed', () => {
  // 19:00 UTC = 14:00 New York, 20:00 Madrid
  assertEquals(isSessionOpen('AAPL', at('2026-12-23T19:00:00Z')), true);
  assertEquals(isSessionOpen('BRK.B', at('2026-12-23T19:00:00Z')), true);
  assertEquals(isSessionOpen('SAN.MC', at('2026-12-23T19:00:00Z')), false);
});

Deno.test('the close is still evaluated shortly after the bell, not later', () => {
  // New York closes 16:00 = 21:00 UTC in winter
  assertEquals(isSessionOpen('AAPL', at('2026-12-23T21:15:00Z')), true);
  assertEquals(isSessionOpen('AAPL', at('2026-12-23T21:30:00Z')), false);
});

Deno.test('summer time is followed', () => {
  // 1 Jul 2026 (Wednesday): New York opens 09:30 EDT = 13:30 UTC
  assertEquals(isSessionOpen('AAPL', at('2026-07-01T13:20:00Z')), false);
  assertEquals(isSessionOpen('AAPL', at('2026-07-01T13:35:00Z')), true);
  // Madrid opens 09:00 CEST = 07:00 UTC
  assertEquals(isSessionOpen('ITX.MC', at('2026-07-01T07:05:00Z')), true);
});

Deno.test('weekends are closed, crypto never is', () => {
  assertEquals(isSessionOpen('AAPL', at('2026-12-26T18:00:00Z')), false);
  assertEquals(isSessionOpen('SAN.MC', at('2026-12-27T10:00:00Z')), false);
  assertEquals(isSessionOpen('BTC/USD', at('2026-12-26T18:00:00Z')), true);
  assertEquals(isSessionOpen('BTC-USD', at('2026-12-27T03:00:00Z')), true);
});
