/**
 * importedMeta.ts — who an imported compilation / X-Ref came from, and whether
 * a followed account has added or changed it since the reader last looked.
 * Mirrors mobile Immerse/src/utils/importedMeta.ts — change both.
 *
 * In-app only: a "New" / "Updated" pill on the row, no push. "Seen" is kept in
 * this browser (localStorage) — it only decides whether a label shows.
 *  - New      = a followed account's item the reader has never opened here.
 *  - Updated  = the publisher changed it after the reader last opened it.
 *  - Expanding the row marks it seen and the pill goes at once.
 *  - Unfollowing ends the pills; what was imported stays.
 *  - First run records everything already imported as seen.
 */

import { createClient } from '@/lib/supabase/client';

export interface ImportedInfo {
  communityId: string;
  ownerId: string;
  /** Full name, else @username, else null. */
  ownerName: string | null;
  updatedAt: string;
  followed: boolean;
}

export interface ImportedMeta {
  tags: Map<string, ImportedInfo>;
  xrefs: Map<string, ImportedInfo>;
}

export type Pill = 'new' | 'updated' | null;
export type SeenMap = Record<string, string>;

const SEEN_KEY = 'imported.seen.v1';

type Profile = { full_name?: string | null; username?: string | null } | null;

export function ownerLabel(p: Profile): string | null {
  const full = p?.full_name?.trim();
  if (full) return full;
  return p?.username ? `@${p.username}` : null;
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

export async function fetchImportedMeta(userId: string): Promise<ImportedMeta> {
  const supabase = createClient();
  const out: ImportedMeta = { tags: new Map(), xrefs: new Map() };
  const [tagSubs, xrefSubs, follows] = await Promise.all([
    supabase
      .from('community_tag_subscriptions')
      .select('community_tag_id, local_tag_id, community_tags(user_id, updated_at, profiles(full_name, username))')
      .eq('subscriber_id', userId),
    supabase
      .from('community_xref_subscriptions')
      .select('community_xref_id, local_xref_id, community_xrefs(user_id, updated_at, profiles(full_name, username))')
      .eq('subscriber_id', userId),
    supabase.from('community_user_follows').select('followed_user_id').eq('subscriber_id', userId),
  ]);
  // Failed read: say nothing rather than guess.
  if (tagSubs.error || xrefSubs.error || follows.error) return out;

  const followed = new Set((follows.data ?? []).map((f: { followed_user_id: string }) => f.followed_user_id));

  for (const r of (tagSubs.data ?? []) as any[]) {
    const ct = one<any>(r.community_tags);
    if (!r.local_tag_id || !ct) continue;
    out.tags.set(r.local_tag_id, {
      communityId: r.community_tag_id, ownerId: ct.user_id,
      ownerName: ownerLabel(one<any>(ct.profiles)), updatedAt: ct.updated_at,
      followed: followed.has(ct.user_id),
    });
  }
  for (const r of (xrefSubs.data ?? []) as any[]) {
    const cx = one<any>(r.community_xrefs);
    if (!r.local_xref_id || !cx) continue;
    out.xrefs.set(r.local_xref_id, {
      communityId: r.community_xref_id, ownerId: cx.user_id,
      ownerName: ownerLabel(one<any>(cx.profiles)), updatedAt: cx.updated_at,
      followed: followed.has(cx.user_id),
    });
  }
  return out;
}

export function loadSeen(): SeenMap | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? (JSON.parse(raw) as SeenMap) : null;
  } catch { return null; }
}

function saveSeen(m: SeenMap): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch { /* best effort */ }
}

/** First run: everything already imported counts as seen. */
export function ensureSeenBaseline(meta: ImportedMeta): SeenMap {
  const existing = loadSeen();
  if (existing) return existing;
  const base: SeenMap = {};
  for (const i of [...meta.tags.values(), ...meta.xrefs.values()]) base[i.communityId] = i.updatedAt;
  saveSeen(base);
  return base;
}

export function markSeen(info: ImportedInfo): SeenMap {
  const m = loadSeen() ?? {};
  if (m[info.communityId] === info.updatedAt) return m;
  m[info.communityId] = info.updatedAt;
  saveSeen(m);
  return m;
}

export function pillFor(info: ImportedInfo | undefined, seen: SeenMap): Pill {
  if (!info || !info.followed) return null;
  const was = seen[info.communityId];
  if (!was) return 'new';
  return info.updatedAt > was ? 'updated' : null;
}
