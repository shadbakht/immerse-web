/**
 * Keeps the Letter/A4 export choice on the account (profiles.export_paper), the
 * same model as reader_prefs: browser value first, then the account reconciles;
 * NULL = "never chosen", so only a stored browser pick may seed it. Guests (no
 * session) keep the pick in this browser only.
 */
import { createClient } from '@/lib/supabase/client';
import { getPaperChoice, setPaperChoice } from './exportShared';

async function currentUserId(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    return data.session?.user?.id ?? null;
  } catch { return null; }
}

/** Reconcile with the account; returns the paper choice now in force (null = follow region). */
export async function syncPaperWithAccount(): Promise<'letter' | 'A4' | null> {
  const userId = await currentUserId();
  if (!userId) return getPaperChoice();
  try {
    const supabase = createClient();
    const { data, error } = await supabase.from('profiles').select('export_paper').eq('id', userId).single();
    if (error) return getPaperChoice();
    const remote = data?.export_paper;
    if (remote === 'letter' || remote === 'A4') { setPaperChoice(remote); return remote; }
    const local = getPaperChoice();
    if (local) await supabase.from('profiles').update({ export_paper: local }).eq('id', userId);
    return local;
  } catch { return getPaperChoice(); }
}

/** Save a pick: in this browser always, and on the account when signed in. */
export async function savePaperChoice(css: 'letter' | 'A4'): Promise<void> {
  setPaperChoice(css);
  const userId = await currentUserId();
  if (!userId) return;
  try { await createClient().from('profiles').update({ export_paper: css }).eq('id', userId); } catch { /* local pick stands */ }
}
