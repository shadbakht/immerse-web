'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { loadCatalog, loadSlugMaps, bookAuthorName } from '@/lib/catalog';
import type { Catalog } from '@/lib/catalog';
import { ContextMenu, type MenuOption } from './ContextMenu';
import { useTranslation } from '@/contexts/LanguageProvider';
import ReadingRing from './ReadingRing';
import RecapTiles from './RecapTiles';
import { useAiRecap } from '@/lib/aiRecap';
import { loadRecaps } from '@/lib/readingRecaps';
import type { ReadingRecap } from '@/lib/recapRange';
import { countReadingUnits, describeTimeLeft } from '@/lib/timeLeft';

/** How many books Recently Viewed shows. Mobile's recentBooksMerge.ts has the
 *  same number (RECENT_BOOKS_LIMIT) — keep them equal. */
const RECENT_BOOKS_LIMIT = 20;

interface Stats {
  tags: number;
  notes: number;
  xrefs: number;
}

interface RecentBook {
  bookId:     string;   // Supabase UUID (for opening the reader)
  passageId:  string | null;
  title:      string;
  subtitle:   string;
  updatedAt:  string;
  fraction:   number;
  language:   string;
}

interface HomePanelProps {
  userId:      string;
  onOpenBook:  (bookId: string, passageId?: string) => void;
  onTabChange: (tab: string) => void;
}

