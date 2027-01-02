'use client';

// An on/off setting that follows the account — the counterpart to mobile's
// src/contexts/accountSwitch.tsx.
// Same sync rules as mobile's accountSwitch and as ./readerPrefs.ts, deliberately:
//
//   • a NULL profiles column = "never chosen" (no DB default). A browser
//     that has a stored choice seeds it; an untouched browser never writes.
//   • The device value applies immediately; the account value merges in after.
//   • Never write a fallback (what we show when nothing is chosen) to
//     the server.
//   • Guests are device-only.
// Failures are silent: supabase-js resolves with { error } rather than
// throwing, and the local value always stands.
//
// Settings and the reader are siblings under AppShell (see AppearanceSection's
// header), so each calls the hook and the instances stay in step through a window
// event — the same pattern as `appearance-changed`.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

const parse = (raw: string | null): boolean | null =>
  raw === 'true' ? true : raw === 'false' ? false : null;

export function createAccountSwitch({ storageKey, changedEvent, column, fallback }: {
  storageKey: string; changedEvent: string; column: string; fallback: boolean;
}) {
  /** The browser's stored choice, or null when this browser never chose. */
  function getStored(): boolean | null {
    if (typeof window === 'undefined') return null;
    try {
      return parse(localStorage.getItem(storageKey));
    } catch {
      return null;
    }
  }

  // Every instance on the page shares these. A save that had not settled when a
  // reconcile began (or that started during it) may not have reached the server
  // before that reconcile's SELECT ran, so the remote value it read can be stale.
  let savesStarted = 0;
  let savesSettled = 0;

  function storeLocal(enabled: boolean) {
    try {
      localStorage.setItem(storageKey, String(enabled));
    } catch { /* private browsing — the session still works, it just won't persist */ }
    window.dispatchEvent(new CustomEvent<boolean>(changedEvent, { detail: enabled }));
  }

  /**
   * Reconcile with the account. Resolves to the value that should show.
   * `isTouched` lets a caller veto applying the remote value when the user
   * changed the switch while the fetch was in flight.
   */
  async function init(
    supabase: SupabaseClient,
    userId: string | null,
    isTouched: () => boolean = () => false,
  ): Promise<boolean> {
    const local = getStored();
    if (!userId) return local ?? fallback;
    const settledAtStart = savesSettled;
    // Another instance (Settings ↔ reader, or another tab) chose while this
    // reconcile was running: its value is newer than whatever the fetch read.
    const choseElsewhere = () => savesStarted > settledAtStart || getStored() !== local;
    try {
      const { data, error } = await supabase
        .from('profiles').select(column).eq('id', userId).single();
      if (error) return local ?? fallback;

      const remote = (data as unknown as Record<string, boolean | null> | null)?.[column];
      if (remote == null) {
        // Never chosen on the account: seed only from a real device choice.
        const seed = getStored();
        if (seed !== null) {
          await supabase.from('profiles').update({ [column]: seed }).eq('id', userId);
        }
        return seed ?? fallback;
      }
      if (isTouched() || choseElsewhere()) return getStored() ?? fallback;
      const value = !!remote;
      if (value !== local) storeLocal(value);
      return value;
    } catch {
      return local ?? fallback;   // keep the device value
    }
  }

  /** Persist a choice on this browser and, when signed in, on the account. */
  async function save(supabase: SupabaseClient, userId: string | null, enabled: boolean) {
    storeLocal(enabled);
    if (!userId) return;
    savesStarted++;
    try {
      await supabase.from('profiles').update({ [column]: enabled }).eq('id', userId);
    } catch { /* local value stands */ } finally {
      savesSettled++;
    }
  }

  function useSwitch(supabase: SupabaseClient, userId: string | null) {
    const [enabled, setEnabledState] = useState(fallback);
    const [ready, setReady] = useState(false);
    // A slow profile fetch must not overwrite a choice made while it was in flight.
    const touched = useRef(false);

    // 1. Device value — applies first. Then follow changes from other instances
    //    (settings ↔ reader) and other tabs.
    useEffect(() => {
      const stored = getStored();
      if (stored !== null && !touched.current) setEnabledState(stored);
      setReady(true);
      const onChanged = (e: Event) => setEnabledState(!!(e as CustomEvent<boolean>).detail);
      const onStorage = (e: StorageEvent) => {
        if (e.key !== storageKey) return;
        const v = parse(e.newValue);
        if (v !== null) setEnabledState(v);
      };
      window.addEventListener(changedEvent, onChanged);
      window.addEventListener('storage', onStorage);
      return () => {
        window.removeEventListener(changedEvent, onChanged);
        window.removeEventListener('storage', onStorage);
      };
    }, []);

    // 2. Account value — reconciles after.
    useEffect(() => {
      if (!userId) return;
      let cancelled = false;
      init(supabase, userId, () => touched.current).then(v => {
        if (!cancelled && !touched.current) setEnabledState(v);
      });
      return () => { cancelled = true; };
      // supabase is a stable browser client; re-running on identity churn would refetch.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);

    const setEnabled = useCallback((next: boolean) => {
      touched.current = true;
      setEnabledState(next);
      void save(supabase, userId, next);
    }, [supabase, userId]);

    return { enabled, setEnabled, ready };
  }

  return { getStored, init, save, useSwitch };
}
