// Sending what was read, and fetching Home's AI recaps — the counterpart to mobile's
// src/services/readingRecaps.ts. Trails wait in this browser until they are sent.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Rest } from './readingTrail';
import { localDay, type ReadingRecap } from './recapRange';

interface Session { kind: 'passage'; at: string; rests: Rest[] }

const MAX_WAITING = 60;
const PER_CALL = 20; // the function's own limit
const queueKey = (userId: string) => `immerse_reading_trail:${userId}`;

function readQueue(userId: string): Session[] {
  try { return JSON.parse(localStorage.getItem(queueKey(userId)) ?? '[]'); } catch { return []; }
}
function writeQueue(userId: string, sessions: Session[]) {
  try { localStorage.setItem(queueKey(userId), JSON.stringify(sessions)); } catch { /* private browsing */ }
}

/** Stored at once, so a closing tab loses nothing; sent after. */
export function saveTrail(supabase: SupabaseClient, userId: string, stretches: Rest[][]): void {
  if (!stretches.length) return;
  const at = new Date().toISOString();
  const sessions = stretches.map((rests): Session => ({ kind: 'passage', at, rests: rests.slice(-500) }));
  writeQueue(userId, [...readQueue(userId), ...sessions].slice(-MAX_WAITING));
  void sendTrails(supabase, userId);
}

let sending: Promise<void> = Promise.resolve();
/** Sends whatever is waiting; what fails to send stays for next time. */
export function sendTrails(supabase: SupabaseClient, userId: string): Promise<void> {
  sending = sending.then(async () => {
    for (let batch = readQueue(userId).slice(0, PER_CALL); batch.length; batch = readQueue(userId).slice(0, PER_CALL)) {
      const { error } = await supabase.functions.invoke('reading-recap', {
        body: { action: 'record', sessions: batch }, timeout: 15_000,
      });
      if (error) return;
      // Re-read: more may have been added, here or in another tab, while this was sent.
      const sent = new Set(batch.map(s => JSON.stringify(s)));
      writeQueue(userId, readQueue(userId).filter(s => !sent.has(JSON.stringify(s))));
      if (readQueue(userId).length && sent.has(JSON.stringify(readQueue(userId)[0]))) return; // storage refused the write
    }
  }).catch(() => {});
  return sending;
}

/**
 * The tiles, newest first. `show` may run twice: with what is already there (a book whose
 * first recap is being written has `recap: null`), then with the new recaps.
 */
export async function loadRecaps(
  supabase: SupabaseClient, userId: string, show: (rows: ReadingRecap[]) => void,
): Promise<void> {
  await sendTrails(supabase, userId);
  const day = localDay();
  const { data, error } = await supabase.rpc('my_reading_recaps', { p_day: day });
  if (error) return;
  const rows = (data ?? []) as ReadingRecap[];
  show(rows);
  if (!rows.some(r => r.due)) return;
  const res = await supabase.functions.invoke('reading-recap', { body: { action: 'write', day }, timeout: 40_000 });
  show(((!res.error && res.data?.recaps) || rows).filter((r: ReadingRecap) => r.recap));
}
