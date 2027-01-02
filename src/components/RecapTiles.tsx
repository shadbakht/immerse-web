'use client';

import { useRef, useState } from 'react';
import { useTranslation } from '@/contexts/LanguageProvider';
import { recapRangeLabel, recapWhen, type ReadingRecap } from '@/lib/recapRange';

/** Home's "Recap of what you read": what was last read, one tile per book, scrolled sideways.
 *  Mobile's twin is src/components/RecapTiles.tsx. */
export default function RecapTiles({ recaps, onOpen }: {
  recaps: ReadingRecap[];
  onOpen: (bookId: string) => void;
}) {
  const { t, uiLanguage } = useTranslation();
  const row = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  // The tile whose start edge is nearest the row's; measured, so it holds right-to-left too.
  function onScroll() {
    const box = row.current;
    if (!box) return;
    const rtl = getComputedStyle(box).direction === 'rtl';
    const edge = (el: Element) => { const r = el.getBoundingClientRect(); return rtl ? r.right : r.left; };
    const off = [...box.children].map(el => Math.abs(edge(el) - edge(box)));
    const atEnd = Math.abs(box.scrollLeft) + box.clientWidth >= box.scrollWidth - 2;
    setCurrent(atEnd ? off.length - 1 : off.indexOf(Math.min(...off)));
  }

  return (
    <section className="mb-10">
      <h2 className="text-sm font-semibold text-gray-400 dark:text-[#5C7A8E] uppercase tracking-widest mb-4">
        {t('home.recapTitle')}
      </h2>
      <div ref={row} onScroll={onScroll} className="flex gap-3 overflow-x-auto snap-x snap-mandatory [scrollbar-width:none]">
        {recaps.map(r => (
          <button
            key={r.book_id}
            onClick={() => onOpen(r.book_id)}
            className={`${recaps.length > 1 ? 'w-[88%]' : 'w-full'} shrink-0 snap-start flex flex-col text-start bg-white dark:bg-[#1B2A38] rounded-2xl border border-gray-100 dark:border-[#2D4050] p-5 hover:border-[#1B6B7B]/30 dark:hover:border-[#2D9DB3]/30 transition-colors`}
          >
            <span className="w-full flex items-baseline justify-between gap-4 mb-2">
              <span dir="auto" className="min-w-0 text-base font-medium text-[#1B6B7B] dark:text-[#2D9DB3]">{r.title}</span>
              <span className="shrink-0 text-xs text-gray-400 dark:text-[#5C7A8E]">{recapWhen(t, r.read_at, uiLanguage)}</span>
            </span>
            {r.recap ? (
              <>
                <span dir="auto" className="w-full text-[15px] leading-relaxed text-gray-800 dark:text-[#D2DCE8] mb-3">{r.recap}</span>
                <span className="mt-auto text-xs text-gray-400 dark:text-[#5C7A8E]">{recapRangeLabel(t, r)}</span>
              </>
            ) : (
              <span role="status" aria-label={t('home.recapWriting')} className="w-full animate-pulse">
                {['w-full', 'w-11/12', 'w-3/5'].map(w => (
                  <span key={w} className={`block h-3 my-2.5 rounded-full bg-gray-100 dark:bg-[#2D4050] ${w}`} />
                ))}
              </span>
            )}
          </button>
        ))}
      </div>
      {recaps.length > 1 && (
        <div aria-hidden="true" className="flex justify-center gap-1.5 mt-3">
          {recaps.map((r, i) => (
            <span key={r.book_id} className={`w-[7px] h-[7px] rounded-full ${i === current ? 'bg-[#1B6B7B] dark:bg-[#2D9DB3]' : 'bg-gray-200 dark:bg-[#2D4050]'}`} />
          ))}
        </div>
      )}
    </section>
  );
}
