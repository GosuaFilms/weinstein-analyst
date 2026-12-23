// POST /functions/v1/stripe-webhook
// Handles Stripe webhook events to keep the user's plan in sync.
// Uses manual HMAC signature verification — no Stripe SDK needed.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { jsonResponse } from '../_shared/cors.ts';
import { planForPrice } from '../_shared/stripePrices.ts';
import { notifyAdmin } from '../_shared/telegram.ts';

const ACTIVE_STATUSES = new Set(['active', 'trialing']);

// Verify Stripe webhook signature manually (HMAC-SHA256)
// Stripe signature check (https://stripe.com/docs/webhooks#verify-manually):
// HMAC-SHA256 of "t.body", any of the v1 signatures may match (secret rotation),
// and the timestamp must be recent so a captured event can't be replayed later.
const TOLERANCE_SECONDS = 300;

async function verifyStripeSignature(body: string, signature: string, secret: string): Promise<boolean> {
  let timestamp = '';
  const signatures: string[] = [];
  for (const pair of signature.split(',')) {
    const [k, v] = pair.split('=');
    if (k === 't') timestamp = v ?? '';
    if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`));
  const computed = Array.from(new Uint8Array(mac)).map(b => b.toString(16).padStart(2, '0')).join('');
  return signatures.some((sig) => timingSafeEqual(computed, sig));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function setPlan(
  admin: ReturnType<typeof createClient>,
  userId: string | null,
  customerId: string | null,
  plan: 'free' | 'pro' | 'elite',
  subscriptionId?: string,
) {
  if (!userId && !customerId) return;
  const updates: Record<string, string | null> = { plan };
  if (subscriptionId) updates.stripe_subscription_id = subscriptionId;
  if (customerId)     updates.stripe_customer_id     = customerId;

  // A failed write must fail the webhook: Stripe then retries for days, instead
  // of a customer paying and staying on the free plan without anyone noticing.
  const query = admin.from('profiles').update(updates);
  const { data, error } = await (userId ? query.eq('id', userId) : query.eq('stripe_customer_id', customerId!)).select('id');
  if (error) throw new Error(`profile update failed: ${error.message}`);
  if (!data || data.length === 0) {
    const who = userId ? `user ${userId}` : `customer ${customerId}`;
    // An upgrade that reaches nobody is a paying customer left without their plan
    if (plan !== 'free') throw new Error(`no profile found for ${who}`);
    console.warn(`[stripe-webhook] downgrade to free: no profile for ${who} (account deleted?)`);
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405);

  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const supabaseUrl   = Deno.env.get('SUPABASE_URL')!;
  const serviceKey    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  if (!webhookSecret) return jsonResponse({ error: 'stripe not configured' }, 503);

  const body      = await req.text();
  const signature = req.headers.get('stripe-signature') ?? '';

  const valid = await verifyStripeSignature(body, signature, webhookSecret);
  if (!valid) {
    console.error('[stripe-webhook] invalid signature');
    return jsonResponse({ error: 'invalid signature' }, 400);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const event = JSON.parse(body) as { type: string; data: { object: any } };
  const admin = createClient(supabaseUrl, serviceKey);

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const userId       = session.client_reference_id ?? null;
        const customerId   = typeof session.customer === 'string' ? session.customer : session.customer?.id ?? null;
        const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
        if (session.mode === 'subscription') {
          const plan = session.metadata?.plan === 'elite' ? 'elite' : 'pro';
          await setPlan(admin, userId, customerId, plan, subscriptionId);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const sub        = event.data.object;
        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
        // Plan follows the subscription's price, so a switch in the billing portal is picked up
        const plan = ACTIVE_STATUSES.has(sub.status) ? planForPrice(sub.items?.data?.[0]?.price?.id) : 'free';
        const userId     = sub.metadata?.supabase_user_id ?? null;
        await setPlan(admin, userId, customerId, plan, sub.id);
        break;
      }
      case 'customer.subscription.deleted': {
        const sub        = event.data.object;
        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
        const userId     = sub.metadata?.supabase_user_id ?? null;
        await setPlan(admin, userId, customerId, 'free', sub.id);
        break;
      }
      default:
        break;
    }
  } catch (err) {
    console.error(`[stripe-webhook] error handling ${event.type}:`, err);
    await notifyAdmin(`🛑 <b>Alpha Stage · pago de Stripe sin aplicar</b>\n${event.type}: ${String((err as Error).message).slice(0, 300)}\nStripe lo reintentará solo.`);
    return jsonResponse({ error: 'handler error' }, 500);
  }

  return jsonResponse({ received: true });
});
