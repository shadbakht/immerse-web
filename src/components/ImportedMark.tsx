'use client';

import { DiscoverIcon } from '@/components/Icons';
import type { Pill } from '@/lib/importedMeta';

/**
 * The small mark after a compilation / X-Ref title: a mini Discover icon
 * (replaces the old globe). `published` is blue (the reader's own public
 * items) and solid, `imported` teal and hollow; imported rows also carry the owner's name and, for
 * followed owners, a New / Updated pill. One line tall — never makes a row
 * taller. Mirrors mobile's ImportedMark.
 */
export function ImportedMark({ kind, ownerName, pill, pillLabel, label }: {
  kind: 'published' | 'imported';
  ownerName?: string | null;
  pill?: Pill;
  pillLabel?: string;
  label?: string;
}) {
  const color = kind === 'published' ? '#5B8EC4' : '#1B6B7B';
  return (
    <span className="inline-flex items-center shrink min-w-0 ms-1.5" aria-label={label}>
      <DiscoverIcon size={15} color={color} filled={kind === 'published'} />
      {kind === 'imported' && !!ownerName && (
        <span className="ms-1 text-[11px] leading-[14px] text-gray-400 dark:text-[#5C7A8E] truncate max-w-[9rem]">{ownerName}</span>
      )}
      {kind === 'imported' && !!pill && !!pillLabel && (
        <span className={`ms-1 h-[14px] px-[5px] rounded-[7px] text-[9px] leading-[14px] font-bold text-white shrink-0 ${
          pill === 'new' ? 'bg-[#1B6B7B] dark:bg-[#2D9DB3]' : 'bg-[#5B8EC4]'}`}>{pillLabel}</span>
      )}
    </span>
  );
}
