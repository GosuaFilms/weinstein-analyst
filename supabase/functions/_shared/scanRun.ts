// The nightly scan in batches. The data provider limits requests per minute and an edge
// function is cut at 150 s, so one run cannot always cover the 7 indices (on 2026-12-28 it
// was cut after four). Each index is stored as soon as it is scanned; the next batch picks
// up the ones still missing, and the batch that completes the list closes the day (public
// pages, track record, Telegram) exactly once.

/** No new index is started after this long. A batch that is cut only loses the index it was on;
 *  the last one closes the day, so it keeps more margin before the 150 s. */
export const startBudgetMs = (lastBatch: boolean) => (lastBatch ? 45_000 : 75_000);
/** Below this share of stocks with data, the index counts as not scanned and is retried. */
export const MIN_SCANNED = 0.8;

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

export interface IndexScan {
  rows: Row[];                  // Stage 2 rows, as saved in stage2_snapshots
  pages: Row[];                 // every stock with a price, any stage
  prices: [string, number][];
}

export interface RunState { scans: Map<string, IndexScan>; finished: boolean }

const PREFIX = 'stage2:run:';
const keyOf = (date: string, part: string) => `${PREFIX}${date}:${part}`;

// deno-lint-ignore no-explicit-any
export async function loadRun(db: any, date: string): Promise<RunState> {
  const { data, error } = await db.from('market_cache').select('key, payload').like('key', `${keyOf(date, '')}%`);
  if (error) throw new Error(`scan progress: ${error.message}`);
  const state: RunState = { scans: new Map(), finished: false };
  for (const r of (data ?? []) as { key: string; payload: unknown }[]) {
    const part = r.key.slice(keyOf(date, '').length);
    if (part === 'finished') state.finished = true;
    else state.scans.set(part, r.payload as IndexScan);
  }
  return state;
}

// deno-lint-ignore no-explicit-any
async function put(db: any, key: string, payload: unknown): Promise<void> {
  const { error } = await db.from('market_cache').upsert({ key, payload, fetched_at: new Date().toISOString() });
  if (error) throw new Error(`scan progress: ${error.message}`);
}

// deno-lint-ignore no-explicit-any
export const saveScan = (db: any, date: string, indexId: string, scan: IndexScan) => put(db, keyOf(date, indexId), scan);

/** Marks the day as closed and drops the progress kept from previous days. */
// deno-lint-ignore no-explicit-any
export async function finishRun(db: any, date: string): Promise<void> {
  await put(db, keyOf(date, 'finished'), { at: new Date().toISOString() });
  await db.from('market_cache').delete().like('key', `${PREFIX}%`).lt('key', keyOf(date, ''));
}

/** All the indices together, in `order`; a stock in several indices keeps one page with all of them. */
export function mergeScans(order: string[], scans: Map<string, IndexScan>): { stage2: Row[]; pages: Row[]; prices: Map<string, number> } {
  const stage2: Row[] = [];
  const pages = new Map<string, Row>();
  const prices = new Map<string, number>();
  for (const id of order) {
    const scan = scans.get(id);
    if (!scan) continue;
    stage2.push(...scan.rows);
    for (const [symbol, price] of scan.prices) prices.set(symbol, price);
    for (const p of scan.pages) {
      const seen = pages.get(p.symbol);
      if (seen) seen.index_ids.push(id);
      else pages.set(p.symbol, { ...p, index_ids: [id] });
    }
  }
  return { stage2, pages: [...pages.values()], prices };
}

/** Entries and exits against the previous scan, only for the indices present in both:
 *  an index missing from one of them says nothing about its stocks. */
export function diffScans<A extends { index_id: string; symbol: string }, B extends { index_id: string; symbol: string }>(
  today: A[], previous: B[], scannedToday: Iterable<string>,
): { newEntries: A[]; exits: B[] } {
  const key = (r: { index_id: string; symbol: string }) => `${r.index_id}:${r.symbol}`;
  const now = new Set(today.map(key)), before = new Set(previous.map(key));
  const scanned = new Set(scannedToday), had = new Set(previous.map((r) => r.index_id));
  return {
    newEntries: today.filter((r) => had.has(r.index_id) && !before.has(key(r))),
    exits: previous.filter((r) => scanned.has(r.index_id) && !now.has(key(r))),
  };
}
