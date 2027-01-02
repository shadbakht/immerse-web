'use client';

// Whalie on/off on web — the counterpart to mobile's src/contexts/WhalieContext.tsx.
// Off until chosen; follows the account (see ../accountSwitch).

import { useEffect, useState } from 'react';
import type { ReaderThemeKey } from '../readerTypography';
import type { WhalePalette } from './whaleEngine';
import { createAccountSwitch } from '../accountSwitch';

export const WHALIE_STORAGE_KEY = 'immerse_whalie';

export const {
  getStored: getStoredWhalie, init: initWhalie, save: saveWhalie, useSwitch: useWhalie,
} = createAccountSwitch({
  storageKey: WHALIE_STORAGE_KEY, changedEvent: 'whalie-changed', column: 'whalie_enabled', fallback: false,
});

/**
 * Port of mobile src/utils/readerChrome.ts `whaliePaletteFor`:
 * light/quiet → paper, sepia → sepia, dark/night → night; system resolves first.
 */
export function whaliePaletteFor(themeKey: ReaderThemeKey, isDark: boolean): WhalePalette {
  const key = themeKey === 'system' ? (isDark ? 'dark' : 'light') : themeKey;
  if (key === 'sepia') return 'sepia';
  if (key === 'dark' || key === 'night') return 'night';
  return 'paper';
}

/** Whether the app is in dark mode (`.dark` on <html>), live. */
export function useDocumentDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains('dark'));
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return dark;
}
