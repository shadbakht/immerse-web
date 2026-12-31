'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from '@/contexts/LanguageProvider';
import { ADD_TO_DOCK, canAddToDock } from '@/lib/addToDock';
import { isStandalone } from '@/lib/useInstallPrompt';

const noSubscription = () => () => {};

/** Safari's stand-in for the sidebar's Install App button: same row, and
 *  clicking it opens a line saying where the menu item is. */
export default function AddToDockTip() {
  const { uiLanguage } = useTranslation();
  const [open, setOpen] = useState(false);
  const offered = useSyncExternalStore(
    noSubscription,
    () => canAddToDock(navigator.userAgent, navigator.maxTouchPoints, isStandalone()),
    () => false, // server render: never show
  );
  if (!offered) return null;
  const copy = ADD_TO_DOCK[uiLanguage] ?? ADD_TO_DOCK.en;
  return (
    <div>
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-5 py-3 text-sm text-white/70 hover:bg-white/5 hover:text-white transition-colors text-start"
      >
        <span className="w-6 flex items-center justify-center shrink-0">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="m7 10 5 5 5-5" />
            <path d="M5 21h14" />
          </svg>
        </span>
        {copy.label}
      </button>
      {open && (
        <p role="status" className="ps-14 pe-5 pb-3 text-xs leading-relaxed text-white/60">{copy.tip}</p>
      )}
    </div>
  );
}
