'use client';

import { useTranslation } from '@/contexts/LanguageProvider';

/**
 * The web's version of mobile's swipe-to-publish tip (mobile
 * components/SwipePublishHint): the web has no swipe, so the first private
 * Compilation / X-Ref's ⋮ button pulses (ContextMenu `attention`) and this
 * bubble floats under it, pointing at it. It hangs from the bottom of its row
 * (the row must be `relative`) and floats over the rows below. A click
 * anywhere on it closes it for good (lib/useFirstUseHint).
 */
export default function PublishMenuBubble({ text, onClose }: { text: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="absolute top-full end-2 z-30 w-72 max-w-[calc(100%-1rem)] -mt-1" role="status">
      {/* Pointer, under the ⋮ button at the row's end. */}
      <div
        aria-hidden
        className="absolute -top-1.5 end-4 w-3 h-3 rotate-45 bg-white dark:bg-[#1B2A38] border-s border-t border-gray-200 dark:border-[#2D4050]"
      />
      <button
        onClick={onClose}
        aria-label={`${text} ${t('common.close')}`}
        className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#1B2A38] border border-gray-200 dark:border-[#2D4050] shadow-lg text-start hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors"
      >
        {/* lucide `globe`, in the publish blue */}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-[#3B82F6]">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
          <path d="M2 12h20" />
        </svg>
        <span className="flex-1 text-[13px] leading-[18px] text-gray-600 dark:text-[#B8C7D6]">{text}</span>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true" className="shrink-0 text-gray-800 dark:text-[#E2EAF2]">
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
  );
}
