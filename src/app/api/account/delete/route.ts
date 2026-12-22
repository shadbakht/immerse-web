import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deleteAccountEverywhere } from '@/lib/accountDeletion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Deletes the signed-in person's own account; it takes no user id.
export async function POST() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

    await deleteAccountEverywhere({
      userId: user.id,
      userClient: supabase,
      admin: createAdminClient(),
      getStripe: () => new Stripe(process.env.STRIPE_SECRET_KEY!),
    });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error('[account/delete] failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'delete_failed' }, { status: 500 });
  }
}
