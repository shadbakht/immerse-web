'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { topPassage } from './holdReadingPlace';
import { createReadingTrail, type ReadingTrail } from './readingTrail';
import { saveTrail } from './readingRecaps';

/**
 * Records what is read on the page, for Home's AI recap. `userId` null = record nothing.
 * Returns what to call just before the page jumps (contents, search hit, "back").
 */
export function useReadingTrail({ supabase, scrollRef, bookId, userId }: {
  supabase: SupabaseClient;
  scrollRef: RefObject<HTMLElement | null>;
  bookId: string | null;
  userId: string | null;
}): () => void {
  const trailRef = useRef<ReadingTrail | null>(null);

  useEffect(() => {
    const box = scrollRef.current;
    if (!box || !bookId || !userId) return;
    const trail = createReadingTrail();
    trailRef.current = trail;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const look = () => {
      timer = null;
      const el = topPassage(box)?.el ?? box.querySelector('[id^="p-"]'); // null at the very top
      if (el) trail.moved(el.id.slice(2));
    };
    const onScroll = () => { timer ??= setTimeout(look, 200); };
    const store = () => saveTrail(supabase, userId, trail.take());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') trail.resume();
      else { trail.pause(); store(); }
    };

    look();
    if (document.visibilityState !== 'visible') trail.pause();
    box.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', store);
    return () => {
      if (timer) clearTimeout(timer);
      box.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', store);
      store();
      trailRef.current = null;
    };
    // supabase is a browser singleton; scrollRef is a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, userId]);

  return useCallback(() => trailRef.current?.jumped(), []);
}
