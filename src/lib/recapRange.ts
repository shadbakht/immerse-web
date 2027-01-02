/**
 * The two small lines on an AI recap tile: when it was read, and what it covers.
 * Copied from Immerse src/utils/recapRange.ts — change both.
 */
import type { TranslationKey, TranslateVars } from '@immerse/i18n';

export interface ReadingRecap {
  book_id: string;
  local_id: string | null;
  title: string;
  language: string;
  recap: string | null;
  read_at: string;
  due: boolean;
  unit: 'verse' | 'paragraph' | 'ang' | null;
  from_chapter: string | null;
  from_number: number | null;
  to_chapter: string | null;
  to_number: number | null;
  from_pid: string | null;
  to_pid: string | null;
  paragraphs: number | null;
  restarts: boolean | null;
}

type Translate = (key: TranslationKey, vars?: TranslateVars) => string;

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** "Chapter 37, verses 1–36" · "Abraham, paragraph 1 – Moses, paragraph 6" · "Paragraphs 23–48" */
export function recapRangeLabel(t: Translate, r: ReadingRecap): string {
  const numbers = (from: number, to: number) => {
    if (r.unit === 'ang') return from === to ? `Ang ${from}` : `Ang ${from}–${to}`;
    const verse = r.unit === 'verse';
    return from === to
      ? t(verse ? 'home.recapVerse' : 'home.recapParagraph', { number: from })
      : t(verse ? 'home.recapVerses' : 'home.recapParagraphs', { range: `${from}–${to}` });
  };
  const place = (chapter: string | null, range: string) =>
    (chapter && range ? t('home.recapPlace', { chapter, range }) : chapter || capitalize(range));

  const { from_chapter: a, to_chapter: b, from_number: from, to_number: to } = r;
  if (a !== b && a && b) {
    return `${place(a, from ? numbers(from, from) : '')} – ${place(b, to ? numbers(to, to) : '')}`;
  }
  // Numbers that start over somewhere unnamed would read "17–6": say how much instead.
  const unclear = r.restarts || a !== b || !from || !to || from > to;
  if (!unclear) return place(a, numbers(from, to));
  return a === b && a && !r.restarts ? a : place(a === b ? a : null, t('home.recapParagraphCount', { count: r.paragraphs ?? 1 }));
}

/** "Today" · "Yesterday" · "3 days ago" · a date once it is over a month old. */
export function recapWhen(t: Translate, readAt: string, locale: string, now = new Date()): string {
  const then = new Date(readAt);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.max(0, Math.round((midnight(now) - midnight(then)) / 86_400_000));
  if (days === 0) return t('home.recapToday');
  if (days === 1) return t('home.recapYesterday');
  if (days <= 30) return t('home.recapDaysAgo', { count: days });
  return then.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** The reader's own calendar day, YYYY-MM-DD: a recap is written at most once in it. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
