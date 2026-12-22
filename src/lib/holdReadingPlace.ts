'use client';

// Keep the reader's line where it is while something reflows the page (text
// size, margins, typeface). Browsers' own scroll anchoring is not enough:
// Safari has none, and Chrome's gives up on some style changes.

interface Anchor { el: Element; offset: number; gap: number }

/** The passage at the top of `scroller` and how far into it the top edge is.
 *  Null at the very top, which should simply stay the top. */
export function topPassage(scroller: HTMLElement): Anchor | null {
  if (scroller.scrollTop <= 0) return null;
  const top = scroller.getBoundingClientRect().top;
  const nodes = scroller.querySelectorAll('[id^="p-"]');
  let lo = 0, hi = nodes.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid].getBoundingClientRect().bottom > top) { found = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  if (found < 0) return null;
  const r = nodes[found].getBoundingClientRect();
  return {
    el: nodes[found],
    offset: r.height > 0 ? Math.max(0, Math.min(1, (top - r.top) / r.height)) : 0,
    gap: Math.max(0, r.top - top),
  };
}

/** `smooth` also replaces a glide already under way (a contents jump), which an
 *  instant scroll does not: Chrome carries on to the old target afterwards.
 *  Scroll so that `offset` of the way into `el` sits `gap` below the top edge. */
export function scrollToAnchor(scroller: HTMLElement, { el, offset, gap }: Anchor, behavior: ScrollBehavior = 'instant') {
  if (!el.isConnected) return;
  const r = el.getBoundingClientRect();
  const delta = r.top + offset * r.height - scroller.getBoundingClientRect().top - gap;
  if (behavior === 'smooth' || Math.abs(delta) > 1) scroller.scrollTo({ top: scroller.scrollTop + delta, behavior });
}

export function holdReadingPlace(change: () => void) {
  const scroller = typeof document === 'undefined' ? null
    : document.querySelector('.reader-page')?.parentElement ?? null;
  const anchor = scroller && topPassage(scroller);
  if (!scroller || !anchor) { change(); return; }
  // Off for the moment, or Chrome would correct for the same shift again.
  scroller.style.overflowAnchor = 'none';
  change();
  scrollToAnchor(scroller, anchor);
  const settled = scroller.scrollTop;
  requestAnimationFrame(() => requestAnimationFrame(() => { scroller.style.overflowAnchor = ''; }));
  // A newly chosen face reflows once more when it finishes loading.
  document.fonts?.ready.then(() => {
    if (Math.abs(scroller.scrollTop - settled) < 2) scrollToAnchor(scroller, anchor);
  });
}
