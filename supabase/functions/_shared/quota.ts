// Server-side AI quotas per plan. The browser shows the same numbers
// (src/hooks/usePlan.ts PLAN_LIMITS) but only this check is authoritative —
// every analysis costs real money, so it can't rely on the client.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { jsonResponse } from './cors.ts';

export type Plan = 'free' | 'pro' | 'elite';
export type AiKind = 'analysis' | 'operation';

interface Quota { limit: number; per: 'month' | 'day' }

// Keep in sync with PLAN_LIMITS in src/hooks/usePlan.ts
export const AI_QUOTAS: Record<Plan, Record<AiKind, Quota>> = {
  free:  { analysis: { limit: 3,  per: 'month' }, operation: { limit: 0,  per: 'month' } },
  pro:   { analysis: { limit: 40, per: 'month' }, operation: { limit: 10, per: 'month' } },
  // "Unlimited" with a fair-use cap per day
  elite: { analysis: { limit: 15, per: 'day' },   operation: { limit: 15, per: 'day' } },
};

function admin() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

/** null when the user may run one more `kind`; otherwise a 402 Response to return as-is. */
export async function checkAiQuota(userId: string, kind: AiKind): Promise<Response | null> {
  const { data, error } = await admin().rpc('ai_usage_for', { p_user: userId });
  if (error) {
    // Never block paying users on a metering failure; log it instead
    console.error('[quota] usage lookup failed:', error.message);
    return null;
  }
  const usage = data as Record<string, number | string>;
  const plan = (['pro', 'elite'].includes(usage.plan as string) ? usage.plan : 'free') as Plan;
  const quota = AI_QUOTAS[plan][kind];
  const used = Number(usage[`${kind}_${quota.per}`] ?? 0);
  if (used < quota.limit) return null;
  // Extra analyses (invite a friend) are spent once the plan quota is used up
  if (kind === 'analysis' && Number(usage.bonus_left ?? 0) > 0) return null;

  return jsonResponse({
    error: plan === 'free' && quota.limit === 0
      ? 'Esta función requiere un plan de pago.'
      : `Has alcanzado el límite de tu plan (${quota.limit} ${quota.per === 'day' ? 'al día' : 'al mes'}).`,
    code: 'QUOTA_EXCEEDED',
    plan, kind, used, limit: quota.limit, per: quota.per,
  }, 402);
}

function planOf(usage: Record<string, number | string>): Plan {
  return (['pro', 'elite'].includes(usage.plan as string) ? usage.plan : 'free') as Plan;
}

function overQuotaResponse(plan: Plan, kind: AiKind, used: number, quota: Quota): Response {
  return jsonResponse({
    error: plan === 'free' && quota.limit === 0
      ? 'Esta función requiere un plan de pago.'
      : `Has alcanzado el límite de tu plan (${quota.limit} ${quota.per === 'day' ? 'al día' : 'al mes'}).`,
    code: 'QUOTA_EXCEEDED',
    plan, kind, used, limit: quota.limit, per: quota.per,
  }, 402);
}

/** Takes one unit of quota BEFORE the model is called, so several requests sent
 *  at once can't all pass the check and overshoot the plan. Returns the id of
 *  the usage row (null if metering failed: paying users are never blocked by
 *  that), or a 402 Response to return as-is. Call releaseAiUsage(id) when the
 *  generation fails, so failed calls don't use up the allowance. */
