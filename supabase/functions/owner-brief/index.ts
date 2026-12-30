// POST /functions/v1/owner-brief
// Tuesday–Saturday 07:30 UTC via pg_cron. One private Telegram message to the
// owner (secret TELEGRAM_ADMIN_CHAT_ID) with what the night's jobs found and a
// warning when an app has stopped updating. Never writes to the public channel
// and never messages users.
//
// Auth: x-cron-secret. Body: {} → send · { dry_run: true } → return the text without sending.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { trySendTelegram } from '../_shared/telegram.ts';
import { buildOwnerBrief, type BriefInput } from '../_shared/ownerBrief.ts';

const DIP_PEAK_STATUS = 'https://suelo-y-techo.vercel.app/estado';

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return jsonResponse({ error: 'forbidden' }, 403);
  const body = await req.json().catch(() => ({})) as { dry_run?: boolean };

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const today = new Date().toISOString().slice(0, 10);
  // deno-lint-ignore no-explicit-any
  const maxDate = async (table: string): Promise<string | null> => ((await db.from(table).select('scan_date').order('scan_date', { ascending: false }).limit(1).maybeSingle()).data as any)?.scan_date ?? null;

  // Last night's scan: a manual refresh early this morning would leave rows of today without closing the day
  const lastScan = async (): Promise<string | null> => {
    const { data } = await db.from('stage2_snapshots').select('scan_date').lt('scan_date', today).order('scan_date', { ascending: false }).limit(1).maybeSingle();
    // deno-lint-ignore no-explicit-any
    return (data as any)?.scan_date ?? null;
  };

  const [scanDate, sectorDate, riskDate] = await Promise.all([lastScan(), maxDate('sector_ranking'), maxDate('risk_gauge')]);
  const adminEmail = (Deno.env.get('ADMIN_EMAILS') ?? '').split(',')[0]?.trim().toLowerCase();

  const [risk, breadth, indices, breakouts, entries, exits, owner, dipPeak] = await Promise.all([
    riskDate ? db.from('risk_gauge').select('name_es, refuge, kind, signal').eq('scan_date', riskDate) : Promise.resolve({ data: [] }),
    db.from('market_breadth').select('pct_above, pct_stage2, scan_date').eq('index_id', 'ALL').maybeSingle(),
    db.from('market_breadth').select('index_id, scan_date').neq('index_id', 'ALL'),
    scanDate ? db.from('base_breakouts').select('symbol, name').eq('detected_on', scanDate).is('failed_on', null) : Promise.resolve({ data: [] }),
    scanDate ? db.from('track_signals').select('symbol, name').eq('entry_date', scanDate) : Promise.resolve({ data: [] }),
    scanDate ? db.from('track_signals').select('symbol, name, exit_reason').eq('exit_date', scanDate) : Promise.resolve({ data: [] }),
    adminEmail ? db.from('profiles').select('id').eq('email', adminEmail).maybeSingle() : Promise.resolve({ data: null }),
    fetch(DIP_PEAK_STATUS, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  let portfolio: BriefInput['portfolio'] = null;
  // deno-lint-ignore no-explicit-any
  const ownerId = (owner.data as any)?.id as string | undefined;
  if (ownerId) {
    const { data: pos } = await db.from('portfolio_positions').select('exit_date').eq('user_id', ownerId);
    if (pos) portfolio = { open: pos.filter((p) => !p.exit_date).length, closed: pos.filter((p) => p.exit_date).length };
  }

  // deno-lint-ignore no-explicit-any
  const b = breadth.data as any;
  const input: BriefInput = {
    today, scanDate, sectorDate, riskDate,
    // deno-lint-ignore no-explicit-any
    indices: ((indices.data ?? []) as any[]).map((x) => ({ id: x.index_id, scanDate: x.scan_date })),
    // deno-lint-ignore no-explicit-any
    risk: ((risk.data ?? []) as any[]).filter((r) => r.kind !== 'ratio').map((r) => ({ name: r.name_es, refuge: !!r.refuge })),
    weakRatios: ((risk.data ?? []) as any[]).filter((r) => r.kind === 'ratio' && r.signal === 'weak').map((r) => r.name_es),
    breadth: b ? { pctAbove: b.pct_above != null ? Number(b.pct_above) : null, pctStage2: b.pct_stage2 != null ? Number(b.pct_stage2) : null, scanDate: b.scan_date } : null,
    // deno-lint-ignore no-explicit-any
    breakouts: (breakouts.data ?? []) as any[], entries: (entries.data ?? []) as any[],
    // deno-lint-ignore no-explicit-any
    exits: ((exits.data ?? []) as any[]).map((e) => ({ symbol: e.symbol, name: e.name, reason: e.exit_reason })),
    portfolio,
    dipPeakDate: typeof dipPeak?.actualizado === 'string' ? dipPeak.actualizado : null,
  };
  const text = buildOwnerBrief(input);
  if (body.dry_run) return jsonResponse({ ok: true, dry_run: true, text });

  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const chat = Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
  if (!token || !chat) return jsonResponse({ error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID missing' }, 500);
  const sent = await trySendTelegram(chat, text.slice(0, 3900), token);
  return jsonResponse({ ok: sent.ok, error: sent.error ?? null, chars: text.length }, sent.ok ? 200 : 502);
});
