import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient as createTokenClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deleteAccountEverywhere } from '@/lib/accountDeletion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Deletes the signed-in person's own account; it takes no user id. Web is
// signed in by cookie; the mobile app sends `Authorization: Bearer <token>`.
export async function POST(request: Request) {
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const supabase = token
      ? createTokenClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
          global: { headers: { Authorization: `Bearer ${token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : await createClient();
    const { data: { user } } = await supabase.auth.getUser(token);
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
