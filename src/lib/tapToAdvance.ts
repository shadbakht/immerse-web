'use client';

// "Tap to advance": on a touch screen, a tap near the bottom of the page moves
// down a screen. Per browser, off by default — mirrors mobile's
// hooks/useTapToAdvance.

import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'immerse_tap_to_advance';
const EVENT = 'tap-to-advance-changed';

/** The bottom share of the page that takes the tap. */
export const ADVANCE_ZONE = 0.2;

function read(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}
function set(on: boolean) {
  try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* private browsing */ }
  window.dispatchEvent(new Event(EVENT));
}
export function useTapToAdvance(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), set];
}

const noop = () => () => {};
/** This device has a touch screen; the setting means nothing without one. */
export function useHasTouch(): boolean {
  return useSyncExternalStore(noop, () => window.matchMedia('(any-pointer: coarse)').matches, () => false);
}

/** How far one advance scrolls: a screen, less two lines for the eye to land on. */
export function advanceDistance(pageHeight: number, lineHeight: number): number {
  return pageHeight - Math.min(2 * lineHeight, pageHeight * 0.25);
}

export function advancePage(scroller: HTMLElement) {
  const page = scroller.querySelector('.reader-page');
  const line = (page && parseFloat(getComputedStyle(page).lineHeight)) || 28;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  scroller.scrollBy({ top: advanceDistance(scroller.clientHeight, line), behavior: calm ? 'auto' : 'smooth' });
}
