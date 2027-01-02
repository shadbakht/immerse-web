/**
 * Where the page rested, and for how long, while a book was open.
 *
 * The raw material for Home's AI recap. This only keeps time: the reading-recap edge
 * function decides what was read and what was skimmed (supabase/functions/reading-recap/
 * recap.ts), so both apps are judged alike. The saved bookmark is a separate matter, in
 * ReaderPanel. Copied from Immerse src/reader/readingTrail.ts — change both.
 */

/** [passage, seconds] in the order they were reached. */
export type Rest = [string, number];

/** A page that stays put for less than this is still moving. */
export const REST_MS = 1_500;

export function createReadingTrail(now: () => number = Date.now) {
  let stretches: Rest[][] = [[]]; // a jump starts a new one
  let here: { id: string; since: number } | null = null;
  let pausedAt: string | null = null;

  const settle = () => {
    if (!here) return;
    const ms = now() - here.since;
    const stretch = stretches[stretches.length - 1];
    const last = stretch[stretch.length - 1];
    // Time spent moving belongs to the page being left.
    if (last && (ms < REST_MS || last[0] === here.id)) last[1] += ms / 1000;
    else if (ms >= REST_MS) stretch.push([here.id, ms / 1000]);
    here = null;
  };

  return {
    /** The passage at the top of the page changed. */
    moved(id: string): void {
      if (pausedAt !== null) { pausedAt = id; return; }
      if (!id || here?.id === id) return;
      settle();
      here = { id, since: now() };
    },

    /** The reader is about to land somewhere they did not read their way to. */
    jumped(): void {
      settle();
      if (stretches[stretches.length - 1].length) stretches.push([]);
    },

    /** The app left the screen: stop the clock until `resume`. */
    pause(): void {
      if (pausedAt !== null) return;
      const id = here?.id ?? '';
      settle();
      pausedAt = id;
    },

    resume(): void {
      if (pausedAt === null) return;
      if (pausedAt) here = { id: pausedAt, since: now() };
      pausedAt = null;
    },

    /** Everything so far, once; the clock keeps running on the current passage. */
    take(): Rest[][] {
      const id = here?.id;
      settle();
      if (id) here = { id, since: now() };
      const out = stretches
        .filter(s => s.length)
        .map(s => s.map(([p, sec]): Rest => [p, Math.round(sec * 10) / 10]));
      stretches = [[]];
      return out;
    },
  };
}

export type ReadingTrail = ReturnType<typeof createReadingTrail>;