export async function reserveAiUsage(userId: string, kind: AiKind): Promise<{ id: number | null } | Response> {
  const over = await checkAiQuota(userId, kind);
  if (over) return over;

  const db = admin();
  const { data: row, error } = await db.from('ai_usage').insert({ user_id: userId, kind }).select('id').single();
  if (error || !row) {
    console.error('[quota] reserve failed:', error?.message);
    return { id: null };
  }
  const id = row.id as number;

  // Count again with our own row in: of N simultaneous requests only those that fit stay
  const { data, error: usageErr } = await db.rpc('ai_usage_for', { p_user: userId });
  if (usageErr) {
    console.error('[quota] usage lookup failed:', usageErr.message);
    return { id };
  }
  const usage = data as Record<string, number | string>;
  const plan = planOf(usage);
  const quota = AI_QUOTAS[plan][kind];
  const used = Number(usage[`${kind}_${quota.per}`] ?? 0);
  if (used <= quota.limit) return { id };

  // Over the plan quota: pay with an extra analysis (invite a friend) if any is left
  if (kind === 'analysis' && Number(usage.bonus_left ?? 0) > 0) {
    const { error: bonusErr } = await db.from('ai_usage').update({ from_bonus: true }).eq('id', id);
    if (!bonusErr) return { id };
  }
  await releaseAiUsage(id);
  return overQuotaResponse(plan, kind, used - 1, quota);
}

/** Gives back a unit taken with reserveAiUsage (the generation failed). Never throws. */
export async function releaseAiUsage(id: number | null): Promise<void> {
  if (id == null) return;
  const { error } = await admin().from('ai_usage').delete().eq('id', id);
  if (error) console.error('[quota] release failed:', error.message);
}

// ─── Plan gates and chat allowance ───────────────────────────────────────────

/** The user's plan as stored server-side (profiles.plan, only writable by the Stripe webhook). */
export async function getPlan(userId: string): Promise<Plan> {
  const { data, error } = await admin().from('profiles').select('plan').eq('id', userId).maybeSingle();
  if (error) console.error('[quota] plan lookup failed:', error.message);
  return (['pro', 'elite'].includes(data?.plan) ? data!.plan : 'free') as Plan;
}

/** null on Pro/Élite; otherwise a 403 Response to return as-is. */
export async function requirePaidPlan(userId: string): Promise<Response | null> {
  if ((await getPlan(userId)) !== 'free') return null;
  return jsonResponse({ error: 'Esta función requiere un plan de pago.', code: 'PLAN_REQUIRED' }, 403);
}

// Chat messages per day (UTC). The chat runs on the cheap model, but an open
// tap is still an open tap. Counted from usage_events, which requireUser
// writes for every call — so the message being checked is already in the count.
export const CHAT_DAILY_LIMIT: Record<Plan, number> = { free: 15, pro: 150, elite: 400 };

/** null when the user may send this chat message; otherwise a 402 Response to return as-is. */
export async function checkChatQuota(userId: string): Promise<Response | null> {
  const db = admin();
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const [plan, { count, error }] = await Promise.all([
    getPlan(userId),
    db.from('usage_events').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('event', 'chat').gte('created_at', dayStart.toISOString()),
  ]);
  if (error) {
    console.error('[quota] chat usage lookup failed:', error.message);
    return null;
  }
  const limit = CHAT_DAILY_LIMIT[plan];
  if ((count ?? 0) <= limit) return null;
  return jsonResponse({
    error: `Has alcanzado el límite diario de mensajes del chat (${limit}). Vuelve mañana${plan === 'free' ? ' o pasa a un plan de pago' : ''}.`,
    code: 'QUOTA_EXCEEDED', plan, kind: 'chat', used: count, limit, per: 'day',
  }, 402);
}

/** Records one successful generation, paid with an extra analysis when the
 *  plan quota is already used up. Never fails the request. */
export async function recordAiUsage(userId: string, kind: AiKind): Promise<void> {
  const db = admin();
  let fromBonus = false;
  if (kind === 'analysis') {
    const { data } = await db.rpc('ai_usage_for', { p_user: userId });
    const usage = (data ?? {}) as Record<string, number | string>;
    const plan = (['pro', 'elite'].includes(usage.plan as string) ? usage.plan : 'free') as Plan;
    const quota = AI_QUOTAS[plan][kind];
    fromBonus = Number(usage[`${kind}_${quota.per}`] ?? 0) >= quota.limit && Number(usage.bonus_left ?? 0) > 0;
  }
  const { error } = await db.from('ai_usage').insert({ user_id: userId, kind, from_bonus: fromBonus });
  if (error) console.error('[quota] record failed:', error.message);
}
