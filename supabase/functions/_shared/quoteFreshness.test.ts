import { assertEquals } from 'jsr:@std/assert@1';
import { newerThanQuote } from './marketData.ts';

const at = (iso: string) => Date.parse(iso) / 1000;
// SAP, Wed 30 Dec 2026 14:05 Madrid: quote from Tuesday's close, weekly candle with today's price
const bars = { closes: [189.72, 195.22], timestamps: [at('2026-12-21T00:00:00Z'), at('2026-12-28T00:00:00Z')], fetchedAt: '2026-12-30T13:05:26.426Z' };
const quote = { close: '193.16', is_market_open: true, last_quote_at: at('2026-12-29T16:30:00Z') };

Deno.test("market open and yesterday's quote: the running week's price wins", () => {
  assertEquals(newerThanQuote(quote, bars), { price: 195.22, at: bars.fetchedAt });
});
Deno.test("today's quote stands", () => {
  assertEquals(newerThanQuote({ ...quote, last_quote_at: at('2026-12-30T13:04:00Z') }, bars), null);
});
Deno.test('market closed: the quote stands (last close)', () => {
  assertEquals(newerThanQuote({ ...quote, is_market_open: false }, bars), null);
});
Deno.test('same price, no quote, or no candle of this week: nothing to replace', () => {
  assertEquals(newerThanQuote({ ...quote, close: '195.22' }, bars), null);
  assertEquals(newerThanQuote(null, bars), null);
  assertEquals(newerThanQuote(quote, { ...bars, closes: [189.72], timestamps: [bars.timestamps[0]] }), null);
  assertEquals(newerThanQuote(quote, { closes: [], timestamps: [], fetchedAt: '' }), null);
});
