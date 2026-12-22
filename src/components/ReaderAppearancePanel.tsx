'use client';

// The reader's Aa button opens this: Settings' Reader Appearance section over
// the open book, so every change shows on the page being read. (Settings is a
// tab of its own, and going there would close the book.)

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import AppearanceSection from './AppearanceSection';
import { FONT_OPTIONS, applyFontSize, getStoredFontSize, type FontSize } from '@/lib/fontSize';

export default function ReaderAppearancePanel({ supabase, userId, onClose }: {
  supabase: SupabaseClient; userId: string | null; onClose: () => void;
}) {
  const [fontSize, setFontSize] = useState<FontSize>(getStoredFontSize);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function handleFontChange(size: FontSize) {
    setFontSize(size);
    applyFontSize(size);
    if (userId) supabase.from('profiles').update({ font_size: size }).eq('id', userId).then(() => {});
  }

  return (
    <>
      <div className="absolute inset-0 z-20" onClick={onClose} />
      <div className="absolute top-16 end-4 z-30 w-[400px] max-w-[calc(100%-2rem)] max-h-[calc(100%-5rem)] overflow-y-auto rounded-2xl shadow-xl">
        <AppearanceSection
          supabase={supabase}
          userId={userId}
          fontSize={fontSize}
          onFontChange={handleFontChange}
          fontOptions={FONT_OPTIONS}
          showSpecimen={false}
        />
      </div>
    </>
  );
}
