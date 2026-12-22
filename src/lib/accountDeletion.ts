import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

// Settings → Delete Account, server side. Order matters:
//  1. Stop the Stripe subscription. The billing row goes with the account, so
//     afterwards nothing would link the person to what they are being charged
//     for. If this fails, nothing is deleted and they can try again.
//  2. delete_account(), the database function that removes every row.
//     (App versions up to 1.8.9 build 184 call it directly, without step 1,
//     so it refuses anyone whose web subscription is still running.)
//  3. Uploaded files, which the database function cannot reach.

const FILE_BUCKETS = ['avatars', 'user-imports'];
const ENDED = new Set<Stripe.Subscription.Status>(['canceled', 'incomplete_expired']);

function isMissing(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'resource_missing';
}

/** Cancels every subscription this customer still has. Throws if one may still be running. */
export async function stopStripeBilling(stripe: Stripe, customerId: string): Promise<void> {
  try {
    for await (const sub of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
      if (!ENDED.has(sub.status)) await stripe.subscriptions.cancel(sub.id);
    }
  } catch (err) {
    if (!isMissing(err)) throw err;   // no such customer: nothing to stop
  }
}

export async function deleteAccountEverywhere({ userId, userClient, admin, getStripe }: {
  userId: string;
  /** Signed in as the person: delete_account() deletes whoever calls it. */
  userClient: SupabaseClient;
  /** Service role. */
  admin: SupabaseClient;
  /** Only called when the person has a Stripe customer. */
  getStripe: () => Stripe;
}): Promise<void> {
  const { data: billing, error: billingError } = await admin
    .from('billing').select('stripe_customer_id').eq('user_id', userId).maybeSingle();
  if (billingError) throw billingError;
  if (billing?.stripe_customer_id) {
    await stopStripeBilling(getStripe(), billing.stripe_customer_id);
    // delete_account() refuses while the profile says a web subscription is
    // running, and Stripe's own webhook may be seconds away. (A lifetime
    // purchase is not a subscription and is left as it is.)
    const { error: statusError } = await admin
      .from('profiles').update({ stripe_subscription_status: 'canceled' })
      .eq('id', userId).neq('stripe_subscription_status', 'lifetime');
    if (statusError) throw statusError;
  }

  const { error } = await userClient.rpc('delete_account');
  if (error) throw error;

  // The account is gone by now, so a leftover file is logged, not reported.
  for (const bucket of FILE_BUCKETS) {
    try {
      const { data, error: listError } = await admin.storage.from(bucket).list(userId, { limit: 1000 });
      if (listError) throw listError;
      if (data?.length) {
        const { error: removeError } = await admin.storage.from(bucket).remove(data.map(f => `${userId}/${f.name}`));
        if (removeError) throw removeError;
      }
    } catch (err) {
      console.error(`[account/delete] could not clear ${bucket}`, err);
    }
  }
}
