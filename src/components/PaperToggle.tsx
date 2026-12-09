'use client';

import { useEffect, useRef, useState } from 'react';
import { currentPaper } from '@/lib/exportShared';
import { savePaperChoice, syncPaperWithAccount } from '@/lib/exportPaperSync';

/** Letter / A4 switch shown above the export formats. Defaults to the paper for
 *  the reader's region; the pick follows the account (browser only for guests). */
export function PaperToggle() {
  const [paper, setPaper] = useState<'letter' | 'A4'>(() => currentPaper().css);
  const touched = useRef(false);   // a tap during the account fetch must win
  useEffect(() => {
    syncPaperWithAccount().then(() => { if (!touched.current) setPaper(currentPaper().css); });
  }, []);
  const pick = (css: 'letter' | 'A4') => { touched.current = true; void savePaperChoice(css); setPaper(css); };
  return (
    <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-100 dark:border-[#2D4050]">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="text-gray-400 dark:text-[#5C7A8E]" aria-hidden>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
      </svg>
      <div className="flex rounded-md overflow-hidden border border-gray-200 dark:border-[#2D4050] text-xs" role="group">
        {(['letter', 'A4'] as const).map(css => (
          <button
            key={css}
            type="button"
            aria-pressed={paper === css}
            onClick={() => pick(css)}
            className={`px-2.5 py-1 transition-colors ${paper === css
              ? 'bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white'
              : 'text-gray-600 dark:text-[#B8C7D6] hover:bg-gray-50 dark:hover:bg-[#243040]'}`}
          >
            {css === 'letter' ? 'Letter' : 'A4'}
          </button>
        ))}
      </div>
    </div>
  );
}