export default function HomePanel({ userId, onOpenBook, onTabChange }: HomePanelProps) {
  const supabase = createClient();
  const { t, uiLanguage } = useTranslation();
  const [stats, setStats]           = useState<Stats>({ tags: 0, notes: 0, xrefs: 0 });
  const [recentBooks, setRecentBooks] = useState<RecentBook[]>([]);
  const [loading, setLoading]       = useState(true);
  // bookId → reading units (words; characters for zh/ja) left in the chapter.
  const [unitsLeft, setUnitsLeft] = useState<Record<string, number>>({});

  // The AI recap stands where the three count tiles were; switched off in Settings,
  // the tiles come back.
  const aiRecap = useAiRecap(supabase, userId || null);
  const [recaps, setRecaps] = useState<ReadingRecap[]>([]);

  useEffect(() => {
    load();
  }, [userId]);

  useEffect(() => {
    if (!userId || !aiRecap.enabled) return;
    let alive = true;
    loadRecaps(supabase, userId, rows => { if (alive) setRecaps(rows); }).catch(() => {});
    return () => { alive = false; };
    // supabase is a browser singleton.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, aiRecap.enabled]);

  async function load() {
    setLoading(true);
    try {
      const [
        { count: tagCount },
        { count: noteCount },
        { count: xrefCount },
        { data: progressData },
        catalog,
        { uuidToSlug },
      ] = await Promise.all([
        supabase.from('tags').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        supabase.from('notes').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        supabase.from('xrefs').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        supabase
          .from('reading_progress')
          .select('book_id, passage_id, updated_at, fraction')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(RECENT_BOOKS_LIMIT),
        loadCatalog(),
        loadSlugMaps(supabase),
      ]);

      setStats({ tags: tagCount ?? 0, notes: noteCount ?? 0, xrefs: xrefCount ?? 0 });

      if (progressData?.length) {
        const catalogBookMap = new Map(catalog.books.map(b => [b.id, b]));

        const recent: RecentBook[] = progressData.map(p => {
          // Prefer catalog title/subtitle (matches iOS exactly)
          const slug = uuidToSlug.get(p.book_id);
          const catBook = slug ? catalogBookMap.get(slug) : null;
          const title    = catBook?.title ?? '—';
          // The English Bible and its Apocrypha shelf read "The Bible", like their
          // citations ("— The Bible, John 3:16."). Held in step with mobile HomeScreen.
          const isEnBible = !!catBook && (catBook.id.startsWith('bible-kjv-') || catBook.categoryId === 'cat-christian-douay-rheims');
          const subtitle = !catBook ? '' : isEnBible ? t('citation.bible') : bookAuthorName(catalog, catBook);

          return {
            bookId:    p.book_id,
            passageId: p.passage_id ?? null,
            title,
            subtitle,
            updatedAt: p.updated_at,
            fraction:  p.fraction ?? 0,
            language:  catBook?.language ?? 'en',
          };
        }).filter(b => b.title !== '—');

        setRecentBooks(recent);
        loadTimeLeft(recent);
      }
    } finally {
      setLoading(false);
    }
  }

  // "12 min left in chapter": the words from the saved passage to the end of
  // its chapter (the passages sharing its chapter_label), counted after the
  // list paints. Finished books and books with no saved passage are skipped.
  async function loadTimeLeft(books: RecentBook[]) {
    const entries = await Promise.all(books.map(async (b): Promise<[string, number] | null> => {
      if (!b.passageId || b.fraction >= 0.995) return null;
      try {
        const { data: at } = await supabase
          .from('passages').select('chapter_label, sort_order').eq('id', b.passageId).maybeSingle();
        if (!at || at.chapter_label == null) return null;
        const { data: rest } = await supabase
          .from('passages').select('content')
          .eq('book_id', b.bookId).eq('chapter_label', at.chapter_label)
          .gte('sort_order', at.sort_order).order('sort_order').limit(5000);
        if (!rest?.length) return null;
        const units = rest.reduce((n, r) => n + countReadingUnits(r.content ?? '', b.language), 0);
        return [b.bookId, units];
      } catch {
        return null;
      }
    }));
    setUnitsLeft(Object.fromEntries(entries.filter((e): e is [string, number] => !!e)));
  }

  async function handleRemoveRecentBook(bookId: string) {
    try { await supabase.from('reading_progress').delete().eq('user_id', userId).eq('book_id', bookId); } catch {}
    setRecentBooks(prev => prev.filter(b => b.bookId !== bookId));
    setRecaps(prev => prev.filter(r => r.book_id !== bookId));
  }

  function formatDate(iso: string) {
    const d = new Date(iso);
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 3600)   return t('common.minutesAgo', { count: Math.floor(diff / 60) });
    if (diff < 86400)  return t('common.hoursAgo',   { count: Math.floor(diff / 3600) });
    if (diff < 604800) return t('common.daysAgo',    { count: Math.floor(diff / 86400) });
    // Month names come from the UI language, not the browser's, so the whole
    // row reads in one language.
    return d.toLocaleDateString(uiLanguage, { month: 'short', day: 'numeric' });
  }

  // Titled as in Continue reading below; the server's own can differ ("The Kitáb-i-Íqán").
  const titledRecaps = recaps.map(r => ({ ...r, title: recentBooks.find(b => b.bookId === r.book_id)?.title ?? r.title }));

  const statItems = [
    { label: t('home.tags'),  count: stats.tags,  color: '#3B82F6', tab: 'tags'  },
    { label: t('home.notes'), count: stats.notes, color: '#F59E0B', tab: 'notes' },
    { label: t('home.xrefs'), count: stats.xrefs, color: '#10B981', tab: 'xrefs' },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto px-8 py-10">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-[#E2EAF2] mb-8">{t('nav.home')}</h1>

        {loading ? (
          <div className="flex justify-center py-16">
            <div className="w-6 h-6 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {aiRecap.enabled ? (
              !!userId && recaps.length > 0 && <RecapTiles recaps={titledRecaps} onOpen={id => onOpenBook(id)} />
            ) : (
            <div className="grid grid-cols-3 gap-4 mb-10">
              {statItems.map(({ label, count, color, tab }) => (
                <button
                  key={label}
                  onClick={() => onTabChange(tab)}
                  className="bg-white dark:bg-[#1B2A38] rounded-2xl px-3 py-6 min-w-0 shadow-sm border border-gray-100 dark:border-[#2D4050] text-center hover:border-[#1B6B7B]/30 dark:hover:border-[#2D9DB3]/30 hover:shadow-md transition-all"
                >
                  <div className="text-5xl font-light text-gray-900 dark:text-[#E2EAF2] mb-1">{count}</div>
                  <div className="text-xs font-bold tracking-widest uppercase" style={{ color }}>
                    {label}
                  </div>
                </button>
              ))}
            </div>
            )}

            {/* Recently read */}
            <h2 className="text-sm font-semibold text-gray-400 dark:text-[#5C7A8E] uppercase tracking-widest mb-4">
              {t('common.openInReader')}
            </h2>
            {!userId ? (
              <div className="bg-white dark:bg-[#1B2A38] rounded-2xl border border-gray-100 dark:border-[#2D4050] shadow-sm px-6 py-8 text-center">
                <p className="text-sm text-gray-600 dark:text-[#8FA4B8] leading-relaxed mb-4">
                  {t('home.signInBlurb')}
                </p>
                <a
                  href="/login"
                  className="inline-block bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-2.5 px-6 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors text-sm"
                >
                  {t('common.signInCreate')}
                </a>
              </div>
            ) : recentBooks.length === 0 ? (
              <p className="text-sm text-gray-400 dark:text-[#5C7A8E]">{t('home.startReadingHint')}</p>
            ) : (
              <div className="space-y-1.5">
                {recentBooks.map(book => {
                  const menuOptions: MenuOption[] = [{
                    label: t('common.remove'),
                    icon: '✕',
                    color: 'danger',
                    onClick: () => handleRemoveRecentBook(book.bookId),
                  }];
                  return (
                    <div
                      key={book.bookId}
                      className="flex items-center bg-white dark:bg-[#1B2A38] rounded-xl shadow-sm border border-gray-100 dark:border-[#2D4050] hover:border-[#1B6B7B]/30 dark:hover:border-[#2D9DB3]/30 hover:bg-[#1B6B7B]/5 dark:hover:bg-[#2D9DB3]/5 transition-colors"
                    >
                      <button
                        onClick={() => onOpenBook(book.bookId, book.passageId ?? undefined)}
                        className="flex flex-1 min-w-0 items-center gap-4 text-start px-5 py-3"
                      >
                        <ReadingRing fraction={book.fraction} ringKey={book.bookId} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-gray-800 dark:text-[#D2DCE8] truncate">{book.title}</div>
                          {(book.subtitle || unitsLeft[book.bookId] !== undefined) && (
                            <div className="text-xs text-gray-400 dark:text-[#5C7A8E] mt-0.5 truncate">
                              {[book.subtitle, unitsLeft[book.bookId] !== undefined ? describeTimeLeft(t, unitsLeft[book.bookId], book.language) : null]
                                .filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="text-xs text-gray-300 dark:text-[#4A6478] shrink-0">{formatDate(book.updatedAt)}</div>
                      </button>
                      <div className="shrink-0 pe-2">
                        <ContextMenu options={menuOptions} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
