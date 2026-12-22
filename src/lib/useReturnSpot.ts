'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the "Back to where you were" pill stays up after a jump. */
export const RETURN_SPOT_MS = 10_000;

/** Where the reader was before a contents jump: a passage, and how far into it. */
export interface ReturnSpot { elementId: string; offset: number; gap: number }

/**
 * Mirrors mobile's hooks/useReturnSpot: offered for ten seconds; another jump
 * while it is up keeps the ORIGINAL spot and restarts the clock.
 */
export function useReturnSpot(bookId: string | undefined) {
  const [spot, setSpot] = useState<ReturnSpot | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    setSpot(null);
  }, []);

  const offer = useCallback((from: ReturnSpot | null) => {
    if (!from) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(clear, RETURN_SPOT_MS);
    setSpot(prev => prev ?? from);
  }, [clear]);

  useEffect(() => clear, [bookId, clear]);

  return { spot, offer, clear };
}
