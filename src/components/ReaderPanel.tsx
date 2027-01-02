'use client';

import { useEffect, useState, useRef, useCallback, useMemo, type ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import { pushNote, pushXref, deleteRemote, cleanupOrphanedSelection } from '@/lib/annotationSync';
import { buildCitation } from '@/lib/citationUtils';
import { classifyTabletLine } from '@/lib/tabletFrame';
import type { ReaderTarget, XRefPickFrom } from './AppShell';
import PanelSheet from './PanelSheet';
import TagPanel from './TagPanel';
import NotePanel from './NotePanel';
import AiPanel from './AiPanel';
import { ContextMenu, type MenuOption } from './ContextMenu';
import { TagIcon, NoteIcon, XRefIcon, SparklesIcon } from './Icons';
import { getLocalBook } from '@/lib/importedBooksDb';
import { resolveIsPro } from '@/lib/proStatus';
import { logEvent } from '@/lib/analytics';
import { loadCatalog, loadSlugMaps } from '@/lib/catalog';
import { useTranslation } from '@/contexts/LanguageProvider';
import { directionOf } from '@immerse/i18n';
import { applyReaderPrefs, getStoredPrefs, initReaderPrefs, setReaderMarginIcons } from '@/lib/readerPrefs';
import { collectPassages, getCachedBook, putCachedBook, type FetchPage, type OnPage } from '@/lib/bookFetch';
import { resolveTheme, scriptNeedsHeadingLetterSpacingDisabled, type ReaderPrefs } from '@/lib/readerTypography';
import { resolveSelectionPassages } from '@/lib/selectionRange';
import { fetchXrefSuggestions, type XrefSuggestion } from '@/lib/xrefSuggest';
import { seedCollapsedToc, TOC_EXPAND_ROW_BUDGET } from '@/lib/tocCollapse';
import { useFirstUseHint } from '@/lib/useFirstUseHint';
import FirstUseHint from './FirstUseHint';
import WhalieLayer from './WhalieLayer';
import BookFinishedDialog from './BookFinishedDialog';
import ReaderAppearancePanel from './ReaderAppearancePanel';
import { scrollToAnchor, topPassage } from '@/lib/holdReadingPlace';
import { useReturnSpot } from '@/lib/useReturnSpot';
import { ADVANCE_ZONE, advancePage, useTapToAdvance } from '@/lib/tapToAdvance';
import QuoteCardDialog from './QuoteCardDialog';
import ShareTooLongDialog from './ShareTooLongDialog';
import { fitsQuoteCard } from '@/lib/quoteCardLimit';
import { markBookFinished } from '@/lib/finishedBooks';
import { useDocumentDark, useWhalie, whaliePaletteFor } from '@/lib/whalie/whalie';
import { useAiRecap } from '@/lib/aiRecap';
import { useReadingTrail } from '@/lib/useReadingTrail';

interface Passage {
  id: string;
  content: string;
  chapter_label: string | null;
  section_title: string | null;
  paragraph_number: number | null;
  sort_order: number;
  // True when bahai.org marks this passage as the start of a new
  // excerpt/tablet with no heading of its own (an enlarged first letter
  // there — baked as a "kf" span in the mobile corpus HTML). Backfilled by
  // scripts/markExcerptDividersWeb.mjs; absent on every other passage.
  opens_excerpt?: boolean;
  // Footnote text scoped to THIS passage only ({displayNumber: text}), set by
  // the Immerse repo's scripts/syncCorpusParity.mjs and
  // scripts/backfillPassageFootnotes.mjs. Preferred over the book-wide
  // books.footnotes map (see resolveFootnoteText) because that map collides
  // when a book's footnote numbering resets per chapter/section — most books
  // don't have this column populated yet and fall through to the old map,
  // which is unaffected.
  footnotes?: Record<string, string> | null;
}

/**
 * Re-anchor fallback: when an annotation's target passage no longer exists in
 * this book (content moved during a re-ingest, or was edited away), find the
 * nearest still-valid passage by matching the quoted snapshot text instead of
 * defaulting straight to the book's top. `passages` is the book's full,
 * already-fetched passage list — no extra round-trip needed. Scores every
 * passage by how many of the snapshot's first ~12 significant words it
 * contains and returns the best match, requiring a healthy majority so a
 * false positive (landing somewhere unrelated) is very unlikely; a genuine
 * miss (content truly gone) returns null and the caller falls through to its
 * existing saved-progress/top default, same as before this existed.
 */
function findNearestPassageId(snapshotText: string, passages: Passage[]): string | null {
  const words = stripFootnoteMarkers(snapshotText) // footnote markers, if present in the snapshot
    .replace(/[“”‘’]/g, '"')
    .split(/\s+/)
    .map(w => w.toLowerCase().replace(/[.,;:!?"'()]/g, ''))
    .filter(w => w.length >= 3)
    .slice(0, 12);
  if (words.length === 0) return null;
  const minMatches = Math.max(3, Math.ceil(words.length * 0.6));
  let bestId: string | null = null;
  let bestScore = 0;
  for (const p of passages) {
    const content = (p.content || '').toLowerCase();
    const score = words.reduce((n, w) => n + (content.includes(w) ? 1 : 0), 0);
    if (score >= minMatches && score > bestScore) {
      bestId = p.id;
      bestScore = score;
    }
  }
  return bestId;
}

interface BookMeta {
  title: string;
  authorName: string;
  citationFormat: string;
  // BCP-47 tag from books.language. Optional because imported books are held in
  // IndexedDB and carry no language of their own; those fall back to English.
  language?: string;
  // Whether this book's catalog.json categoryId is under the Bahá'í tree —
  // gates the AI Summary disclaimer. Undefined/false for imported books,
  // which have no catalog entry.
  isBahai?: boolean;
  // Whether it is on the English Buddhist shelf, whose suttas carry verse as
  // \n-separated lines inside one passage (one stanza per passage, as the
  // mobile reader shows them with <br>) — those lines must not collapse.
  isBuddhist?: boolean;
  // Whether it is on a Jain shelf (en More › Jain, hi और › जैन, de Weiteres ›
  // Jainismus): every verse/sūtra is numbered, so an unnumbered body row is the
  // credit line, and the Samayasāra Nāṭaka's verses carry \n-separated lines.
  isJain?: boolean;
  /** Verse text on a shelf of another language: pt Tao Te Ching, hi Rāmcharitmānas. */
  isVerseShelf?: boolean;
}

/** catalog.json's categoryId for a book, by its Supabase uuid — resolved via the
 * uuid→slug map, then a catalog lookup by slug. Both are module-cached after
 * their first load, so repeat calls (one per book open) are effectively free. */
async function resolveCategoryId(uuid: string, supabase: ReturnType<typeof createClient>): Promise<string | undefined> {
  try {
    const [{ uuidToSlug }, catalog] = await Promise.all([loadSlugMaps(supabase), loadCatalog()]);
    const slug = uuidToSlug.get(uuid);
    return slug ? catalog.books.find(b => b.id === slug)?.categoryId : undefined;
  } catch {
    return undefined;
  }
}

function shelfFlags(categoryId: string | undefined): Pick<BookMeta, 'isBahai' | 'isBuddhist' | 'isJain' | 'isVerseShelf'> {
  return { isBahai: !!categoryId?.includes('bahai'), isBuddhist: !!categoryId?.startsWith('cat-buddhist'), isJain: !!categoryId?.includes('jain'), isVerseShelf: categoryId === 'cat-pt-more-chinese' || categoryId === 'cat-hi-hindu' };
}

/** A translator's colophon ("translated from the Pali by / Thanissaro Bhikkhu /
 * © 1999") — unnumbered, set small and muted, and never given the drop cap. */
/** Books whose tablets carry the Persian/Arabic frame lines (see src/lib/tabletFrame.ts). */
function isTabletScript(language: string | null | undefined): boolean {
  const base = (language ?? '').toLowerCase().split('-')[0];
  return base === 'fa' || base === 'ar';
}

/**
 * Books whose passages carry verse as \n-separated lines that must not collapse:
 * the English Buddhist and every Jain shelf, and all Persian and Russian books —
 * their web text gained real line breaks on 2026-11-17 (Persian poetry's two
 * half-lines, Russian prayers), where before the sync glued the lines together.
 * Other languages are left out on purpose: English prose carries stray \n that
 * reads as one paragraph today.
 */
export function keepsVerseLines(book: { isBuddhist?: boolean; isJain?: boolean; isVerseShelf?: boolean; language?: string } | null | undefined): boolean {
  if (!book) return false;
  return !!book.isBuddhist || !!book.isJain || !!book.isVerseShelf || /^(fa|ru)(-|$)/i.test(book.language ?? '');
}

export function isCreditPassage(
  p: { content: string; paragraph_number: number | null; chapter_label?: string | null; section_title?: string | null },
  opts: { jainShelf?: boolean } = {},
): boolean {
  if (p.paragraph_number) return false;
  if (/^translated (from|into)\b/i.test(p.content)) return true;
  // On a Jain shelf the only unnumbered rows are heading echoes and the credit,
  // whatever language the credit is written in (Hindi, German).
  return !!opts.jainShelf && p.content !== p.chapter_label && p.content !== p.section_title;
}

/**
 * Coerce `books.language` to a real BCP-47 tag.
 *
 * The server data is clean as of 2026-07-27: the column held 465 rows saying
 * `English` against 43 saying `en`, and was normalised in place (mobile had
 * been fixing the same mess twice over — a SQLite migration for existing
 * installs and a CASE in the ingester's INSERT — but nothing had ever touched
 * Supabase, and until the reader started reading the column nothing noticed).
 *
 * This is kept as a guard rather than deleted with the mess it was written for,
 * on two grounds. The `?? 'en'` is load-bearing regardless of how clean the
 * column is: `language` is optional because imported books live in IndexedDB
 * and carry no language at all, so this call site needs a default either way.
 * And nothing *enforces* the invariant — the column is free text with no CHECK
 * constraint, so it is one hand-written ingest script away from drifting again.
 *
 * What it buys is small and quiet: a bad value renders `lang="English"`, which
 * no browser resolves, so the font and hyphenation the attribute exists to
 * select are skipped with nothing shown to say so. The direction lookup would
 * survive the same bad value, but only because anything unrecognised falls to
 * left-to-right — luck that runs out the first time a right-to-left library is
 * written in as `Persian`.
 */
function bcp47(language: string | undefined): string {
  const raw = (language ?? '').trim().toLowerCase();
  if (!raw) return 'en';
  return raw === 'english' ? 'en' : raw;
}

// A chapter-opening body paragraph in a non-prayer book gets the drop-cap hook
// class. Two ways a chapter opens: the passage renders its own <p> with
// showChapter true (injected heading), or a preceding heading-echo row drew the
// eyebrow and this is the first real paragraph after it (pendingAfterHeading).
// Heading-echo rows render no <p>, so they are never eligible themselves.
// Prayer-style books use a centred layout where a floated initial would fight
// the centring. RTL/CJK are filtered in CSS (globals.css) off the .reader-page
// lang/dir, not here.
// Psalm 119's acrostic stanza headings ("נ NUN") — split out of their verses
// 2026-11-14 (mobile scripts/fixPsalm119Stanzas.mjs), shipped as unnumbered
// rows. Mobile styles the same line as p.subchapter-heading; this mirrors it.
// Matched on the exact 22 names (both editions' spellings), never a pattern
// loose enough to catch body text.
const PSALM_STANZA_RE = /^(?:[\u05D0-\u05EA] )?(?:ALEPH|BETH|GIMEL|DALETH|HE|VAU|VAV|ZAIN|CHETH|HETH|TETH|JOD|CAPH|LAMED|MEM|NUN|SAMECH|AIN|PE|TZADDI|TZADE|KOPH|RESH|SCHIN|TAU|TAV)$/;
export function isPsalmStanzaHeading(p: { paragraph_number?: number | null; content: string }): boolean {
  return !p.paragraph_number && PSALM_STANZA_RE.test(p.content.trim());
}

export function dropCapEligible(p: {
  showChapter: boolean;
  isPrayerStyle: boolean;
  isHeadingEcho: boolean;
  pendingAfterHeading: boolean;
  isLetterDate: boolean;
  isCredit?: boolean;
}): boolean {
  // A letter-date line ("26 February 1932") often sits between the eyebrow and
  // the first real paragraph (This Decisive Hour). It must not take the cap, and
  // it must not consume the pending-after-heading flag — the next real paragraph
  // gets the cap instead (the caller only clears the flag when applyDropCap).
  // A translator's credit line sits in the same spot and is skipped the same way.
  if (p.isPrayerStyle || p.isHeadingEcho || p.isLetterDate || p.isCredit) return false;
  return p.showChapter || p.pendingAfterHeading;
}

// Books whose TOC is genuinely two-level (chapter_label = chapter, section_title =
// sub-chapter). Opt-in by UUID so other books that use section_title for rubrics
// keep their flat TOC.
const NESTED_TOC_BOOKS = new Set<string>([
  '560e3d01-91f7-4cb6-9d88-5d9689ec353e', // The World Order of Bahá'u'lláh
  '19962b29-69bf-4c6a-b93c-7a885c50ad16', // Paris Talks (3 Parts → talks)
  '723f4d43-cb81-4e72-b6f0-c74211586048', // The Summons of the Lord of Hosts (Súriy-i-Haykal → 5 king tablets)
  '94f79149-ac9f-43b1-b004-20224eb7cb4c', // The Vishnu Purana
  'c40c3e99-32fc-418a-b12f-4df5b06951ca', // Riḍván 1992
  '9382e12a-96de-43d9-9212-1c05e6bf7f55', // Bahá'í Administration (Parts → dated letters)
  'd3be5d55-69cb-4c7d-af72-189674d35fbb', // Selections from the Writings of ‘Abdu’l‑Bahá (→ numbered passages)
  '119cf1f9-f486-48b0-95e2-674b6b2ca64b', // Citadel of Faith (→ titled cables)
  '005a7be7-043c-478c-aa58-aecb0f14c402', // Some Answered Questions (chapters → numbered/titled questions)
  '9212427c-7459-45d9-a28a-314bf4172b6b', // The Promulgation of Universal Peace (date ranges → individual talks)
  'a3bef0da-1ed5-41d6-9a70-d7a2fbac6ee0', // God Passes By (Periods → numbered chapters)
]);

// Books rendered in the centered "prayer book" style: a comma-joined chapter_label
// ("Section, Title") is split into a centered section divider + title, the
// section_title becomes a muted subtitle, and a trailing "—Author" line in the
// content renders as a right-aligned italic attribution. Mirrors the mobile reader.
const PRAYER_STYLE_BOOKS = new Set<string>([
  '0585a670-a168-49e5-a748-44c040ec33d4', // Bahá'í Prayers
]);

// Genuine two-level books (chapter_label = chapter, section_title = subchapter)
// that get the same centered divider + title layout — driven straight from the
// metadata columns (no comma-split, no attribution/rubric handling). Curated:
// only books with multiple passages per subchapter (not flat 1:1 books).
const PRAYER_LAYOUT_BOOKS = new Set<string>([
  '19962b29-69bf-4c6a-b93c-7a885c50ad16', // Paris Talks
  '723f4d43-cb81-4e72-b6f0-c74211586048', // The Summons of the Lord of Hosts
  '560e3d01-91f7-4cb6-9d88-5d9689ec353e', // The World Order of Bahá'u'lláh
  '94f79149-ac9f-43b1-b004-20224eb7cb4c', // The Vishnu Purana
  'c40c3e99-32fc-418a-b12f-4df5b06951ca', // Riḍván 1992
  '9382e12a-96de-43d9-9212-1c05e6bf7f55', // Bahá'í Administration
  'd3be5d55-69cb-4c7d-af72-189674d35fbb', // Selections from the Writings of ‘Abdu’l‑Bahá
  '119cf1f9-f486-48b0-95e2-674b6b2ca64b', // Citadel of Faith
  '005a7be7-043c-478c-aa58-aecb0f14c402', // Some Answered Questions
  '9212427c-7459-45d9-a28a-314bf4172b6b', // The Promulgation of Universal Peace
  'a3bef0da-1ed5-41d6-9a70-d7a2fbac6ee0', // God Passes By
]);

// Books whose chapters hold several tablets/selections running together with no
// heading between them — the reader draws a hairline divider where the tablet's
// own paragraph numbering resets (leading digit in content) or an unnumbered
// invocation line follows a numbered paragraph. Mirrors the mobile reader's
// section dividers. Opt-in by UUID: the leading-digit heuristic is only safe
// for books ingested with per-tablet "td" numbers baked into the content.
const TABLET_DIVIDER_BOOKS = new Set<string>([
  '10dbae1f-449a-4131-bd7c-ee2d2db0bf96', // Days of Remembrance
]);

// Leading per-tablet number baked into content, e.g. "12Within this Paradise…".
const LEADING_TD_RE = /^(\d+)(?=\D)/;

// Books whose content carries the per-tablet number GLUED to the text
// ("1Proclaim unto the celestial…"). The mobile reader hides these inline
// numbers and mirrors them into the margin; do the same here: strip from the
// body, show as the margin number. Tight pattern (digit run followed directly
// by a capital or opening quote) so legitimate leading numbers are untouched.
const TD_NUMBER_BOOKS = new Set<string>([
  '10dbae1f-449a-4131-bd7c-ee2d2db0bf96', // Days of Remembrance
  '818d9db5-11e2-4037-ab7a-96197a01e3d6', // Gems of Divine Mysteries
]);
const GLUED_TD_RE = /^(\d{1,3})(?=[“‘"A-Z])/;

// Trailing attribution at the end of a prayer paragraph, e.g. "\n—Bahá'u'lláh".
const ATTRIBUTION_RE = /\n(—(?:Bahá’u’lláh|The Báb|‘Abdu’l-Bahá|Shoghi Effendi)[^\n]{0,4})\s*$/;

// Books whose passage content carries \n paragraph breaks that should render as
// spaced paragraphs (same treatment as prayers, without the prayer styling).
// Content gets its newlines from syncCorpusParity's <br> → \n conversion; the
// mobile reader inserts the same newline into its DOM, so offsets stay aligned.
const PARAGRAPH_BREAK_BOOKS = new Set<string>([
  '37336237-1959-4a2d-8e72-76270ac25c4c', // Bahíyyih Khánum
  'd48c5bd5-ae8c-4f39-992b-1dbc6764f5d4', // Compilation of Compilations: Volume 1
  '9c0a3162-dd2e-4db2-bcc8-80eab4135dfe', // Compilation of Compilations: Volume 2
  '52384e3e-0ae7-4f17-b4a9-b2b5f60a6a3c', // Compilation of Compilations: Volume 3
  '130e2248-e1fd-484c-bd45-aeb476214c01', // Messages to the Bahá'í World
  '008c6efa-027a-47cb-bff9-7c6b79dac323', // Bahá'í World Faith ('Abdu'l-Bahá's section)
  'd1aa7400-52f0-4e27-b610-35b918935507', // Directives from the Guardian
  '321083c9-6a94-41ca-8a2c-5ec8ae7b968c', // Foundations of World Unity
  'd5fa46a3-b623-4f35-abef-7bbe6a633eaf', // Messages to America
  'dfa58bb7-d184-4482-a1b5-8ba4f606e260', // Proclamation of Bahá'u'lláh
  '51f3331c-57f4-4d3c-bb64-72d6e4621fb4', // Dear Co-worker
  '05ae913a-b19a-4c20-a90c-131d563e49c3', // Japan Will Turn Ablaze!
  '211fb90b-a166-48b4-8259-db613cd8083e', // Light of Divine Guidance vol. 1
  '5c9bde55-9e6e-48c3-947c-2a4ece6dabf3', // Light of Divine Guidance vol. 2
  '4cc95413-f5f8-4c64-ada2-8225c0ac4e72', // Letters from the Guardian to Australia & NZ
  '83b3c2fd-8a50-482a-83bf-20dd5db30306', // High Endeavours
  '467562f7-7d4b-41ff-8a77-ce700a2ca9e5', // Dawn of a New Day
  'ae2f91f3-24f2-4e62-97f3-321412c9347a', // Unfolding Destiny
  '81309f9d-edc3-4796-85a6-bb7a1a364481', // Messages to Canada
  '76043a9e-6723-45f7-bf59-1bf45b1603f0', // Divine Philosophy
  'b7ac6051-d0f4-447f-af03-77d488d77246', // Turning Point for All Nations
  'bb317a9a-3394-4f11-bce0-bb6fcb4b3110', // Constitution of the UHJ
  'b34a0f91-1552-4d73-b177-6fabf64281c9', // Prosperity of Humankind
  // Jul 2026 batch 2 — had annotations; selections re-anchored after re-sync
  'ae11fd3c-45b8-4683-8c57-8c33f19fedfb', // Prayers and Meditations
  '07f903ff-3dfe-452e-9a6e-93f33bba334b', // Tablets of Bahá'u'lláh (after the Kitáb-i-Aqdas)
  '1489c42a-ee8b-4a9c-a527-11e7a8c2afff', // 'Abdu'l-Bahá in London
  '54f5ee1f-594b-490e-ae9e-f3f899cc7092', // Arohanui
]);

interface TocEntry {
  label: string;
  passageId: string;
  depth?: number;
}

// How long the one-time margin-marker tip stays before fading on its own.
const MARGIN_HINT_MS = 8000;

interface SelectionBar {
  x: number;
  y: number;
  text: string;
  startPassageId: string;
  endPassageId: string;
  startOffset: number;
  endOffset: number;
}

interface ReaderPanelProps {
  target: ReaderTarget;
  userId: string;
  onOpenBook?: (bookId: string, passageId?: string, passageSnapshot?: string) => void;
  xrefPickFrom?: XRefPickFrom | null;
  onStartXrefPick?: (from: XRefPickFrom) => void;
  onXrefPickDone?: () => void;
  // AI cross-reference suggestions (v2.0 Phase 6) — state lifted to AppShell so
  // the sheet survives navigation to a candidate's book and a cancelled pick.
  xrefSuggestions?: XrefSuggestion[] | null;
  setXrefSuggestions?: (s: XrefSuggestion[] | null) => void;
  xrefSuggestSource?: { passageId: string; bookId: string } | null;
  setXrefSuggestSource?: (s: { passageId: string; bookId: string } | null) => void;
  /** Opens the Library (the end-of-book panel's "Choose your next book"). */
  onOpenLibrary?: () => void;
}

// Prayer paragraph break: each newline in a prayer body is a source paragraph
// boundary. Keep the newline character in the DOM (selection offsets follow
// textContent) but collapse it inside a fixed-height block spacer so
// consecutive paragraphs get real vertical space instead of a bare line break.
function renderPrayerText(text: string, kp: string) {
  const segs = text.split('\n');
  if (segs.length === 1) return <span key={kp}>{text}</span>;
  return (
    <span key={kp}>
      {segs.map((seg, i) => (
        <span key={i}>
          {i > 0 && <span className="block h-[1em] whitespace-normal">{'\n'}</span>}
          {seg}
        </span>
      ))}
    </span>
  );
}

// Remove bracketed footnote numbers — ASCII, Persian (۰-۹) and Arabic-Indic (٠-٩) —
// from text that is matched against the document or shown outside the reader
// (snapshots, xref suggestions, xref source text). These have no per-passage note
// context, so unlike splitFootnoteMarkers every bracketed number goes.
export function stripFootnoteMarkers(text: string): string {
  return text.replace(/\[[0-9\u06F0-\u06F9\u0660-\u0669]+\]/g, '');
}

type FootnoteSegment = { text: string } | { marker: string };

// Split text into plain runs and footnote markers.
//
// An ASCII [N] is always a marker (unchanged behaviour). A [N] written in
// Persian (۰-۹) or Arabic-Indic (٠-٩) digits is a marker ONLY when the passage
// actually has a footnote for that number: `\d` never matched those digits, so
// fa/ar footnotes were never tappable — but a literal Persian "[۱]" can also be a
// compilation reference number, which must stay plain text (bahai.org
// formatting), and the two look identical. Having a note for it is what tells
// them apart.
export function splitFootnoteMarkers(text: string, hasNote: (n: string) => boolean): FootnoteSegment[] {
  const out: FootnoteSegment[] = [];
  let run = '';
  for (const part of text.split(/(\[[0-9\u06F0-\u06F9\u0660-\u0669]+\])/g)) {
    const m = part.match(/^\[([0-9\u06F0-\u06F9\u0660-\u0669]+)\]$/);
    const isMarker = !!m && (/^[0-9]+$/.test(m[1]) || hasNote(m[1]));
    if (isMarker) {
      if (run) { out.push({ text: run }); run = ''; }
      out.push({ marker: m![1] });
    } else {
      run += part;
    }
  }
  if (run) out.push({ text: run });
  return out;
}

// Render a text fragment, turning [N] markers into tappable footnote sups.
function renderFootnotes(text: string, onFootnoteClick: (n: string) => void, kp: string, prayerBreaks?: boolean, hasNote: (n: string) => boolean = () => false) {
  return splitFootnoteMarkers(text, hasNote).map((seg, i) => {
    if ('marker' in seg) {
      const n = seg.marker;
      // No note text (most Pali Canon books' source never had it): the number stays, as the
      // same characters so highlights don't shift, but it is not a link to nothing.
      if (!hasNote(n)) return <sup key={kp + i} className="text-[11px] opacity-60 ms-0.5 select-none">{n}</sup>;
      return (
        <sup
          key={kp + i}
          onClick={e => { e.stopPropagation(); onFootnoteClick(n); }}
          className="text-[11px] font-bold underline text-[color:var(--reader-footnote,#4F8AE6)] ms-0.5 cursor-pointer hover:opacity-75 select-none"
          title={`Footnote ${n}`}
        >
          {n}
        </sup>
      );
    }
    return prayerBreaks ? renderPrayerText(seg.text, kp + i) : <span key={kp + i}>{seg.text}</span>;
  });
}

// Resolve a tapped footnote's text: prefer the passage's own scoped map
// (immune to numbering resets), fall back to the book-wide map that every
// book not yet migrated to per-passage footnotes still relies on.
export function resolveFootnoteText(
  passage: { footnotes?: Record<string, string> | null },
  num: string,
  bookFootnotes: Record<string, string>,
): string {
  // Books whose printed marker is itself bracketed ("[1]" — Tablets of
  // Bahá'u'lláh and 15 other English books) were synced with keys "[1]" while
  // the tap hands us "1": try both spellings.
  const alt = `[${num}]`;
  return passage.footnotes?.[num] ?? passage.footnotes?.[alt] ?? bookFootnotes[num] ?? bookFootnotes[alt] ?? '';
}

function PassageContent({ text, onFootnoteClick, hasFootnote, highlight, highlightExact, prayerBreaks }: { text: string; onFootnoteClick: (n: string) => void; hasFootnote?: (n: string) => boolean; highlight?: string; highlightExact?: boolean; prayerBreaks?: boolean }) {
  const clean = text.replace(/\/\*[^*]*\*\//g, '');
  if (highlight && highlightExact) {
    // A tap-and-hold quote (Compilations/Notes/XRef/Discover) or a daily-verse
    // notification carries its own verbatim text, so highlight it as ONE
    // contiguous run — never the word-scatter match below, which would tint
    // every recurrence of each individual word in the quote instead of just
    // the quote itself. If the literal text can't be found (content moved or
    // was edited since the quote was made), fall through to normal rendering
    // rather than guess at a partial/word-level match.
    const plain = clean.replace(/<\/?em>/g, '');
    const idx = plain.indexOf(highlight.trim());
    if (idx !== -1) {
      const q = highlight.trim();
      const before = plain.slice(0, idx);
      const match  = plain.slice(idx, idx + q.length);
      const after  = plain.slice(idx + q.length);
      return (
        <>
          {prayerBreaks ? renderPrayerText(before, 'eb') : <span>{before}</span>}
          <mark className="search-highlight rounded px-0.5">{match}</mark>
          {prayerBreaks ? renderPrayerText(after, 'ea') : <span>{after}</span>}
        </>
      );
    }
  } else if (highlight) {
    const plain = clean.replace(/<\/?em>/g, '');
    const words = highlight.trim().split(/\s+/).filter(Boolean);
    const pattern = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    const parts = plain.split(pattern);
    return (
      <>
        {parts.map((part, i) =>
          pattern.test(part)
            ? <mark key={i} className="search-highlight rounded px-0.5">{part}</mark>
            : prayerBreaks ? renderPrayerText(part, `h${i}`) : <span key={i}>{part}</span>
        )}
      </>
    );
  }
  const segs = clean.split(/<em>([\s\S]*?)<\/em>/g);
  return (
    <>
      {segs.map((seg, i) =>
        i % 2 === 1
          ? <em key={`i${i}`}>{renderFootnotes(seg, onFootnoteClick, `i${i}-`, prayerBreaks, hasFootnote)}</em>
          : <span key={`n${i}`}>{renderFootnotes(seg, onFootnoteClick, `n${i}-`, prayerBreaks, hasFootnote)}</span>
      )}
    </>
  );
}

interface TagQuote {
  id: string;
  text: string;
  citation: string;
  bookId: string | null;
  passageId: string;
}

interface XrefViewEntry {
  xrefId: string;
  thisSelectionId: string;
  thisSnapshotText: string;
  thisStartOffset: number;
  thisEndOffset: number;
  otherPassageId: string;
  otherSnapshotText: string;
  otherBookId: string | null;
  otherBookTitle: string;
  otherCitation: string;
}

// A tag row in the tags view panel: tap to reveal its quotes + subtags (collapsed),
// with a rotating chevron — mirrors the mobile reader tag panel.
function TagViewNode({ tag, allTags, depth, fetchQuotes, onOpenBook }: {
  tag: { id: string; name: string };
  allTags: Array<{ id: string; name: string; parent_id: string | null }>;
  depth: number;
  fetchQuotes: (tagId: string) => Promise<TagQuote[]>;
  onOpenBook?: (bookId: string, passageId: string, passageSnapshot?: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [quotes, setQuotes] = useState<TagQuote[] | null>(null);
  const children = allTags.filter(t => t.parent_id === tag.id);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && quotes === null) {
      try { setQuotes(await fetchQuotes(tag.id)); } catch { setQuotes([]); }
    }
  }

  return (
    <div>
      <button
        onClick={toggle}
        className="w-full flex items-center gap-2 py-2.5 pe-4 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors text-start"
        style={{ paddingLeft: 20 + depth * 18 }}
      >
        <TagIcon size={16} />
        <span className="flex-1 text-sm font-medium text-gray-800 dark:text-[#D2DCE8] truncate">{tag.name}</span>
        <span className={`text-gray-400 dark:text-[#5C7A8E] text-sm shrink-0 transition-transform duration-150 inline-block ${open ? 'rotate-90' : ''} rtl:-scale-x-100`}>›</span>
      </button>
      {open && (
        <div>
          <div style={{ paddingLeft: 20 + depth * 18 + 24 }} className="pe-4">
            {quotes === null ? (
              <p className="py-1.5 text-xs text-gray-400 dark:text-[#5C7A8E]">{t('common.loading')}</p>
            ) : quotes.length === 0 ? (
              <p className="py-1.5 text-xs text-gray-400 dark:text-[#5C7A8E]">{t('reader.noQuotesFiled')}</p>
            ) : (
              <div className="space-y-1.5 pb-1.5">
                {quotes.map(q => <TagQuoteRow key={q.id} quote={q} onOpenBook={onOpenBook} />)}
              </div>
            )}
          </div>
          {children.map(c => (
            <TagViewNode key={c.id} tag={c} allTags={allTags} depth={depth + 1} fetchQuotes={fetchQuotes} onOpenBook={onOpenBook} />
          ))}
        </div>
      )}
    </div>
  );
}

function TagQuoteRow({ quote, onOpenBook }: { quote: TagQuote; onOpenBook?: (bookId: string, passageId: string, passageSnapshot?: string) => void }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="px-3 py-2 bg-gray-50 dark:bg-[#243040] rounded-lg border border-gray-100 dark:border-[#2D4050]">
      <div className="cursor-pointer select-none" onClick={() => setExpanded(v => !v)}>
        <p className={`font-serif text-sm text-gray-700 dark:text-[#B8C7D6] leading-relaxed ${expanded ? '' : 'line-clamp-2'}`}>
          "{quote.text}"
        </p>
      </div>
      {expanded && (
        <>
          {quote.citation && <p className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium mt-1.5">{quote.citation}</p>}
          {quote.bookId && onOpenBook && (
            <button
              onClick={() => onOpenBook(quote.bookId!, quote.passageId, quote.text)}
              className="mt-1.5 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
            >
              {t('common.openInReader')} →
            </button>
          )}
        </>
      )}
    </div>
  );
}

function XrefEntryBlock({ entry, onOpenBook, onDelete }: {
  entry: XrefViewEntry;
  onOpenBook?: (bookId: string, passageId: string, passageSnapshot?: string) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const menuOptions: MenuOption[] = [{ label: t('common.delete'), icon: '🗑️', color: 'danger', onClick: onDelete }];
  return (
    <div className="bg-gray-50 dark:bg-[#243040] rounded-xl border border-gray-100 dark:border-[#2D4050] overflow-hidden">
      <div className="px-4 py-3 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium mb-1.5 truncate">{entry.otherCitation}</p>
          <div className="cursor-pointer select-none flex items-start gap-2" onClick={() => setExpanded(v => !v)}>
            <p className={`flex-1 font-serif text-sm text-gray-700 dark:text-[#B8C7D6] leading-relaxed ${expanded ? '' : 'line-clamp-2'}`}>
              "{entry.otherSnapshotText}"
            </p>
            <span className={`text-gray-400 dark:text-[#5C7A8E] text-sm shrink-0 mt-0.5 transition-transform duration-150 inline-block ${expanded ? 'rotate-90' : ''} rtl:-scale-x-100`}>›</span>
          </div>
          {expanded && entry.otherBookId && onOpenBook && (
            <button
              onClick={() => onOpenBook(entry.otherBookId!, entry.otherPassageId, entry.otherSnapshotText)}
              className="mt-2 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
            >
              {t('common.openInReader')} →
            </button>
          )}
        </div>
        <div className="shrink-0" onClick={e => e.stopPropagation()}>
          <ContextMenu options={menuOptions} />
        </div>
      </div>
    </div>
  );
}

// Phase 6: one AI-suggested cross-reference candidate. Collapsed shows citation
// + a 2-line quote + reason / annotation badge; tapping expands the full quote
// and reveals "Use this passage". Loose matches carry a "loose match" line —
// not dimmed, which read as disabled. Kept in this
// file like mobile keeps it in XRefPanel.tsx.
function SuggestionCard({ suggestion, onAccept }: {
  suggestion: XrefSuggestion;
  onAccept: (s: XrefSuggestion) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const text = stripFootnoteMarkers(suggestion.text);
  const badge =
    suggestion.annotated == null
      ? null
      : suggestion.annotated.kind === 'compilation'
        ? t('xref.inCompilation', { name: suggestion.annotated.label })
        : t('xref.youNotedThis');
  return (
    <div>
      <div
        className="px-4 py-3 bg-gray-50 dark:bg-[#243040] rounded-xl border border-gray-100 dark:border-[#2D4050] cursor-pointer select-none"
        onClick={() => setExpanded(v => !v)}
      >
        <p className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium mb-1.5 truncate">{suggestion.citation}</p>
        <p className={`font-serif text-sm text-gray-700 dark:text-[#B8C7D6] leading-relaxed ${expanded ? '' : 'line-clamp-2'}`}>
          &ldquo;{text}&rdquo;
        </p>
        {suggestion.loose && (
          <p className="text-xs italic text-gray-400 dark:text-[#5C7A8E] mt-1.5">{t('xref.looseMatch')}</p>
        )}
        {suggestion.reason && (
          <p className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] mt-1.5">◆ {suggestion.reason}</p>
        )}
        {badge && (
          <p className="text-xs text-gray-400 dark:text-[#5C7A8E] mt-1.5">{badge}</p>
        )}
      </div>
      {expanded && (
        <button
          onClick={() => onAccept(suggestion)}
          className="mt-2 w-full py-2.5 rounded-xl bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white text-sm font-semibold hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors"
        >
          {t('xref.useThisPassage')}
        </button>
      )}
    </div>
  );
}

/** Nearest scrollable ancestor of `el` (the reader's passage column), or null. */
function scrollParent(el: Element | null): HTMLElement | null {
  let n = el?.parentElement ?? null;
  while (n) {
    if (n.scrollHeight > n.clientHeight + 100 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n;
    n = n.parentElement;
  }
  return null;
}

/**
 * Scroll to a passage on book open (a deep link /read/<id>?p=<pid>, an
 * annotation jump, restored reading progress). Three hazards this rides over:
 *
 * 1. loadBook swaps in hundreds of <p> nodes; a fixed setTimeout can fire
 *    before React has committed them, landing at the top instead. So poll
 *    (up to ~3s) until the node exists — with setTimeout, not
 *    requestAnimationFrame, which is paused while the tab is backgrounded and
 *    a share link is often opened into a background tab.
 * 2. Content above the target keeps reflowing for a few seconds after first
 *    paint (later passage-fetch waves, font swap, late layout mode), which
 *    shoves a correctly-scrolled target back out of view. So re-assert the
 *    scroll while the passage column's scrollHeight is still changing (not the
 *    document's — the reader scrolls an inner div, so documentElement never
 *    moves), which also means a user who scrolls away after it settles isn't
 *    yanked back.
 * 3. block 'start', not 'center': a passage can be far taller than the viewport
 *    (a whole prayer as one paragraph), and 'center' then scrolls its opening
 *    line off the top. Land on the start of the target.
 *
 * behavior 'auto', not 'smooth': a smooth scroll is silently dropped when
 * started during that unstable layout, and an instant jump is what you want on
 * a fresh page load anyway.
 */
function scrollToPassageWhenReady(passageId: string, block: ScrollLogicalPosition = 'start') {
  let tries = 0;
  const settle = () => {
    const el0 = document.getElementById(`p-${passageId}`);
    if (!el0) return;
    el0.scrollIntoView({ behavior: 'auto', block });
    const sc = scrollParent(el0);
    let lastHeight = sc?.scrollHeight ?? 0;
    let checks = 0;
    const recheck = () => {
      const el = document.getElementById(`p-${passageId}`);
      const h = sc?.scrollHeight ?? 0;
      if (el && h !== lastHeight) {
        // Layout still shifting — keep the target's start pinned near the top
        // (a tall passage's bottom is always off-screen, so test its top).
        const { top } = el.getBoundingClientRect();
        if (top < -40 || top > window.innerHeight - 60) el.scrollIntoView({ behavior: 'auto', block });
        lastHeight = h;
      }
      if (++checks < 20) setTimeout(recheck, 200);   // watch for ~4s
    };
    setTimeout(recheck, 200);
  };
  const tick = () => {
    if (document.getElementById(`p-${passageId}`)) { settle(); return; }
    if (++tries < 40) setTimeout(tick, 75);
  };
  tick();
}

let _flashToken = 0;
/** One-shot whole-paragraph pulse for a share-link landing. Polls for the node
 *  (same reason as scrollToPassageWhenReady — it may not be committed yet). A
 *  newer call supersedes an older still-polling one. */
export function flashPassageWhenReady(passageId: string) {
  const token = ++_flashToken;
  let tries = 0;
  const tick = () => {
    if (token !== _flashToken) return;
    const el = document.getElementById(`p-${passageId}`);
    if (el) {
      el.classList.add('passage-flash');
      window.setTimeout(() => el.classList.remove('passage-flash'), 1800);
      return;
    }
    if (++tries < 40) setTimeout(tick, 75);
  };
  tick();
}

/** How long a book must stay open before it counts as "recently viewed" — a
 *  brief open to check a reference should not evict something from the Home
 *  list. Mirrors the mobile reader's rule. */
export const RECENTLY_VIEWED_MS = 10_000;

/** The reading_progress row for "opened this book": the passage the user is
 *  parked on (or the book's first passage) plus its progress fraction. Null for
 *  an empty book. */
export function recentlyViewedProgressRow(
  passages: { id: string; sort_order: number }[],
  preferredPid: string | null,
): { passage_id: string; passage_sort_order: number; fraction: number } | null {
  if (passages.length === 0) return null;
  const p = passages.find(x => x.id === preferredPid) ?? passages[0];
  const maxSo = passages[passages.length - 1].sort_order;
  return {
    passage_id: p.id,
    passage_sort_order: p.sort_order,
    fraction: p.sort_order / Math.max(maxSo, 1),
  };
}

export default function ReaderPanel({ target, userId, onOpenBook, xrefPickFrom, onStartXrefPick, onXrefPickDone, xrefSuggestions, setXrefSuggestions, xrefSuggestSource, setXrefSuggestSource, onOpenLibrary }: ReaderPanelProps) {
  const supabase = createClient();
  const { t } = useTranslation();
  const [passages, setPassages] = useState<Passage[]>([]);
  const [book, setBook] = useState<BookMeta | null>(null);

  // Reader typography. The values themselves live on :root as CSS variables so
  // a change repaints without re-rendering the passage list — on a long chapter
  // that is the difference between instant and visibly janky. Only the two
  // things React actually needs to branch on are held in state.
  const [readerSmoothing, setReaderSmoothing] = useState(false);
  // Whalie (opt-in). The theme is held so his palette follows it live; the
  // floor lifts him above whatever bottom strip is showing (0 when none).
  const [readerTheme, setReaderTheme] = useState<ReaderPrefs['theme']>('light');
  const whalie = useWhalie(supabase, userId ?? null);
  const appDark = useDocumentDark();
  const streamBannerRef = useRef<HTMLDivElement>(null);
  const [whalieFloor, setWhalieFloor] = useState(0);
  const [loading, setLoading] = useState(false);
  // Live count of passages fetched so far during a cold (uncached) book load —
  // null when not mid-load. Drives the "Loading… (N so far)" text so a big
  // book's open doesn't read as hung; see loadBook's streaming logic below.
  const [streamProgress, setStreamProgress] = useState<number | null>(null);
  // True once the reader has been revealed early (page 1 rendered) while the
  // rest of a large book is still streaming in behind it — shows a small
  // "loading more" banner rather than nothing. False once the load completes.
  const [isStreamingMore, setIsStreamingMore] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const closeAppearance = useCallback(() => setAppearanceOpen(false), []);
  // "Back to where you were", after a contents jump.
  const { spot: returnSpot, offer: offerReturn, clear: clearReturn } = useReturnSpot(target?.bookId);
  const [tapToAdvance] = useTapToAdvance();
  // Whether the latest press on the page was a finger; tap to advance is for
  // touch only, so a mouse click never moves the page.
  const touchPressRef = useRef(false);
  const [toc, setToc] = useState<TocEntry[]>([]);
  // Section keys (depth-0 passageIds) collapsed in the TOC. Default expanded;
  // persisted per book in localStorage.
  const [collapsedToc, setCollapsedToc] = useState<Set<string>>(new Set());
  const [footnoteMap, setFootnoteMap] = useState<Record<string, string>>({});
  const [activeFootnote, setActiveFootnote] = useState<{ num: string; text: string } | null>(null);
  const [selectionBar, setSelectionBar] = useState<SelectionBar | null>(null);

  // One-time tip: the first annotation saved in this browser leaves a marker in
  // the margin; say what it is. It fades on its own after a few seconds.
  const { due: marginHintDue, spend: spendMarginHint } = useFirstUseHint('marginIcon');
  const [marginHintShown, setMarginHintShown] = useState(false);
  const noteAnnotationSaved = useCallback(() => {
    if (!marginHintDue) return;
    spendMarginHint();
    setMarginHintShown(true);
  }, [marginHintDue, spendMarginHint]);
  useEffect(() => {
    if (!marginHintShown) return;
    const timer = setTimeout(() => setMarginHintShown(false), MARGIN_HINT_MS);
    return () => clearTimeout(timer);
  }, [marginHintShown]);
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const [activePanel, setActivePanel] = useState<'tag' | 'note' | 'ai' | 'signin' | null>(null);
  const [pickSaving, setPickSaving] = useState(false);
  // AI cross-reference suggestions (v2.0 Phase 6) — transient UI state; the
  // results themselves live on AppShell (xrefSuggestions / xrefSuggestSource).
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState(false);
  const [isPro, setIsPro] = useState(false);
  const [searchHighlight, setSearchHighlight] = useState<{ passageId: string; query: string; exact?: boolean } | null>(null);
  const [taggedPassageIds, setTaggedPassageIds]   = useState<Set<string>>(new Set());
  const [notedPassageIds, setNotedPassageIds]     = useState<Set<string>>(new Set());
  const [xrefPassageIds, setXrefPassageIds]       = useState<Set<string>>(new Set());
  const [passageToNote, setPassageToNote] = useState<Map<string, { noteId: string; content: string; selectionId: string; snapshotText: string }>>(new Map());
  const [passageToTags, setPassageToTags] = useState<Map<string, { selectionId: string; snapshotText: string; tags: Array<{ id: string; name: string }> }>>(new Map());
  const [passageToXrefs, setPassageToXrefs] = useState<Map<string, XrefViewEntry[]>>(new Map());
  const [annotationPanel, setAnnotationPanel] = useState<{ type: 'note' | 'tags' | 'xrefs'; passageId: string } | null>(null);
  const [editNoteContent, setEditNoteContent] = useState('');
  // "Edit text selection": re-anchor an existing selection by highlighting new text.
  const [editingSel, setEditingSel] = useState<{ selectionIds: string[]; reopen: { type: 'note' | 'tags' | 'xrefs'; passageId: string } } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  // Full tag tree (id/name/parent) for the tags view panel's collapsible subtags.
  const [allTags, setAllTags] = useState<Array<{ id: string; name: string; parent_id: string | null }>>([]);
  const [pdfUrl, setPdfUrl]         = useState<string | null>(null);
  const [isImported, setIsImported] = useState(false);
  const pdfUrlRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const selectionBarRef = useRef<HTMLDivElement>(null);
  // Persists the selection data while a panel is open (selectionBar state gets cleared by mousedown listener)
  const pendingSelectionRef = useRef<SelectionBar | null>(null);
  // Phase 6: the source `XRefPickFrom` for an in-flight AI suggestion. Stashed
  // here because handleSuggestMatch clears selectionBar, and acceptSuggestion
  // (fired much later, possibly after a re-render) still needs it to rebuild
  // the pick-from endpoint.
  const suggestSrcRef = useRef<XRefPickFrom | null>(null);
  // "Use this passage": the candidate's paragraph arrives pre-selected (still
  // adjustable) under a Cancel / Save bar, like mobile's suggested pick.
  const [suggestedPickPid, setSuggestedPickPid] = useState<string | null>(null);
  // Reading progress tracking
  const progressTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedPidRef   = useRef<string | null>(null);
  // The saved-place bookmark in the right margin: pinned to the paragraph the
  // last progress save landed on, `top` px down inside it. Moves only when a
  // save happens (not while scrolling). Mirrors mobile's margin bookmark.
  const [placeMark, setPlaceMark] = useState<{ pid: string; top: number } | null>(null);
  // True once the currently-open book's passages are ALL in `passages` — used
  // to stop saveProgress / the recently-viewed timer from writing a fraction
  // computed against a partially-streamed array (its own last passage isn't
  // really the end of the book). See loadBook's streaming logic.
  const bookFullyLoadedRef = useRef(false);
  // Tracks which book loadBook() has actually fetched, distinct from
  // target?.bookId itself — lets the effect below tell "book changed" apart
  // from "same book, new passage/search target" without a second effect.
  const loadedBookIdRef   = useRef<string | null>(null);
  // Which book the current `toc` state actually describes. loadBook() clears it
  // to null alongside `setToc([])` and stamps it with the bookId only once real
  // entries land. The TOC-collapse effect below uses it to avoid seeding book C
  // from book B's still-displayed TOC during an in-reader navigation, when
  // `target.bookId` has already flipped but `setToc([])` hasn't yet applied.
  const tocForBookRef     = useRef<string | null>(null);

  // What was read here, for Home's AI recap. Not imported books, not guests.
  const aiRecap = useAiRecap(supabase, userId ?? null);
  const markJump = useReadingTrail({
    supabase, scrollRef,
    bookId: !loading && !isImported && passages.length > 0 ? target?.bookId ?? null : null,
    userId: aiRecap.enabled ? userId || null : null,
  });

  useEffect(() => {
    if (!target?.bookId) return;
    if (target.bookId !== loadedBookIdRef.current) {
      // A genuinely different book: loadBook() does the full fetch and, once
      // passages are in the DOM, its own scroll-to-passageId + highlight-flash.
      loadedBookIdRef.current = target.bookId;
      setTocOpen(false);
      setSelectionBar(null);
      loadBook(target.bookId, target.passageId, target.passageSnapshot);
      return;
    }
    // Same book already open — e.g. a search hit inside the book you're
    // currently reading. bookId hasn't changed, so the branch above never
    // fires, but the reader still needs to jump to the new match: this used
    // to just leave the reader sitting wherever it already was.
    if (!target.passageId) return;
    lastSavedPidRef.current = target.passageId;
    markJump();
    // block 'start' (see scrollToPassageWhenReady) — 'center' scrolls a
    // taller-than-viewport passage's opening line off the top.
    document.getElementById(`p-${target.passageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (target.flashPassage && target.passageId) flashPassageWhenReady(target.passageId);
    if (target.highlightQuery) {
      setSearchHighlight({ passageId: target.passageId, query: target.highlightQuery });
      setTimeout(() => setSearchHighlight(null), 5000);
    } else if (target.passageSnapshot) {
      // A tap-and-hold quote (Compilations/Notes/XRef/Discover), already open
      // to the same book: flash the exact quoted text, not word-scattered.
      setSearchHighlight({ passageId: target.passageId, query: target.passageSnapshot, exact: true });
      setTimeout(() => setSearchHighlight(null), 5000);
    }
  }, [target?.bookId, target?.passageId, target?.highlightQuery, target?.passageSnapshot, target?.flashPassage]);

  useEffect(() => {
    if (!userId) return;
    resolveIsPro(supabase, userId).then(setIsPro);
  }, [userId]);

  // ── Reader typography ──────────────────────────────────────────────────────
  // Re-applied whenever the book changes as well as on mount, because the font
  // stack depends on the BOOK's language: a Persian book needs a naskh face
  // appended whichever Latin face the reader chose.
  //
  // `appearance-changed` is dispatched by the Settings panel. A CustomEvent
  // rather than lifted state deliberately — Settings and the reader are
  // siblings under AppShell, and threading a dozen typography props through it
  // to repaint something that is really just CSS variables would be worse.
  useEffect(() => {
    const isDark = () => document.documentElement.classList.contains('dark');
    const fontPx = () =>
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--quote-font-size'),
      ) || 20;

    const apply = (prefs: ReaderPrefs) => {
      applyReaderPrefs(prefs, {
        fontSizePx: fontPx(),
        isDark: isDark(),
        bookLanguage: book?.language,
      });
      setReaderSmoothing(resolveTheme(prefs.theme, isDark()).isDarkChrome);
      setReaderTheme(prefs.theme);
    };

    apply(getStoredPrefs());
    initReaderPrefs(supabase, userId ?? null, {
      fontSizePx: fontPx(), isDark: isDark(), bookLanguage: book?.language,
    }).then(apply);

    const onChange = (e: Event) => apply((e as CustomEvent<ReaderPrefs>).detail);
    window.addEventListener('appearance-changed', onChange);
    return () => {
      window.removeEventListener('appearance-changed', onChange);
      // Leaving a Perso-Arabic / CJK book: drop the scale so a Latin view that
      // briefly mounts a .reader-page before prefs re-apply isn't left scaled.
      document.documentElement.style.setProperty('--reader-font-scale', '1');
    };
  }, [userId, book?.language]);

  // Margin icons don't fit in the Full margin; a book that has any uses Narrow.
  const hasMarginIcons = !isImported
    && taggedPassageIds.size + notedPassageIds.size + xrefPassageIds.size > 0;
  useEffect(() => {
    setReaderMarginIcons(hasMarginIcons);
    return () => setReaderMarginIcons(false);
  }, [hasMarginIcons]);

  // Whalie's floor: the reader's only bottom strip is the "loading more" banner
  // (absolute, bottom-4). While it shows he swims above its top edge; the
  // engine eases the change. Bottom sheets (footnote z-40, PanelSheet z-50)
  // simply draw over him instead.
  useEffect(() => {
    const banner = streamBannerRef.current;
    const reader = readerRef.current;
    if (!isStreamingMore || !banner || !reader) { setWhalieFloor(0); return; }
    const measure = () => setWhalieFloor(Math.max(0, Math.round(
      reader.getBoundingClientRect().bottom - banner.getBoundingClientRect().top,
    )));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(banner);
    ro.observe(reader);
    return () => ro.disconnect();
  }, [isStreamingMore]);

  // Pre-compute max sort_order once passages load (for fraction calculation)
  const maxSortOrder = useMemo(
    () => passages.length > 0 ? passages[passages.length - 1].sort_order : 1,
    [passages],
  );

  // Save reading progress to Supabase (debounced — called by IntersectionObserver)
  const saveProgress = useCallback(async (passageId: string) => {
    if (!userId || !target?.bookId) return;
    // A book still streaming in (progressive reveal — see loadBook) has its
    // last-loaded passage as `passages[passages.length - 1]`, NOT the book's
    // real last passage — writing a fraction against that would understate
    // progress. In practice a scroll this early is rare (the whole fetch is
    // now a few seconds at most, even for the two biggest books), but skip
    // rather than write a wrong number.
    if (!bookFullyLoadedRef.current) return;
    const passage = passages.find(p => p.id === passageId);
    const fraction = passage ? passage.sort_order / Math.max(maxSortOrder, 1) : 0;
    const { error } = await supabase.from('reading_progress').upsert(
      {
        user_id:            userId,
        book_id:            target.bookId,
        passage_id:         passageId,
        passage_sort_order: passage?.sort_order ?? 0,
        fraction,
        updated_at:         new Date().toISOString(),
      },
      { onConflict: 'user_id,book_id' },
    );
    if (error) console.error('[ReadingProgress] save failed:', error.message);
    else {
      lastSavedPidRef.current = passageId;
      // Where the page top sits inside that paragraph right now (a little
      // below the edge so the mark isn't touching it).
      const para = document.querySelector(`#p-${CSS.escape(passageId)} p[data-pid]`) as HTMLElement | null;
      const box = scrollRef.current;
      let top = 16;
      if (para && box) {
        top = box.getBoundingClientRect().top + 16 - para.getBoundingClientRect().top;
        top = Math.max(0, Math.min(para.offsetHeight - 25, top));
      }
      setPlaceMark({ pid: passageId, top });
    }
  }, [userId, target?.bookId, passages, maxSortOrder]);

  // Track topmost visible passage via scroll events; debounce saves by 3s
  useEffect(() => {
    if (!userId || passages.length === 0 || !scrollRef.current) return;
    const container = scrollRef.current;

    function scheduleProgressSave() {
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      progressTimerRef.current = setTimeout(() => {
        // Scan passages in order; first whose bottom edge clears the container top is topmost visible
        const containerTop = container.getBoundingClientRect().top;
        let topmostId: string | null = null;
        for (const p of passages) {
          const el = document.getElementById(`p-${p.id}`);
          if (!el) continue;
          if (el.getBoundingClientRect().bottom > containerTop + 8) {
            topmostId = p.id;
            break;
          }
        }
        if (topmostId && topmostId !== lastSavedPidRef.current) {
          saveProgress(topmostId).catch(() => {});
        }
      }, 3000);
    }

    container.addEventListener('scroll', scheduleProgressSave, { passive: true });
    // No initial save for a stationary reader — that is the recently-viewed
    // recorder's job (10s), so a brief open never lands in the Home list. A
    // reader who actually scrolls writes their real position at the 3s debounce.

    return () => {
      container.removeEventListener('scroll', scheduleProgressSave);
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    };
  }, [passages, userId, saveProgress]);

  // End of book: held at the very bottom of a fully loaded book for 2.5 s (a
  // fling past the end doesn't count), the end-of-book panel shows — once per
  // book in this browser (lib/finishedBooks). The last passage is saved as the
  // position, so Home's ring closes with its check (the topmost-visible rule
  // above never reaches the last passage on a tall screen).
  const [finishedTitle, setFinishedTitle] = useState<string | null>(null);
  // The selection shared as a quote card (QuoteCardDialog), or null.
  const [quoteCard, setQuoteCard] = useState<{ text: string; citation: string; tooLong: boolean } | null>(null);
  // The selection as it was when a too-long Share opened its message, so
  // Cancel can put it back exactly (owner: Cancel must keep the selection).
  const tooLongRestoreRef = useRef<{ range: Range | null; bar: SelectionBar } | null>(null);
  useEffect(() => {
    const bookId = target?.bookId;
    const container = scrollRef.current;
    if (!bookId || passages.length === 0 || !container) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const atBottom = () => container.scrollTop + container.clientHeight >= container.scrollHeight - 8;
    function check() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!bookFullyLoadedRef.current || !atBottom()) return;
      timer = setTimeout(() => {
        if (!bookFullyLoadedRef.current || !atBottom() || !bookId) return;
        if (!markBookFinished(bookId)) return;
        const last = passages[passages.length - 1];
        if (userId && last) saveProgress(last.id).catch(() => {});
        setFinishedTitle(book?.title ?? '');
      }, 2500);
    }
    container.addEventListener('scroll', check, { passive: true });
    return () => {
      container.removeEventListener('scroll', check);
      if (timer) clearTimeout(timer);
    };
  }, [target?.bookId, passages, userId, saveProgress, book?.title]);

  // Record this book as "recently viewed" once it has been open for 10s — the
  // web mirror of the mobile reader's rule. Ordering on Home is pure recency,
  // so an unwanted 0% entry is removed by hand (which deletes the cloud row).
  useEffect(() => {
    const bookId = target?.bookId;
    if (!userId || !bookId || passages.length === 0) return;
    const timer = setTimeout(() => {
      // Same reasoning as saveProgress above: don't write a fraction computed
      // against a still-streaming (progressive reveal) passage array.
      if (!bookFullyLoadedRef.current) return;
      const row = recentlyViewedProgressRow(passages, lastSavedPidRef.current);
      if (!row) return;
      lastSavedPidRef.current = row.passage_id;
      void supabase.from('reading_progress').upsert(
        { user_id: userId, book_id: bookId, updated_at: new Date().toISOString(), ...row },
        { onConflict: 'user_id,book_id' },
      ).then(({ error }) => {
        if (error) console.error('[ReadingProgress] recently-viewed record failed:', error.message);
      });
    }, RECENTLY_VIEWED_MS);
    return () => clearTimeout(timer);
    // supabase (createBrowserClient) is a browser-singleton — omitted from deps
    // like every other effect in this file, so the 10s timer isn't reset on
    // each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, target?.bookId, passages]);

  // Fetch annotation state for current passages — shared by initial load + Realtime handler.
  const loadAnnotations = useCallback(async (passageIds: string[]) => {
    if (!userId || passageIds.length === 0) return;
    const tagged = new Set<string>();
    const noted  = new Set<string>();
    const noteMap = new Map<string, { noteId: string; content: string; selectionId: string; snapshotText: string }>();
    const tagsMap = new Map<string, { selectionId: string; snapshotText: string; tags: Array<{ id: string; name: string }> }>();
    const selIdToPid = new Map<string, string>();
    const BATCH = 200;
    for (let i = 0; i < passageIds.length; i += BATCH) {
      const ids = passageIds.slice(i, i + BATCH);
      const { data } = await supabase
        .from('selections')
        .select('id, passage_id, snapshot_text, selection_tags(tag_id, tags(id, name)), notes(id, content)')
        .eq('user_id', userId)
        .in('passage_id', ids);
      for (const row of (data ?? []) as any[]) {
        selIdToPid.set(row.id, row.passage_id);
        const selTags  = (row.selection_tags as any[]) ?? [];
        const selNotes = (row.notes as any[]) ?? [];
        if (selTags.length > 0) {
          tagged.add(row.passage_id);
          tagsMap.set(row.passage_id, {
            selectionId: row.id,
            snapshotText: row.snapshot_text ?? '',
            tags: selTags.map((st: any) => ({ id: st.tags?.id ?? st.tag_id, name: st.tags?.name ?? '' })).filter((t: any) => t.name),
          });
        }
        if (selNotes.length > 0) {
          noted.add(row.passage_id);
          const note = selNotes[0];
          noteMap.set(row.passage_id, { noteId: note.id, content: note.content, selectionId: row.id, snapshotText: row.snapshot_text ?? '' });
        }
      }
    }
    // Detect which passages have xrefs (two-direction query)
    const xrefPids = new Set<string>();
    if (selIdToPid.size > 0) {
      const allSelIds = [...selIdToPid.keys()];
      for (let i = 0; i < allSelIds.length; i += BATCH) {
        const batch = allSelIds.slice(i, i + BATCH);
        const [{ data: xrefsA }, { data: xrefsB }] = await Promise.all([
          supabase.from('xrefs').select('selection_a_id').eq('user_id', userId).in('selection_a_id', batch),
          supabase.from('xrefs').select('selection_b_id').eq('user_id', userId).in('selection_b_id', batch),
        ]);
        for (const x of (xrefsA ?? []) as any[]) { const pid = selIdToPid.get(x.selection_a_id); if (pid) xrefPids.add(pid); }
        for (const x of (xrefsB ?? []) as any[]) { const pid = selIdToPid.get(x.selection_b_id); if (pid) xrefPids.add(pid); }
      }
    }
    setTaggedPassageIds(tagged);
    setNotedPassageIds(noted);
    setPassageToTags(tagsMap);
    setPassageToNote(noteMap);
    setXrefPassageIds(xrefPids);
    // Invalidate cached xref details so re-open fetches fresh data
    setPassageToXrefs(new Map());
  }, [userId]);

  // Realtime: refresh annotation indicators when selections or notes change.
  // Catches annotations created/edited on mobile while this web session is open.
  // notes is included so inline note edits (no new selection) still update the indicator.
  useEffect(() => {
    if (!userId || passages.length === 0) return;
    const passageIds = passages.map(p => p.id);
    const reload = () => { loadAnnotations(passageIds).catch(() => {}); };
    const channel = supabase
      .channel(`reader-annot-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'selections', filter: `user_id=eq.${userId}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes',      filter: `user_id=eq.${userId}` }, reload)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [userId, passages, loadAnnotations]);

  async function createSelection(): Promise<string> {
    const bar = pendingSelectionRef.current ?? selectionBar;
    if (!bar || !target) throw new Error('No selection');
    const now = new Date().toISOString();

    // Resolve mobile-compatible passage data-pid and book slug via mapping tables
    const [{ data: pidRow }, { data: bookRow }] = await Promise.all([
      supabase.from('passage_pid_map').select('pid').eq('passage_id', bar.startPassageId).maybeSingle(),
      supabase.from('book_slug_map').select('local_id').eq('book_id', target.bookId ?? '').maybeSingle(),
    ]);
    const mobilePid    = pidRow?.pid    ?? null;   // data-pid hex string, or null if unmapped
    const bookLocalId  = bookRow?.local_id ?? null; // corpus slug, or null if unmapped

    const { data, error } = await supabase
      .from('selections')
      .insert({
        user_id:               userId,
        passage_id:            bar.startPassageId,
        start_pid:             mobilePid,
        end_pid:               mobilePid,
        book_local_id:         bookLocalId,
        anchor_schema_version: 1,
        start_offset:          bar.startOffset,
        end_offset:            bar.endOffset,
        snapshot_text:         bar.text,
        created_at:            now,
        updated_at:            now,
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  }

  useEffect(() => {
    function handleDismiss(e: MouseEvent | TouchEvent) {
      // Shift+click extends the selection (the browser's own behaviour): keep
      // it, so the browser has an anchor to extend from; mouseup then rebuilds
      // the bar for the whole range (owner: select, scroll, Shift+click).
      if ('shiftKey' in e && e.shiftKey) return;
      if (selectionBar && selectionBarRef.current && !selectionBarRef.current.contains(e.target as Node)) {
        setSelectionBar(null);
        window.getSelection()?.removeAllRanges();
      }
    }
    document.addEventListener('mousedown', handleDismiss);
    document.addEventListener('touchstart', handleDismiss, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleDismiss);
      document.removeEventListener('touchstart', handleDismiss);
    };
  }, [selectionBar]);

  async function loadBook(bookId: string, scrollToId?: string, snapshotText?: string) {
    // Revoke any previous blob URL to avoid memory leaks
    if (pdfUrlRef.current) {
      URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = null;
    }

    setLoading(true);
    setPassages([]);
    setStreamProgress(null);
    setIsStreamingMore(false);
    bookFullyLoadedRef.current = false;
    setBook(null);
    setPdfUrl(null);
    setIsImported(false);
    setTaggedPassageIds(new Set());
    setNotedPassageIds(new Set());
    // Cleared unconditionally: the cloud-book path below only re-populates
    // this when it has entries, so without a reset here a chaptered book's
    // stale TOC (and its now-invalid passage-id targets) would carry over
    // into whatever loads next — including an import, which used to never
    // set toc at all and so never hit this.
    setToc([]);
    tocForBookRef.current = null;
    lastSavedPidRef.current = null;
    setPlaceMark(null);

    // ── Local (IndexedDB) imported book ──────────────────────────────────────
    if (bookId.startsWith('imported:')) {
      // Imported books load atomically (no streaming), so they're "fully
      // loaded" the instant they're set below.
      bookFullyLoadedRef.current = true;
      const localId = bookId.slice('imported:'.length);
      try {
        const record = await getLocalBook(localId);
        if (!record) {
          setBook({ title: t('reader.bookNotFound'), authorName: '', citationFormat: 'author_book_paragraph' });
          setLoading(false);
          return;
        }
        setBook({ title: record.title, authorName: '', citationFormat: 'author_book_paragraph' });
        setIsImported(true);

        if (record.pdfBlob) {
          const url = URL.createObjectURL(record.pdfBlob);
          pdfUrlRef.current = url;
          setPdfUrl(url);
        } else {
          // Convert paragraphs to fake Passage objects. chapterStarts (absent
          // on books imported before chapter detection existed) marks which
          // paragraph indices open a new chapter; paragraph_number: 0 on that
          // one paragraph is the same "heading echo" sentinel real corpus
          // books use, so the divider renders once and the body <p> for it is
          // suppressed (see the `isHeadingEcho` render logic below).
          const starts = [...(record.chapterStarts ?? [])].sort((a, b) => a.index - b.index);
          const labelForIndex: (string | null)[] = new Array(record.paragraphs.length).fill(null);
          const startIndexSet = new Set(starts.map(s => s.index));
          let si = 0;
          let curLabel: string | null = null;
          for (let i = 0; i < record.paragraphs.length; i++) {
            while (si < starts.length && starts[si].index === i) { curLabel = starts[si].label; si++; }
            labelForIndex[i] = curLabel;
          }
          const ps: Passage[] = record.paragraphs.map((content, i) => ({
            id:               `local-${localId}-${i}`,
            content,
            chapter_label:    labelForIndex[i],
            section_title:    null,
            paragraph_number: startIndexSet.has(i) ? 0 : null,
            sort_order:       i,
          }));
          setPassages(ps);
          if (starts.length > 0) {
            setToc(starts.map(s => ({ label: s.label, passageId: `local-${localId}-${s.index}`, depth: 0 })));
            tocForBookRef.current = bookId;
          }
          if (scrollToId) {
            scrollToPassageWhenReady(scrollToId);
          } else {
            scrollRef.current?.scrollTo({ top: 0 });
          }
        }
      } catch (err) {
        console.error('[ReaderPanel] local book load error:', err);
        setBook({ title: t('reader.contentLoadFailed'), authorName: '', citationFormat: 'author_book_paragraph' });
      }
      setLoading(false);
      return;
    }
    // ── End local book ────────────────────────────────────────────────────────
    // Defense-in-depth: the cloud queries below key on passages.book_id / books.id,
    // which are uuid columns. If a corpus SLUG reaches us (a stale URL, a callsite
    // that fell back to the slug, etc.), resolve it to a uuid first — otherwise
    // Postgres rejects it ("invalid input syntax for type uuid") and the book
    // silently fails to open. uuids always contain a hyphen and only hex+dashes;
    // anything with a non-hex char (every slug has letters g–z) is treated as a slug.
    const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookId);
    if (!looksLikeUuid) {
      const { slugToUuid } = await loadSlugMaps(supabase);
      let resolved = slugToUuid.get(bookId);
      if (!resolved) {
        // Map may be cold/unavailable this render — hit the table directly.
        const { data: row } = await supabase
          .from('book_slug_map').select('book_id').eq('local_id', bookId).maybeSingle();
        resolved = (row as any)?.book_id ?? undefined;
      }
      if (resolved) {
        bookId = resolved;
      } else {
        console.error('[ReaderPanel] could not resolve book slug to uuid:', bookId);
        setBook({ title: t('reader.contentLoadFailed'), authorName: '', citationFormat: 'author_book_paragraph' });
        setLoading(false);
        return;
      }
    }
    const categoryPromise = resolveCategoryId(bookId, supabase);
    try {
      // A tab that sat backgrounded for a while can wake up with an access token
      // that expired while its refresh timer was throttled — the very next query
      // fails once, silently (supabase-js returns { error }, it doesn't throw),
      // and previously that meant an empty book with no error and no retry: the
      // reader just rendered blank until a full page reload created a fresh
      // client. One retry after nudging a session refresh clears the transient
      // case invisibly; a second failure is treated as real and thrown so the
      // catch below can show contentLoadFailed instead of a silent blank page.
      async function withSessionRetry<T>(run: () => PromiseLike<{ data: T; error: any }>): Promise<T> {
        let { data, error } = await run();
        if (error) {
          await supabase.auth.getSession();
          ({ data, error } = await run());
        }
        if (error) throw error;
        return data;
      }

      // Fetch book metadata and all passages.
      // Passages page at the PostgREST server-side row cap (1000). After the
      // first page, collectPassages fetches the rest in parallel waves instead
      // of one serial round trip each (Phase 4d).
      const BATCH = 1000;
      const PASSAGE_SELECT = 'id, content, chapter_label, section_title, paragraph_number, sort_order, opens_excerpt, footnotes';
      const fetchPage: FetchPage = async (from, to) => {
        const run = () => supabase
          .from('passages')
          .select(PASSAGE_SELECT)
          .eq('book_id', bookId)
          .order('sort_order')
          .range(from, to);
        let res = await run();
        if (res.error) {
          await supabase.auth.getSession();
          res = await run();
        }
        if (res.error) throw res.error;
        return { rows: res.data ?? [] };
      };

      // Resolve the scroll target concurrently with the passage fetch, rather
      // than after it (as this used to do further down). Knowing this EARLY
      // is what lets us decide whether it's safe to stream passages into view
      // as they arrive below: landing at the top has nothing to jump to later
      // and can stream freely, but a book reopened at a saved position would
      // flash its opening lines before jumping — so that path keeps waiting
      // for the complete fetch, same as before this change.
      const scrollTargetPromise: Promise<string | undefined> = scrollToId
        ? Promise.resolve(scrollToId)
        : userId
          ? Promise.resolve(
              supabase.from('reading_progress').select('passage_id').eq('user_id', userId).eq('book_id', bookId).maybeSingle(),
            ).then(({ data }) => (data as any)?.passage_id ?? undefined)
          : Promise.resolve(undefined);

      // Progressive reveal (2026-09-14, following the WAVE bump above): once
      // it's known we're landing at the top, render each wave's passages as
      // it lands instead of blocking on the whole book — دیوان شمس/شاهنامه
      // (45k/50k passages, this corpus's two largest books by far) still take
      // a few seconds even at WAVE=16, and a bare spinner for that whole span
      // reads as hung. `revealed` and `streaming` are plain closure vars, not
      // state — they're written from a synchronous callback (`onPage`, fired
      // from inside collectPassages' own synchronous per-wave loop) and read
      // by scrollTargetPromise's own handler; either can settle first.
      let streamingKnown = false, streaming = false, revealed = false;
      const revealIfReady = (rows: Passage[]) => {
        if (!streamingKnown || !streaming) return;
        setPassages(rows.slice());
        if (!revealed) { revealed = true; setLoading(false); setIsStreamingMore(true); }
      };
      let latestRows: Passage[] = [];
      const onPage: OnPage = (_rows, allSoFar) => {
        latestRows = allSoFar as Passage[];
        setStreamProgress(latestRows.length);
        revealIfReady(latestRows);
      };
      scrollTargetPromise.then(target => {
        streamingKnown = true;
        streaming = !target;
        revealIfReady(latestRows);
      });
      const fetchAllPassages = () => collectPassages(fetchPage, BATCH, onPage);

      // Last 2 opened cloud books are cached so a return from Settings / Notes /
      // Tags / X-Refs (which unmount the reader) doesn't re-fetch the whole book.
      let bookData: any, passageData: any[];
      const cachedBook = getCachedBook(bookId);
      if (cachedBook) {
        bookData = cachedBook.bookData;
        passageData = cachedBook.passageData as any[];
      } else {
        const bookDataPromise = withSessionRetry(() => supabase.from('books').select('title, citation_format, language, authors(name), footnotes').eq('id', bookId).single());
        // Reveal the title as soon as it's ready rather than waiting on the
        // full passage fetch too — a single-row query, always fast, and
        // harmless to set again from the unconditional block below once
        // everything settles.
        bookDataPromise.then(async bd => {
          if (bd) {
            setBook({ title: bd.title, authorName: (bd.authors as any)?.name ?? '', citationFormat: (bd as any).citation_format ?? 'author_book_paragraph', language: bcp47((bd as any).language), ...shelfFlags(await categoryPromise) });
            setFootnoteMap((bd as any).footnotes ?? {});
          }
        }).catch(() => {});
        [bookData, passageData] = await Promise.all([bookDataPromise, fetchAllPassages()]);
        putCachedBook(bookId, { bookData, passageData });
      }
      bookFullyLoadedRef.current = true;
      setStreamProgress(null);
      setIsStreamingMore(false);

      if (bookData) {
        setBook({ title: bookData.title, authorName: (bookData.authors as any)?.name ?? '', citationFormat: (bookData as any).citation_format ?? 'author_book_paragraph', language: bcp47((bookData as any).language), ...shelfFlags(await categoryPromise) });
        setFootnoteMap((bookData as any).footnotes ?? {});
      }

      const ps: Passage[] = passageData ?? [];
      setPassages(ps);

      // Load existing annotations asynchronously so the book renders immediately.
      if (ps.length > 0) {
        loadAnnotations(ps.map(p => p.id)).catch(() => {});
      }

      // Build TOC. Native-numbered books (e.g. The Hidden Words) nest each
      // numbered entry under its section (Arabic/Persian) as a depth-1 child,
      // anchored to the number-only passage ("1.", paragraph_number null).
      const tocEntries: TocEntry[] = [];
      if ((bookData as any)?.citation_format === 'author_book_section_native_number') {
        let lastChapter: string | null = null;
        for (const p of ps) {
          if (p.chapter_label && p.chapter_label !== lastChapter) {
            lastChapter = p.chapter_label;
            tocEntries.push({ label: p.chapter_label, passageId: p.id, depth: 0 });
          }
          const num = p.paragraph_number == null ? /^\s*(\d+)\.?\s*$/.exec(p.content || '') : null;
          if (num) tocEntries.push({ label: num[1], passageId: p.id, depth: 1 });
        }
      } else if (PRAYER_STYLE_BOOKS.has(bookId)) {
        // Bahá'í Prayers: chapter_label = "Chapter, Subchapter" → split into two levels.
        let lastChapter: string | null = null;
        let lastSub: string | null = null;
        for (const p of ps) {
          const cl = p.chapter_label || '';
          const ci = cl.indexOf(', ');
          const chap = ci !== -1 ? cl.slice(0, ci) : cl;
          const sub = ci !== -1 ? cl.slice(ci + 2).trim() : '';
          if (chap && chap !== lastChapter) {
            lastChapter = chap; lastSub = null;
            tocEntries.push({ label: chap, passageId: p.id, depth: 0 });
          }
          if (sub && sub !== lastSub) {
            lastSub = sub;
            tocEntries.push({ label: sub, passageId: p.id, depth: 1 });
          }
        }
      } else if (NESTED_TOC_BOOKS.has(bookId)) {
        // Books with a real two-level structure: chapter_label = chapter (depth 0),
        // section_title = sub-chapter (depth 1).
        let lastChapter: string | null = null;
        let lastSection: string | null = null;
        for (const p of ps) {
          if (p.chapter_label && p.chapter_label !== lastChapter) {
            lastChapter = p.chapter_label;
            lastSection = null;
            tocEntries.push({ label: p.chapter_label, passageId: p.id, depth: 0 });
          }
          if (p.section_title && p.section_title !== lastSection) {
            lastSection = p.section_title;
            tocEntries.push({ label: p.section_title, passageId: p.id, depth: 1 });
          }
        }
      } else {
        const seen = new Set<string>();
        for (const p of ps) {
          const label = p.chapter_label || p.section_title;
          if (label && !seen.has(label)) {
            seen.add(label);
            tocEntries.push({ label, passageId: p.id });
          }
        }
      }
      setToc(tocEntries);
      tocForBookRef.current = bookId;

      // Resolve scroll target: explicit passageId > saved cloud progress > top.
      // When no explicit scrollToId was given, scrollTargetPromise (kicked off
      // concurrently with the passage fetch, above) already queried
      // reading_progress — reuse it instead of re-querying. `??` short-
      // circuits, so the promise is never even awaited when scrollToId IS
      // given. An explicit scrollToId that turns out invalid still needs its
      // own saved-position fallback query below, since that outcome couldn't
      // be known until the passages were in.
      let resolvedScrollId = scrollToId ?? await scrollTargetPromise;
      if (resolvedScrollId && !ps.some(p => p.id === resolvedScrollId)) {
        // Graceful degradation: an annotation's target passage no longer
        // exists in this book (content moved or was edited during a
        // re-ingest). Match the annotation's own quoted text against the
        // book's own passages (already fully fetched into `ps`) instead of
        // silently falling through to the book's top.
        const nearest = snapshotText ? findNearestPassageId(snapshotText, ps) : null;
        if (nearest) {
          console.warn(`[ReaderPanel] passageId ${resolvedScrollId} not found in ${bookId}; degraded to nearest passage ${nearest} via snapshot text match`);
        }
        resolvedScrollId = nearest ?? undefined;
      }
      if (!resolvedScrollId && userId) {
        const { data: saved } = await supabase
          .from('reading_progress')
          .select('passage_id')
          .eq('user_id', userId)
          .eq('book_id', bookId)
          .maybeSingle();
        if (saved?.passage_id) resolvedScrollId = saved.passage_id;
      }

      // Dismiss the loading spinner now so passages are in the DOM before the scroll fires
      setLoading(false);

      if (resolvedScrollId) {
        lastSavedPidRef.current = resolvedScrollId;
        // Opened on a saved spot (not a search/notification jump): show the
        // bookmark where the page top lands.
        if (!target?.flashPassage && !target?.highlightQuery) setPlaceMark({ pid: resolvedScrollId, top: 16 });
        scrollToPassageWhenReady(resolvedScrollId);
        if (target?.flashPassage) flashPassageWhenReady(resolvedScrollId);
        if (target?.highlightQuery) {
          setSearchHighlight({ passageId: resolvedScrollId, query: target.highlightQuery });
          setTimeout(() => setSearchHighlight(null), 5000);
        } else if (target?.passageSnapshot) {
          // Same tap-and-hold-quote case as above, but for a book that wasn't
          // already open (a fresh loadBook rather than the same-book branch).
          setSearchHighlight({ passageId: resolvedScrollId, query: target.passageSnapshot, exact: true });
          setTimeout(() => setSearchHighlight(null), 5000);
        }
      } else {
        scrollRef.current?.scrollTo({ top: 0 });
      }

      // The "recently viewed" reading_progress row is written by the 10s timer
      // effect below, not here — a brief open to check a reference should not
      // land in the Home list. Scrolling writes the real position sooner, via
      // saveProgress(). (lastSavedPidRef is already set above when there is a
      // resolved scroll target.)
    } catch (err) {
      console.error('[ReaderPanel] cloud book load error:', err);
      setPassages([]);
      setBook({ title: t('reader.contentLoadFailed'), authorName: '', citationFormat: 'author_book_paragraph' });
    } finally {
      setLoading(false);
    }
  }

  // Handle text selection — show action bar. Shared by the mouse (mouseup) and
  // touch (touchend / selectionchange) paths.
  const buildSelectionBar = useCallback(() => {
    const sel = window.getSelection();
    const resolved = resolveSelectionPassages(sel, scrollRef.current ?? readerRef.current);
    if (!resolved) { setSelectionBar(null); return; }
    const range = sel!.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const containerRect = readerRef.current?.getBoundingClientRect();
    if (!containerRect) return;
    setSelectionBar({
      x: rect.left + rect.width / 2 - containerRect.left,
      // Clears the bar's ~56px icon-over-label height above the selection.
      y: rect.top - containerRect.top - 60,
      text: resolved.text.trim(),
      startPassageId: resolved.startPassageId,
      endPassageId: resolved.endPassageId,
      startOffset: range.startOffset,
      endOffset: range.endOffset,
    });
    logEvent('selection_made', { bookId: target?.bookId ?? null }, userId || null);
  }, [target?.bookId, userId]);

  const handleMouseUp = useCallback(() => { buildSelectionBar(); }, [buildSelectionBar]);

  // Touch selection: iOS/Android browsers do not reliably fire mouseup after a
  // long-press text selection, so also raise the bar when a touch selection
  // settles. Debounced — selectionchange fires continuously during a drag.
  useEffect(() => {
    if (isImported) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    let touchActive = false;
    const onTouchStart = () => { touchActive = true; };
    const onTouchEnd = () => {
      if (!touchActive) return;
      touchActive = false;
      if (t) clearTimeout(t);
      t = setTimeout(() => { buildSelectionBar(); }, 150);
    };
    const onSelectionChange = () => {
      if (!touchActive) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => { buildSelectionBar(); }, 400);
    };
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (t) clearTimeout(t);
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [isImported, buildSelectionBar]);

  // The selection's citation ("— Author, Book, Chapter, p.N") for the quote card
  // (the web bar has no Copy: Ctrl/Cmd+C and right-click already do that).
  // Mirrors the mobile app's per-format citations.
  function selectionCitation(): string {
    if (!selectionBar) return '';
    const passage = passages.find(p => p.id === selectionBar.startPassageId);

    let citation = '';
    const fmt = book?.citationFormat ?? 'author_book_paragraph';
    // Bahá'í Prayers: cite by sub-chapter only (no author), e.g.
    // "— Bahá'í Prayers, Aid and Assistance, p.3." Mirrors the mobile app.
    const BAHAI_PRAYERS_ID = '0585a670-a168-49e5-a748-44c040ec33d4';
    if (target?.bookId === BAHAI_PRAYERS_ID) {
      const cl = passage?.chapter_label ?? '';
      const ci = cl.indexOf(',');
      const sub = (ci >= 0 ? cl.slice(ci + 1) : cl).trim();
      const para = passage?.paragraph_number ? `p.${passage.paragraph_number}` : null;
      citation = '— ' + [book?.title, sub || null, para].filter(Boolean).join(', ');
    } else if (fmt === 'scripture_sura_verse' || fmt === 'bible' || fmt === 'book_chapter_verse'
      || fmt === 'tanakh' || fmt === 'numbered_sections') {
      // Scripture: the shared builder, so the collection name is in the BOOK's
      // language ("— 圣经, 加拉太书 3:28", never "— The Bible, 加拉太书 3:28")
      // and matches every other citation on both platforms. This branch used
      // to hard-code the English names (fixed 2026-11-28).
      citation = '— ' + buildCitation(passage, { title: book?.title, citation_format: fmt, language: book?.language });
    } else if (fmt === 'author_book_section_native_number') {
      // The Hidden Words: section in chapter_label, native number in paragraph_number.
      const author = book?.authorName && book.authorName !== book?.title ? book.authorName : null;
      const loc = [passage?.chapter_label, passage?.paragraph_number].filter(v => v != null && v !== '').join(' ');
      citation = '— ' + [author, book?.title, loc].filter(Boolean).join(', ');
    } else {
      const author = book?.authorName && book.authorName !== book?.title ? book.authorName : null;
      const location = passage?.chapter_label || passage?.section_title || null;
      const para = passage?.paragraph_number ? `p.${passage.paragraph_number}` : null;
      const citationParts = [author, book?.title, location, para].filter(Boolean);
      citation = citationParts.length ? `— ${citationParts.join(', ')}` : '';
    }
    return citation;
  }

  // Share the selection as a quote card (same parchment card as mobile).
  function handleShareCard() {
    if (!selectionBar) return;
    // Past the quote-card limit the text would be too small to read: offer it
    // as text instead, and leave the selection alone so Cancel keeps it.
    const tooLong = !fitsQuoteCard(selectionBar.text, book?.language);
    setQuoteCard({ text: selectionBar.text, citation: selectionCitation(), tooLong });
    if (tooLong) {
      const sel = window.getSelection();
      tooLongRestoreRef.current = { range: sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null, bar: selectionBar };
      return;
    }
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
  }

  // Cancel on the too-long message: the selection and its bar come back as they were.
  function cancelTooLongShare() {
    const saved = tooLongRestoreRef.current;
    tooLongRestoreRef.current = null;
    setQuoteCard(null);
    if (!saved) return;
    if (saved.range) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(saved.range);
    }
    setSelectionBar(saved.bar);
  }

  // After sharing it as text, the selection has done its job.
  function finishTooLongShare() {
    tooLongRestoreRef.current = null;
    setQuoteCard(null);
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
  }

  async function handleTagIconClick(passageId: string) {
    // Load the full tag tree so the panel can show collapsible subtags.
    const { data } = await supabase
      .from('tags').select('id, name, parent_id').eq('user_id', userId);
    setAllTags((data ?? []) as Array<{ id: string; name: string; parent_id: string | null }>);
    setAnnotationPanel({ type: 'tags', passageId });
  }

  // ── Edit text selection (re-anchor) ──────────────────────────────────────────
  // Hide the panel and enter "highlight new text" mode; the next selection updates
  // the existing selection row (same id, new passage/offsets/snapshot).
  // selectionIds may hold more than one row: a single highlighted quote can spawn a
  // duplicate source selection per xref, and they must all re-anchor together.
  function startEditSelection(selectionIds: string[], reopen: { type: 'note' | 'tags' | 'xrefs'; passageId: string }) {
    if (selectionIds.length === 0) return;
    setEditingSel({ selectionIds, reopen });
    setAnnotationPanel(null);
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
  }

  function cancelEditSelection() {
    const reopen = editingSel?.reopen ?? null;
    setEditingSel(null);
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    if (reopen) setAnnotationPanel(reopen);
  }

  async function confirmEditSelection() {
    if (!editingSel || !selectionBar || !target) return;
    setSavingEdit(true);
    try {
      const bar = selectionBar;
      const { data: pidRow } = await supabase
        .from('passage_pid_map').select('pid').eq('passage_id', bar.startPassageId).maybeSingle();
      const mobilePid = pidRow?.pid ?? null;
      const now = new Date().toISOString();
      // Re-anchor every selection row in the group (xref duplicates of one quote).
      await supabase.from('selections').update({
        passage_id:    bar.startPassageId,
        start_pid:     mobilePid,
        end_pid:       mobilePid,
        start_offset:  bar.startOffset,
        end_offset:    bar.endOffset,
        snapshot_text: bar.text,
        updated_at:    now,
      }).in('id', editingSel.selectionIds);
      // No pushSelection here: the direct update above already writes to the shared
      // Supabase selections table (source of truth; mobile pulls from it) and preserves
      // book_local_id, which pushSelection's upsert would null out.
      const reopen = editingSel.reopen;
      setEditingSel(null);
      setSelectionBar(null);
      window.getSelection()?.removeAllRanges();
      await loadAnnotations(passages.map(p => p.id));
      // Reopen the panel under the (possibly new) passage. Xrefs need a refetch.
      if (reopen.type === 'xrefs') await handleXrefIconClick(bar.startPassageId);
      else setAnnotationPanel({ type: reopen.type, passageId: bar.startPassageId });
    } finally {
      setSavingEdit(false);
    }
  }

  // Fetch all quotes (selections) filed under a tag, with citations, for the tags view.
  const fetchTagQuotes = useCallback(async (tagId: string): Promise<TagQuote[]> => {
    const { data: st } = await supabase.from('selection_tags').select('selection_id').eq('tag_id', tagId);
    const selIds = [...new Set((st ?? []).map((r: any) => r.selection_id as string))];
    if (selIds.length === 0) return [];
    const { data: sels } = await supabase
      .from('selections').select('id, snapshot_text, passage_id').in('id', selIds);
    const pIds = [...new Set((sels ?? []).map((s: any) => s.passage_id).filter(Boolean))];
    const { data: pass } = pIds.length > 0
      ? await supabase.from('passages').select('id, chapter_label, section_title, paragraph_number, book_id').in('id', pIds)
      : { data: [] as any[] };
    const passMap: Record<string, any> = {};
    for (const p of (pass ?? []) as any[]) passMap[p.id] = p;
    const bIds = [...new Set(Object.values(passMap).map((p: any) => p.book_id).filter(Boolean))];
    const { data: bks } = bIds.length > 0
      ? await supabase.from('books').select('id, title, citation_format, language').in('id', bIds)
      : { data: [] as any[] };
    const bookMap: Record<string, any> = {};
    for (const b of (bks ?? []) as any[]) bookMap[b.id] = b;
    return (sels ?? []).map((s: any) => {
      const p = passMap[s.passage_id];
      const b = p ? bookMap[p.book_id] : null;
      return {
        id: s.id,
        text: s.snapshot_text ?? '',
        citation: p ? buildCitation(p, b) : '',
        bookId: b?.id ?? null,
        passageId: s.passage_id as string,
      };
    });
  }, [supabase]);

  function handleNoteIconClick(passageId: string) {
    const data = passageToNote.get(passageId);
    if (!data) return;
    setEditNoteContent(data.content);
    setAnnotationPanel({ type: 'note', passageId });
  }

  function closeAnnotationPanel() {
    setAnnotationPanel(null);
    setEditNoteContent('');
  }

  async function handleSaveEditNote() {
    if (!annotationPanel || annotationPanel.type !== 'note') return;
    const data = passageToNote.get(annotationPanel.passageId);
    if (!data || !editNoteContent.trim()) return;
    const now = new Date().toISOString();
    try {
      await supabase.from('notes').update({ content: editNoteContent.trim(), updated_at: now }).eq('id', data.noteId);
      await pushNote({ id: data.noteId, user_id: userId, selection_id: data.selectionId, content: editNoteContent.trim(), updated_at: now }).catch(() => {});
      setPassageToNote(prev => { const next = new Map(prev); next.set(annotationPanel.passageId, { ...data, content: editNoteContent.trim() }); return next; });
      closeAnnotationPanel();
    } catch {}
  }

  async function handleDeleteNote() {
    if (!annotationPanel || annotationPanel.type !== 'note') return;
    const data = passageToNote.get(annotationPanel.passageId);
    if (!data || !confirm(`${t('note.deleteTitle')}\n\n${t('note.deleteBody')}`)) return;
    try {
      await supabase.from('notes').delete().eq('id', data.noteId);
      deleteRemote('notes', data.noteId).catch(() => {});
      void cleanupOrphanedSelection(data.selectionId);
      setNotedPassageIds(prev => { const next = new Set(prev); next.delete(annotationPanel.passageId); return next; });
      setPassageToNote(prev => { const next = new Map(prev); next.delete(annotationPanel.passageId); return next; });
      closeAnnotationPanel();
    } catch {}
  }

  async function handleXrefIconClick(passageId: string) {
    if (passageToXrefs.has(passageId)) {
      setAnnotationPanel({ type: 'xrefs', passageId });
      return;
    }
    const { data: sels } = await supabase
      .from('selections').select('id, snapshot_text, start_offset, end_offset').eq('user_id', userId).eq('passage_id', passageId);
    const selIds = (sels ?? []).map((s: any) => s.id as string);
    const selSnaps = new Map((sels ?? []).map((s: any) => [s.id as string, (s.snapshot_text as string) ?? '']));
    const selAnchors = new Map((sels ?? []).map((s: any) => [s.id as string, { startOffset: (s.start_offset as number) ?? 0, endOffset: (s.end_offset as number) ?? 0 }]));
    if (selIds.length === 0) return;
    const [{ data: xrefsA }, { data: xrefsB }] = await Promise.all([
      supabase.from('xrefs').select('id, selection_a_id, selection_b_id').in('selection_a_id', selIds),
      supabase.from('xrefs').select('id, selection_a_id, selection_b_id').in('selection_b_id', selIds),
    ]);
    const allXrefs = [...(xrefsA ?? []), ...(xrefsB ?? [])] as any[];
    const xrefById = new Map(allXrefs.map((x: any) => [x.id as string, x]));
    if (xrefById.size === 0) return;
    const selIdSet = new Set(selIds);
    const otherSelIds = [...xrefById.values()].map((x: any) =>
      selIdSet.has(x.selection_a_id) ? x.selection_b_id : x.selection_a_id
    );

    // Fetch other selections without FK join — selections.passage_id has no FK to passages,
    // so PostgREST embedded-resource syntax would fail silently. Use three separate queries instead.
    const { data: otherSelData } = await supabase
      .from('selections')
      .select('id, snapshot_text, passage_id')
      .in('id', otherSelIds);
    const otherPassageIds = [...new Set((otherSelData ?? []).map((s: any) => s.passage_id).filter(Boolean))];
    const { data: passData } = otherPassageIds.length > 0
      ? await supabase.from('passages').select('id, chapter_label, section_title, paragraph_number, book_id').in('id', otherPassageIds)
      : { data: [] as any[] };
    const passMap: Record<string, any> = {};
    for (const p of (passData ?? []) as any[]) passMap[p.id] = p;
    const bookIds = [...new Set(Object.values(passMap).map((p: any) => p.book_id).filter(Boolean))];
    const { data: bookDataArr } = bookIds.length > 0
      ? await supabase.from('books').select('id, title, citation_format, language').in('id', bookIds)
      : { data: [] as any[] };
    const bookMap: Record<string, any> = {};
    for (const b of (bookDataArr ?? []) as any[]) bookMap[b.id] = b;

    const otherSelMap = new Map((otherSelData ?? []).map((s: any) => [s.id as string, s]));
    const entries: XrefViewEntry[] = [];
    for (const [xrefId, xref] of xrefById) {
      const thisSelId = selIdSet.has(xref.selection_a_id) ? xref.selection_a_id : xref.selection_b_id;
      const otherSelId = selIdSet.has(xref.selection_a_id) ? xref.selection_b_id : xref.selection_a_id;
      const other = otherSelMap.get(otherSelId) as any;
      if (!other) continue;
      const passage = passMap[other.passage_id] as any;
      const bookObj = passage ? bookMap[passage.book_id] : null;
      entries.push({
        xrefId,
        thisSelectionId: thisSelId,
        thisSnapshotText: selSnaps.get(thisSelId) ?? '',
        thisStartOffset: selAnchors.get(thisSelId)?.startOffset ?? 0,
        thisEndOffset: selAnchors.get(thisSelId)?.endOffset ?? 0,
        otherPassageId: other.passage_id,
        otherSnapshotText: other.snapshot_text ?? '',
        otherBookId: bookObj?.id ?? null,
        otherBookTitle: bookObj?.title ?? '',
        otherCitation: buildCitation(passage, bookObj),
      });
    }
    setPassageToXrefs(prev => new Map(prev).set(passageId, entries));
    setAnnotationPanel({ type: 'xrefs', passageId });
  }

  async function handleDeleteXref(passageId: string, xrefId: string) {
    if (!confirm(t('xrefs.deleteConfirm'))) return;
    try {
      const { data: ends } = await supabase
        .from('xrefs').select('selection_a_id, selection_b_id').eq('id', xrefId).maybeSingle();
      await supabase.from('xrefs').delete().eq('id', xrefId);
      deleteRemote('xrefs', xrefId).catch(() => {});
      void cleanupOrphanedSelection(ends?.selection_a_id);
      void cleanupOrphanedSelection(ends?.selection_b_id);
      const remaining = (passageToXrefs.get(passageId) ?? []).filter(e => e.xrefId !== xrefId);
      if (remaining.length === 0) {
        setPassageToXrefs(prev => { const next = new Map(prev); next.delete(passageId); return next; });
        setXrefPassageIds(prev => { const s = new Set(prev); s.delete(passageId); return s; });
        setAnnotationPanel(null);
      } else {
        setPassageToXrefs(prev => new Map(prev).set(passageId, remaining));
      }
    } catch {}
  }

  function openPanel(panel: 'tag' | 'note' | 'ai') {
    pendingSelectionRef.current = selectionBar; // capture before mousedown clears it
    setActivePanel(userId ? panel : 'signin');
    window.getSelection()?.removeAllRanges();
  }

  function closePanel() {
    setActivePanel(null);
    setSelectionBar(null);
    pendingSelectionRef.current = null;
  }

  async function handleTagSave(tagIds: string[]) {
    const bar = pendingSelectionRef.current ?? selectionBar;
    const selId = await createSelection();
    const now = new Date().toISOString();
    await Promise.all(tagIds.map(tagId =>
      supabase.from('selection_tags').insert({ selection_id: selId, tag_id: tagId, created_at: now })
    ));
    if (bar) setTaggedPassageIds(prev => new Set(prev).add(bar.startPassageId));
    if (tagIds.length > 0) noteAnnotationSaved();
  }

  async function handleNoteSave(content: string) {
    const bar = pendingSelectionRef.current ?? selectionBar;
    const selId = await createSelection();
    const now = new Date().toISOString();
    // Insert note
    const { data: noteData } = await supabase.from('notes').insert({ user_id: userId, selection_id: selId, content, created_at: now, updated_at: now }).select('id').single();
    // Push to sync service
    if (noteData) {
      await pushNote({
        id: noteData.id,
        user_id: userId,
        selection_id: selId,
        content,
        updated_at: now,
      }).catch(() => {});
    }
    noteAnnotationSaved();
    if (bar) {
      setNotedPassageIds(prev => new Set(prev).add(bar.startPassageId));
      if (noteData) {
        setPassageToNote(prev => new Map(prev).set(bar.startPassageId, {
          noteId: noteData.id,
          content,
          selectionId: selId,
          snapshotText: bar.text,
        }));
      }
    }
  }

  // Called when user clicks "Xref" in the action bar — initiates pick-mode flow
  function handleXrefStart() {
    const bar = selectionBar;
    if (!bar || !target) return;
    const from: XRefPickFrom = {
      text: bar.text,
      startPassageId: bar.startPassageId,
      bookId: target.bookId,
      passageId: bar.startPassageId,
      startOffset: bar.startOffset,
      endOffset: bar.endOffset,
    };
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    onStartXrefPick?.(from);
  }

  // Phase 6: "✦ Suggest a match" — ask the AI for candidate passages to
  // cross-reference the current single-passage selection to.
  async function handleSuggestMatch() {
    const bar = selectionBar;
    if (!bar || !target || !userId || !setXrefSuggestions) return;

    const sourcePassageId = bar.startPassageId;
    const sourceText = stripFootnoteMarkers(bar.text);

    // Stash the pick-from endpoint before clearing the bar — acceptSuggestion
    // needs the offsets/text and the bar is about to go away.
    suggestSrcRef.current = {
      text: bar.text,
      startPassageId: bar.startPassageId,
      bookId: target.bookId,
      passageId: bar.startPassageId,
      startOffset: bar.startOffset,
      endOffset: bar.endOffset,
    };

    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    setSuggesting(true);
    setSuggestError(false);
    setXrefSuggestions(null);
    setXrefSuggestSource?.({ passageId: sourcePassageId, bookId: target.bookId });

    try {
      const alreadyLinkedIds = new Set(
        (passageToXrefs.get(sourcePassageId) ?? []).map(e => e.otherPassageId),
      );
      const out = await fetchXrefSuggestions({
        supabase,
        sourceText,
        sourcePassageId,
        sourceBookUuid: target.bookId,
        // Mobile sends a bare 2-letter code and the edge fn's LANGUAGE_NAMES
        // map keys on those; book.language here is bcp47-normalized (en-US).
        language: (book?.language ?? 'en').split('-')[0],
        // TODO Phase 6: scope to same-language book uuids. Whole-library for now —
        // cross-language literal-phrase hits are rare and the AI rank stage
        // filters relevance.
        bookScope: null,
        alreadyLinkedIds,
        userId,
      });
      if (out.status === 'unavailable') setSuggestError(true);
      else setXrefSuggestions(out.suggestions);
    } catch {
      setSuggestError(true);
    } finally {
      setSuggesting(false);
    }
  }

  // Phase 6: "Use this passage" — take the reader into pick mode on the chosen
  // candidate's book. The user then selects text there and the existing
  // handlePickFromSelection saves the xref. Suggestions are NOT cleared here —
  // a cancelled pick returns to the source passage and the sheet reappears.
  function acceptSuggestion(s: XrefSuggestion) {
    const from = suggestSrcRef.current;
    if (!from) return;
    setSuggestedPickPid(s.pid);
    onStartXrefPick?.(from);
    // No snapshot: its exact-text flash re-renders the paragraph, which would
    // drop the pre-selection made below.
    onOpenBook?.(s.bookId, s.pid);
  }

  // Pre-select the accepted candidate's whole paragraph once it is in the DOM,
  // then raise the selection data the Save button uses (the same bar a manual
  // selection builds, so an adjusted selection simply replaces it).
  useEffect(() => {
    if (!suggestedPickPid || !xrefPickFrom || loading) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const p = scrollRef.current?.querySelector(`p[data-pid="${suggestedPickPid}"]`);
      if (!p) { if (++tries < 40) timer = setTimeout(tick, 75); return; }
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let first: Text | null = null, last: Text | null = null, n: Node | null;
      while ((n = walker.nextNode())) { if (!first) first = n as Text; last = n as Text; }
      if (!first || !last) return;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      buildSelectionBar();
    };
    tick();
    return () => { if (timer) clearTimeout(timer); };
  }, [suggestedPickPid, xrefPickFrom, loading, passages, buildSelectionBar]);

  // The pick ended (saved, cancelled, or the banner's Cancel) — leave the mode.
  useEffect(() => {
    if (!xrefPickFrom) setSuggestedPickPid(null);
  }, [xrefPickFrom]);

  function cancelSuggestedPick() {
    setSuggestedPickPid(null);
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    onXrefPickDone?.();
  }

  // Creates selection A (the "from") using stored pick-from data
  // Find an existing selection covering the same range so a highlight cross-referenced
  // (or also tagged/noted) more than once shares one selection row instead of duplicating it.
  async function findSelectionIdByAnchor(passageId: string, startOffset: number, endOffset: number): Promise<string | null> {
    const { data } = await supabase
      .from('selections').select('id')
      .eq('user_id', userId)
      .eq('passage_id', passageId)
      .eq('start_offset', startOffset)
      .eq('end_offset', endOffset)
      .limit(1);
    return data?.[0]?.id ?? null;
  }

  async function createSelectionFrom(from: XRefPickFrom): Promise<string> {
    const existing = await findSelectionIdByAnchor(from.startPassageId, from.startOffset, from.endOffset);
    if (existing) return existing;
    const now = new Date().toISOString();
    const [{ data: pidRow }, { data: bookRow }] = await Promise.all([
      supabase.from('passage_pid_map').select('pid').eq('passage_id', from.startPassageId).maybeSingle(),
      supabase.from('book_slug_map').select('local_id').eq('book_id', from.bookId).maybeSingle(),
    ]);
    const { data, error } = await supabase
      .from('selections')
      .insert({
        user_id:               userId,
        passage_id:            from.startPassageId,
        start_pid:             pidRow?.pid ?? null,
        end_pid:               pidRow?.pid ?? null,
        book_local_id:         bookRow?.local_id ?? null,
        anchor_schema_version: 1,
        start_offset:          from.startOffset,
        end_offset:            from.endOffset,
        snapshot_text:         from.text,
        created_at:            now,
        updated_at:            now,
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  }

  // Called when user clicks a passage while in pick mode
  async function handlePickPassage(targetPassageId: string, targetContent: string) {
    if (!xrefPickFrom || !userId || pickSaving) return;
    const from = xrefPickFrom;
    const sameBook = from.bookId === target?.bookId;
    setPickSaving(true);
    try {
      const now = new Date().toISOString();

      // Selection A: the user's original text selection
      const selIdA = await createSelectionFrom(from);

      // Selection B: the picked passage (whole passage as snapshot)
      const snapshotText = targetContent.slice(0, 500);
      const [{ data: pidRowB }, { data: passageDataB }] = await Promise.all([
        supabase.from('passage_pid_map').select('pid').eq('passage_id', targetPassageId).maybeSingle(),
        supabase.from('passages').select('book_id').eq('id', targetPassageId).maybeSingle(),
      ]);
      const { data: targetBookRow } = passageDataB?.book_id
        ? await supabase.from('book_slug_map').select('local_id').eq('book_id', passageDataB.book_id).maybeSingle()
        : { data: null };
      const existingB = await findSelectionIdByAnchor(targetPassageId, 0, snapshotText.length);
      let selBId: string;
      if (existingB) {
        selBId = existingB;
      } else {
        const { data: selB } = await supabase.from('selections').insert({
          user_id:               userId,
          passage_id:            targetPassageId,
          start_pid:             pidRowB?.pid ?? null,
          end_pid:               pidRowB?.pid ?? null,
          book_local_id:         targetBookRow?.local_id ?? null,
          anchor_schema_version: 1,
          start_offset:          0,
          end_offset:            snapshotText.length,
          snapshot_text:         snapshotText,
          created_at:            now,
          updated_at:            now,
        }).select('id').single();
        if (!selB) throw new Error('Could not create target selection');
        selBId = selB.id;
      }

      // Xref linking both selections
      const { data: xrefData } = await supabase.from('xrefs').insert({
        user_id:        userId,
        selection_a_id: selIdA,
        selection_b_id: selBId,
        created_at:     now,
        updated_at:     now,
      }).select('id').single();
      if (xrefData) {
        noteAnnotationSaved();
        await pushXref({ id: xrefData.id, user_id: userId, selection_a_id: selIdA, selection_b_id: selBId, updated_at: now }).catch(() => {});
        // Auto-generate label in background
        supabase.functions.invoke('generate-xref-label', {
          body: { text_a: from.text, text_b: snapshotText },
        }).then(async ({ data }) => {
          if (data?.label) {
            await supabase.from('xrefs').update({ label: data.label }).eq('id', xrefData.id);
          }
        }).catch(() => {});
      }

      // Navigate back to the original passage
      onXrefPickDone?.();
      // Phase 6: the suggestion flow is now complete — drop the results sheet.
      setXrefSuggestions?.(null);
      setXrefSuggestSource?.(null);

      // For same-book picks, loadBook won't re-fire so reload annotations explicitly
      if (sameBook) {
        loadAnnotations(passages.map(p => p.id)).catch(() => {});
      }
    } catch (err) {
      console.error('[ReaderPanel] handlePickPassage failed:', err);
    } finally {
      setPickSaving(false);
    }
  }

  // Called when user clicks "Pick as X-Ref" in the selection bar while in pick mode.
  // Uses the selected text (potentially spanning multiple passages) as selection B.
  async function handlePickFromSelection() {
    const bar = selectionBar;
    if (!bar || !xrefPickFrom || !userId || pickSaving) return;
    const from = xrefPickFrom;
    const sameBook = from.bookId === target?.bookId;
    setPickSaving(true);
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    try {
      const now = new Date().toISOString();

      // Selection A: the user's original text selection
      const selIdA = await createSelectionFrom(from);

      // Selection B: the selected text in the target passage(s)
      const snapshotText = bar.text.slice(0, 500);
      const [{ data: pidRowB }, { data: passageDataB }] = await Promise.all([
        supabase.from('passage_pid_map').select('pid').eq('passage_id', bar.startPassageId).maybeSingle(),
        supabase.from('passages').select('book_id').eq('id', bar.startPassageId).maybeSingle(),
      ]);
      // Resolve end_pid separately when the selection spans multiple passages
      const { data: endPidRow } = bar.endPassageId !== bar.startPassageId
        ? await supabase.from('passage_pid_map').select('pid').eq('passage_id', bar.endPassageId).maybeSingle()
        : { data: pidRowB };
      const { data: targetBookRow } = passageDataB?.book_id
        ? await supabase.from('book_slug_map').select('local_id').eq('book_id', passageDataB.book_id).maybeSingle()
        : { data: null };
      const existingB = await findSelectionIdByAnchor(bar.startPassageId, bar.startOffset, bar.endOffset);
      let selBId: string;
      if (existingB) {
        selBId = existingB;
      } else {
        const { data: selB } = await supabase.from('selections').insert({
          user_id:               userId,
          passage_id:            bar.startPassageId,
          start_pid:             pidRowB?.pid ?? null,
          end_pid:               endPidRow?.pid ?? null,
          book_local_id:         targetBookRow?.local_id ?? null,
          anchor_schema_version: 1,
          start_offset:          bar.startOffset,
          end_offset:            bar.endOffset,
          snapshot_text:         snapshotText,
          created_at:            now,
          updated_at:            now,
        }).select('id').single();
        if (!selB) throw new Error('Could not create target selection');
        selBId = selB.id;
      }

      // Xref linking both selections
      const { data: xrefData } = await supabase.from('xrefs').insert({
        user_id:        userId,
        selection_a_id: selIdA,
        selection_b_id: selBId,
        created_at:     now,
        updated_at:     now,
      }).select('id').single();
      if (xrefData) {
        noteAnnotationSaved();
        await pushXref({ id: xrefData.id, user_id: userId, selection_a_id: selIdA, selection_b_id: selBId, updated_at: now }).catch(() => {});
        supabase.functions.invoke('generate-xref-label', {
          body: { text_a: from.text, text_b: snapshotText },
        }).then(async ({ data }) => {
          if (data?.label) {
            await supabase.from('xrefs').update({ label: data.label }).eq('id', xrefData.id);
          }
        }).catch(() => {});
      }

      onXrefPickDone?.();
      // Phase 6: the suggestion flow is now complete — drop the results sheet.
      setXrefSuggestions?.(null);
      setXrefSuggestSource?.(null);
      if (sameBook) {
        loadAnnotations(passages.map(p => p.id)).catch(() => {});
      }
    } catch (err) {
      console.error('[ReaderPanel] handlePickFromSelection failed:', err);
    } finally {
      setPickSaving(false);
    }
  }

  function handlePageClick(e: React.MouseEvent<HTMLDivElement>) {
    const box = scrollRef.current;
    if (!tapToAdvance || !touchPressRef.current || !box || xrefPickFrom || editingSel || selectionBar) return;
    if ((e.target as Element).closest('button, a, sup')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    if (e.clientY < box.getBoundingClientRect().bottom - box.clientHeight * ADVANCE_ZONE) return;
    advancePage(box);
  }

  function returnToSpot() {
    markJump();
    const box = scrollRef.current;
    const el = returnSpot && document.getElementById(returnSpot.elementId);
    if (box && el) scrollToAnchor(box, { el, offset: returnSpot.offset, gap: returnSpot.gap }, 'smooth');
    else box?.scrollTo({ top: 0, behavior: 'smooth' });
    clearReturn();
  }

  function scrollToPassage(passageId: string) {
    markJump();
    if (scrollRef.current) {
      // Null at the very top of the book: '' sends the pill back there.
      const a = topPassage(scrollRef.current);
      offerReturn(a ? { elementId: a.el.id, offset: a.offset, gap: a.gap } : { elementId: '', offset: 0, gap: 0 });
    }
    document.getElementById(`p-${passageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTocOpen(false);
  }

  // Must run before the !target early return: hooks after a conditional return
  // change the hook count between renders and crash React when a book is opened.
  //
  // Resolve the TOC collapse state once per book. A persisted user choice wins;
  // otherwise seed from the fit heuristic once `toc` has loaded (see
  // tocCollapse.ts). Re-runs harmlessly while `toc` is still empty.
  const collapseResolvedForRef = useRef<string | null>(null);
  useEffect(() => {
    const bid = target?.bookId;
    if (!bid || collapseResolvedForRef.current === bid) return;
    setCollapsedToc(new Set());
    let raw: string | null = null;
    try { raw = localStorage.getItem(`immerse.toc.collapsed.${bid}`); } catch { /* private mode */ }
    if (raw) {
      try { setCollapsedToc(new Set(JSON.parse(raw))); } catch { /* keep default */ }
      collapseResolvedForRef.current = bid;
      return;
    }
    if (tocForBookRef.current !== bid) return;   // TOC for this book not loaded yet — re-runs when it is
    setCollapsedToc(seedCollapsedToc(toc, TOC_EXPAND_ROW_BUDGET));
    collapseResolvedForRef.current = bid;
  }, [target?.bookId, toc]);

  if (!target) {
    return (
      <div className="h-full flex items-center justify-center text-gray-300 dark:text-[#4A6478]">
        <div className="text-center">
          <div className="text-5xl mb-3">✦</div>
          <p className="text-sm">{t('reader.selectBook')}</p>
        </div>
      </div>
    );
  }

  function toggleTocSection(key: string) {
    setCollapsedToc(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      try { localStorage.setItem(`immerse.toc.collapsed.${target?.bookId}`, JSON.stringify([...next])); } catch {}
      return next;
    });
  }

  if (loading) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3">
        <div className="w-6 h-6 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
        {/* Only shown once a book's fetch has actually paged past its first
         *  1000 passages — an ordinary book resolves before this ever renders. */}
        {!!streamProgress && streamProgress > 1000 && (
          <p className="text-xs text-gray-400 dark:text-[#5C7A8E]">
            {t('reader.loadingCount', { count: streamProgress })}
          </p>
        )}
      </div>
    );
  }

  let lastChapter = '';
  let lastSection = '';
  const isPrayerStyle = !!target?.bookId && PRAYER_STYLE_BOOKS.has(target.bookId);
  const hasParagraphBreaks = isPrayerStyle || (!!target?.bookId && PARAGRAPH_BREAK_BOOKS.has(target.bookId));
  const isLayoutStyle = !isPrayerStyle && !!target?.bookId && PRAYER_LAYOUT_BOOKS.has(target.bookId);
  // 2026-09-16: a fixed heading tracking value (Tailwind's tracking-[0.14em]/
  // tracking-wide below) breaks Perso-Arabic letter joining, in any face —
  // see scriptNeedsHeadingLetterSpacingDisabled's own doc comment. Computed
  // once per book, reused by every eyebrow/prayer-title/section-title span
  // below rather than per passage.
  const disableHeadingTracking = scriptNeedsHeadingLetterSpacingDisabled(book?.language);
  const hasTabletDividers = !!target?.bookId && TABLET_DIVIDER_BOOKS.has(target.bookId);
  const hasTdNumbers = !!target?.bookId && TD_NUMBER_BOOKS.has(target.bookId);
  let lastPrayerSection = '';
  let prevTdNum: number | null = null; // previous passage's leading tablet number (divider books)
  let pendingDropCapAfterHeading = false; // a heading-echo row opened a chapter; cap the next real <p>

  // Build collapsible TOC rows: each depth-1 entry is keyed to its parent section
  // (depth-0 passageId); hide children of collapsed sections.
  const tocSectionChildren = new Set<string>();
  {
    let cur: string | null = null;
    for (const e of toc) { if (!e.depth) cur = e.passageId; else if (cur) tocSectionChildren.add(cur); }
  }
  const tocDisplay: { entry: TocEntry; i: number; key: string; isSection: boolean; hasChildren: boolean }[] = [];
  {
    let cur: string | null = null;
    toc.forEach((entry, i) => {
      if (!entry.depth) {
        cur = entry.passageId;
        tocDisplay.push({ entry, i, key: entry.passageId, isSection: true, hasChildren: tocSectionChildren.has(entry.passageId) });
      } else {
        const key = cur ?? entry.passageId;
        if (!collapsedToc.has(key)) tocDisplay.push({ entry, i, key, isSection: false, hasChildren: false });
      }
    });
  }

  return (
    <div className="h-full flex flex-col relative" ref={readerRef}>
      {quoteCard?.tooLong && (
        <ShareTooLongDialog
          text={quoteCard.text}
          citation={quoteCard.citation}
          language={book?.language}
          onCancel={cancelTooLongShare}
          onShared={finishTooLongShare}
        />
      )}
      {quoteCard && !quoteCard.tooLong && (
        <QuoteCardDialog
          text={quoteCard.text}
          citation={quoteCard.citation}
          bookTitle={book?.title ?? ''}
          language={book?.language}
          onClose={() => setQuoteCard(null)}
        />
      )}
      {finishedTitle !== null && (
        <BookFinishedDialog
          title={finishedTitle}
          onDone={() => setFinishedTitle(null)}
          onChooseNext={() => { setFinishedTitle(null); onOpenLibrary?.(); }}
        />
      )}
      {marginHintShown && (
        <FirstUseHint
          text={t('hints.marginIcon')}
          onClose={() => setMarginHintShown(false)}
          className="absolute top-3 inset-x-4 z-40 max-w-xl mx-auto"
        />
      )}
      {/* Progressive-reveal banner: the book's start is already visible below,
       *  the rest is still streaming in behind it (see loadBook). Only ever
       *  shown for a book whose fetch spans more than one page — see the
       *  streaming-eligibility check in loadBook (no saved position to jump
       *  to, so there's nothing for this to visually interrupt). */}
      {isStreamingMore && (
        <div ref={streamBannerRef} className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 bg-white/95 dark:bg-[#1B2A38]/95 border border-gray-200 dark:border-[#2D4050] rounded-full shadow-sm text-xs text-gray-500 dark:text-[#8FA4B8]">
          <div className="w-3 h-3 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
          {t('reader.loadingMoreBanner')}
        </div>
      )}

      {/* Text settings (Aa) and TOC buttons */}
      <div className="absolute top-4 end-4 z-20 flex gap-2">
      {!pdfUrl && passages.length > 0 && (
        <button
          onClick={() => { setTocOpen(false); setAppearanceOpen(o => !o); }}
          className="p-2 bg-white dark:bg-[#1B2A38] border border-gray-200 dark:border-[#2D4050] rounded-lg hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors shadow-sm"
          title={t('settings.readerAppearance')}
          aria-label={t('settings.readerAppearance')}
          aria-expanded={appearanceOpen}
        >
          <span className="flex w-5 h-5 items-center justify-center text-[15px] leading-none font-semibold text-gray-600 dark:text-[#8FA4B8]" aria-hidden>Aa</span>
        </button>
      )}
      {toc.length > 0 && (
        <button
          onClick={() => { setAppearanceOpen(false); setTocOpen(o => !o); }}
          className="p-2 bg-white dark:bg-[#1B2A38] border border-gray-200 dark:border-[#2D4050] rounded-lg hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors shadow-sm"
          title={t('reader.tocButtonHint')}
        >
          <svg width="20" height="20" viewBox="0 0 22 22" fill="none">
            <circle cx="3" cy="4"  r="1.5" fill="currentColor" className="text-gray-600 dark:text-[#8FA4B8]" />
            <line x1="6" y1="4"  x2="20" y2="4"  stroke="currentColor" strokeWidth="1.2" className="text-gray-600 dark:text-[#8FA4B8]" />
            <circle cx="3" cy="9"  r="1.5" fill="currentColor" className="text-gray-600 dark:text-[#8FA4B8]" />
            <line x1="6" y1="9"  x2="20" y2="9"  stroke="currentColor" strokeWidth="1.2" className="text-gray-600 dark:text-[#8FA4B8]" />
            <circle cx="3" cy="14" r="1.5" fill="currentColor" className="text-gray-600 dark:text-[#8FA4B8]" />
            <line x1="6" y1="14" x2="20" y2="14" stroke="currentColor" strokeWidth="1.2" className="text-gray-600 dark:text-[#8FA4B8]" />
          </svg>
        </button>
      )}
      </div>

      {appearanceOpen && (
        <ReaderAppearancePanel supabase={supabase} userId={userId || null} onClose={closeAppearance} />
      )}

      {/* Back to where you were: ten seconds after a contents jump. Always in
          the page, so it can fade out; inert while hidden. */}
      <button
        onClick={returnToSpot}
        inert={!returnSpot}
        className={`absolute ${isStreamingMore ? 'bottom-14' : 'bottom-4'} left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 ps-3 pe-4 py-2 whitespace-nowrap bg-white dark:bg-[#1B2A38] border border-gray-200 dark:border-[#2D4050] rounded-full shadow-md text-sm font-medium text-gray-700 dark:text-[#D2DCE8] hover:bg-gray-50 dark:hover:bg-[#243040] transition-opacity duration-300 ${
          returnSpot ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <span className="text-lg leading-none rtl:-scale-x-100" aria-hidden>‹</span>
        {t('reader.backToPlace')}
      </button>

      {/* TOC panel */}
      {tocOpen && (
        <>
          <div className="absolute inset-0 z-10" onClick={() => setTocOpen(false)} />
          <div className="absolute top-12 end-4 z-20 w-72 max-h-[768px] overflow-y-auto bg-white dark:bg-[#1B2A38] rounded-xl shadow-xl border border-gray-200 dark:border-[#2D4050]">
            <div className="px-4 py-3 border-b border-gray-100 dark:border-[#2D4050] font-semibold text-sm text-gray-700 dark:text-[#B8C7D6]">
              {t('reader.tableOfContents')}
            </div>
            {tocDisplay.map(({ entry, i, key, hasChildren }) => (
              <div key={i} className="flex items-stretch border-b border-gray-50 dark:border-[#2D4050]/60 last:border-0">
                <button
                  onClick={() => scrollToPassage(entry.passageId)}
                  className={`flex-1 text-start py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors ${
                    entry.depth ? 'ps-10 pe-2 text-gray-500 dark:text-[#8FA4B8]' : 'px-4 text-gray-700 dark:text-[#B8C7D6] font-medium'
                  }`}
                >
                  {entry.label}
                </button>
                {hasChildren && (
                  <button
                    onClick={() => toggleTocSection(key)}
                    className="w-10 shrink-0 flex items-center justify-center text-gray-400 dark:text-[#5C7A8E] hover:text-gray-700 dark:hover:text-[#B8C7D6] hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors"
                    title={collapsedToc.has(key) ? t('reader.expand') : t('reader.collapse')}
                    aria-label={collapsedToc.has(key) ? t('reader.expandSection') : t('reader.collapseSection')}
                  >
                    <span className={`text-base inline-block transition-transform duration-150 ${collapsedToc.has(key) ? '' : 'rotate-90'} rtl:-scale-x-100`}>›</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Selection action bar — the xref pick bar below replaces it while a
          second passage is being picked */}
      {selectionBar && !xrefPickFrom && (
        <div
          ref={selectionBarRef}
          className="absolute z-30 flex items-center bg-gray-900 rounded-2xl px-1.5 py-1.5 shadow-xl"
          style={{ left: Math.max(8, selectionBar.x - 150), top: Math.max(8, selectionBar.y) }}
        >
          {(editingSel
            ? [{ label: savingEdit ? t('reader.updating') : t('reader.updateSelection'), onClick: confirmEditSelection, hint: undefined as string | undefined, icon: undefined as ReactNode }]
            : [
                // Glyph over a short label, like the nav — colours match the
                // mobile selection bar (tagBlue / noteYellow / xrefGreen / teal).
                { label: t('reader.actionTag'),  onClick: () => openPanel('tag'), hint: 'Add this selection to a compilation', icon: <TagIcon size={20} color="#5B8EC4" /> },
                { label: t('reader.actionNote'), onClick: () => openPanel('note'), hint: 'Add a note about this selection', icon: <NoteIcon size={20} color="#D4BC6A" /> },
                { label: t('reader.actionXref'), onClick: handleXrefStart, hint: 'Add a cross-reference linking this selection to another', icon: <XRefIcon size={20} color="#5A9460" /> },
                ...(setXrefSuggestions && selectionBar.startPassageId === selectionBar.endPassageId
                  ? [{ label: t('xref.suggestMatch'), onClick: handleSuggestMatch, hint: 'Let AI suggest a passage to cross-reference', icon: <span className="text-[17px] leading-5 text-[#6BB073]">✦</span> }]
                  : []),
                { label: t('reminders.shareCard'), onClick: handleShareCard, hint: 'Share this selection as a quote card', icon: (
                  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M10 12 V2.5 M6.5 6 L10 2.5 L13.5 6 M4.5 9 V16 H15.5 V9" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  </svg>
                ) },
                { label: t('reader.actionAi'),   onClick: () => openPanel('ai'), hint: 'Get an AI-generated summary of this selection', icon: <SparklesIcon size={20} color="#2D9DB3" /> },
              ]
          ).map(({ label, onClick, hint, icon }) => (
            <button
              key={label}
              onClick={onClick}
              disabled={savingAnnotation || pickSaving || savingEdit}
              title={hint}
              aria-label={label}
              className={icon
                ? 'flex flex-col items-center justify-center gap-0.5 min-w-[56px] max-w-[128px] px-2 py-1 text-white hover:bg-white/15 rounded-xl transition-colors disabled:opacity-50'
                : 'px-[15px] py-[7px] text-sm font-medium text-white hover:bg-white/20 rounded-xl transition-colors disabled:opacity-50'}
            >
              {icon && <span className="h-5 flex items-center justify-center">{icon}</span>}
              <span className={icon ? 'text-[11px] leading-tight text-white/80 truncate max-w-full' : undefined}>{label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Edit-text-selection banner */}
      {editingSel && (
        <div className="shrink-0 bg-[#1B6B7B]/10 dark:bg-[#2D9DB3]/10 border-b border-[#1B6B7B]/20 dark:border-[#2D9DB3]/20 ps-5 pe-28 py-3 flex items-center justify-between gap-3 z-10">
          <p className="flex-1 min-w-0 text-sm text-[#1B6B7B] dark:text-[#2D9DB3]">
            {t('reader.editSelectionHint')} <span className="font-semibold">{t('reader.updateSelection')}</span>.
          </p>
          <button
            onClick={cancelEditSelection}
            className="shrink-0 text-sm text-gray-500 dark:text-[#8FA4B8] hover:text-gray-700 dark:hover:text-[#B8C7D6] font-medium"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Xref pick-mode banner */}
      {xrefPickFrom && (
        <div className="shrink-0 bg-[#1B6B7B]/10 dark:bg-[#2D9DB3]/10 border-b border-[#1B6B7B]/20 dark:border-[#2D9DB3]/20 ps-5 pe-28 py-3 flex items-center justify-between gap-3 z-10">
          <div className="flex-1 min-w-0">
            {pickSaving ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin shrink-0" />
                <span className="text-sm text-[#1B6B7B] dark:text-[#2D9DB3] font-medium">{t('reader.savingXref')}</span>
              </div>
            ) : (
              <>
                <p className="text-sm font-semibold text-[#1B6B7B] dark:text-[#2D9DB3]">{t('reader.pickTargetHint')}</p>
                <p className="text-xs text-gray-500 dark:text-[#8FA4B8] truncate mt-0.5">
                  "{xrefPickFrom.text.length > 80 ? xrefPickFrom.text.slice(0, 80) + '…' : xrefPickFrom.text}"
                </p>
              </>
            )}
          </div>
          {/* No Cancel here — the pick bar at the bottom carries Cancel / Save. */}
        </div>
      )}

      {/* PDF viewer */}
      {pdfUrl && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {book && (
            <div className="px-6 py-3 border-b border-gray-100 dark:border-[#2D4050] shrink-0">
              <h1 className="text-base font-semibold text-gray-900 dark:text-[#E2EAF2] truncate">{book.title}</h1>
            </div>
          )}
          {/* A view-only PDF is a scan with no text layer. Say why nothing can be
              selected and point to an OCR app — the app does no OCR itself
              (owner's decision, mobile docs/backlog.md). */}
          <p className="px-6 py-2.5 text-sm text-gray-600 dark:text-[#9FB0C0] bg-gray-50 dark:bg-[#1A2733] border-b border-gray-100 dark:border-[#2D4050] shrink-0">
            {t('reader.scannedPdfNotice')}
          </p>
          <embed src={pdfUrl} type="application/pdf" className="flex-1 w-full" />
        </div>
      )}

      {/* Passage content */}
      {!pdfUrl && <div ref={scrollRef} className="flex-1 overflow-y-auto" onMouseUp={isImported ? undefined : handleMouseUp} onPointerDown={e => { touchPressRef.current = e.pointerType === 'touch'; }} onClick={handlePageClick}>
        {/* lang/dir come from the BOOK, not the interface. <html dir> is set from
            the UI language, and without this the reader inherited it — so a
            right-to-left interface right-aligned every English and Spanish
            passage. Also gives the browser the right font fallback per script. */}
        {/* .reader-page carries the typography (globals.css) — typeface, line
            height, measure, margins, justification, indent, spacing, weight and
            page colour, all driven by CSS variables that applyReaderPrefs()
            sets on :root. The fixed `max-w-[70ch] px-8` and `leading-relaxed`
            it replaces were what made these unadjustable on web.
            data-smoothing is what turns on antialiasing for dark themes only. */}
        <div
          className="reader-page mx-auto py-12"
          data-smoothing={readerSmoothing ? 'dark' : undefined}
          lang={bcp47(book?.language)}
          dir={directionOf(bcp47(book?.language))}
        >
          {book && (
            <div className="mb-12 text-center">
              <h1 className="text-2xl font-semibold text-gray-900 dark:text-[#E2EAF2] leading-snug">{book.title}</h1>
              {book.authorName && <p className="text-sm text-gray-400 dark:text-[#5C7A8E] mt-2">{book.authorName}</p>}
            </div>
          )}

          {passages.map(passage => {
            const showChapter = passage.chapter_label && passage.chapter_label !== lastChapter;
            const showSection = passage.section_title && passage.section_title !== lastSection;
            if (showChapter) lastChapter = passage.chapter_label!;
            if (showSection) lastSection = passage.section_title!;

            // A chunk's leading <h2>/<h3> is stored as a passage row of its own —
            // its data-pid is a real annotation anchor, so the sync scripts must
            // keep it — which means the heading text arrives here a second time,
            // as a body paragraph identical to the divider we just drew above it.
            // Draw the divider, skip the echo. The row's wrapper stays so a
            // selection anchored at the chapter start keeps its gutter icon.
            // A heading with a footnote ("…Fasting[3]") still echoes its label,
            // which carries no marker — compare without markers, and draw the
            // eyebrow from the row's own text so the note stays tappable.
            const headingPlain = passage.paragraph_number === 0 ? stripFootnoteMarkers(passage.content).replace(/\[\s*\]/g, '').trim() : null;
            const isHeadingEcho =
              passage.paragraph_number === 0 &&
              (passage.content === passage.chapter_label ||
               passage.content === passage.section_title ||
               (headingPlain !== passage.content &&
                (headingPlain === passage.chapter_label || headingPlain === passage.section_title)));
            const headingNotes = isHeadingEcho && headingPlain !== passage.content
              ? (n: string) => setActiveFootnote({ num: n, text: resolveFootnoteText(passage, n, footnoteMap) })
              : null;
            const headingText = (label: string) => headingNotes && headingPlain === label
              ? renderFootnotes(passage.content, headingNotes, `h-${passage.id}-`, false, n => !!resolveFootnoteText(passage, n, footnoteMap))
              : label;

            // Letter date-lines ("19 December 1922", "[circa 30 July 1936]",
            // "8 February [1939]") render as bold sub-headings and are skipped by
            // the drop cap. Widened past a bare "D Month YYYY" to the bracketed /
            // "circa" forms This Decisive Hour uses (mirrors the corpus
            // p.letter-date class set by fix4cSectionEyebrows.mjs).
            const isLetterDate = /^\[?\s*(?:circa\s+)?(?:\d{1,2}\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\[?\d{4}\]?/.test(passage.content);
            const isCredit = isCreditPassage(passage, { jainShelf: book?.isJain });
            const isStanza = isPsalmStanzaHeading(passage);
            // A Persian/Arabic tablet's frame — «هواللّه», a closing «حیفا» /
            // date, a compilation's «(… شمارۀ ۶۸) [۱]» source line. The packs
            // ship these unnumbered (paragraph_number 0), so only those rows are
            // checked. Mirrors mobile's p.l / p.attribution (src/lib/tabletFrame.ts).
            // A compilation's source line is checked in every language (French
            // «(… p. 53) [3]»); the tablet invocation/closing rules are Persian/Arabic.
            const tabletFrame = !passage.paragraph_number ? classifyTabletLine(passage.content) : null;
            const isInvocation = tabletFrame === 'invocation' && !(book?.language ?? 'en').startsWith('en');
            const isFrameEnd = tabletFrame === 'citation' || tabletFrame === 'attribution' ||
              (tabletFrame === 'closing' && isTabletScript(book?.language));

            // A heading-echo row draws the eyebrow but renders no <p>, so the
            // drop cap belongs on the next real body paragraph.
            if (showChapter && isHeadingEcho) pendingDropCapAfterHeading = true;
            const applyDropCap = dropCapEligible({
              showChapter: !!showChapter, isPrayerStyle, isHeadingEcho,
              pendingAfterHeading: pendingDropCapAfterHeading, isLetterDate, isCredit: isCredit || isInvocation || isStanza,
            });
            if (applyDropCap) pendingDropCapAfterHeading = false;

            // Prayer-style books: split "Section, Title" into a centered divider +
            // title, and peel a trailing attribution off the body.
            let prayerSection: string | null = null;
            let prayerTitle: string | null = null;
            let showPrayerDivider = false;
            let bodyText = passage.content;
            let attribution: string | null = null;
            if (isPrayerStyle) {
              if (passage.chapter_label) {
                const ci = passage.chapter_label.indexOf(', ');
                prayerSection = ci !== -1 ? passage.chapter_label.slice(0, ci) : null;
                prayerTitle   = ci !== -1 ? passage.chapter_label.slice(ci + 2) : passage.chapter_label;
                if (showChapter && prayerSection && prayerSection !== lastPrayerSection) {
                  showPrayerDivider = true;
                  lastPrayerSection = prayerSection;
                }
              }
              const m = passage.content.match(ATTRIBUTION_RE);
              if (m) { attribution = m[1]; bodyText = passage.content.slice(0, m.index!); }
            }

            // Tablet boundary inside a chapter (divider books only): the per-tablet
            // numbering resets to 1, or an unnumbered invocation line follows a
            // numbered paragraph. Chapter starts are already marked by the eyebrow.
            let showTabletDivider = false;
            if (hasTabletDividers) {
              const tdMatch = passage.content.match(LEADING_TD_RE);
              const tdNum = tdMatch ? parseInt(tdMatch[1], 10) : null;
              showTabletDivider = !showChapter && prevTdNum !== null &&
                ((tdNum === 1 && prevTdNum >= 1) || tdNum === null);
              prevTdNum = tdNum;
            }

            // Same hairline, driven by passages.opens_excerpt (backfilled by
            // scripts/markExcerptDividersWeb.mjs from the mobile reader's own
            // markKfBreaks — see src/reader/readerHtml.ts there). Suppressed
            // wherever a heading/divider is already opening this passage's
            // section, mirroring mobile's "no previous sibling" guard.
            const showExcerptDivider =
              !!passage.opens_excerpt && !showChapter && !showSection &&
              !showPrayerDivider && !showTabletDivider;

            // Glued per-tablet number → out of the body text, into the margin
            // (mirrors mobile, which hides the inline number and shows it there).
            let tdMargin: string | null = null;
            if (hasTdNumbers) {
              const glued = passage.content.match(GLUED_TD_RE);
              if (glued) {
                tdMargin = glued[1];
                bodyText = bodyText.slice(glued[1].length);
              }
            }

            // Indented paragraphs must not indent the first one under a
            // heading — the indent means "another paragraph", and there is
            // nothing before it to separate from. It is flagged here rather
            // than matched in CSS because every passage is its own wrapper and
            // the heading renders INSIDE that same wrapper, so there is no
            // sibling or `section > :first-child` relationship for a selector
            // to find.
            const opensSection =
              showChapter || showSection || showPrayerDivider || showTabletDivider || showExcerptDivider;

            return (
              <div
                key={passage.id}
                id={`p-${passage.id}`}
                data-pid={passage.id}
                data-opens-section={opensSection ? '' : undefined}
              >
                {isPrayerStyle ? (
                  <>
                    {showExcerptDivider && (
                      <div className="h-px w-16 mx-auto my-10" style={{ background: 'var(--reader-rule)' }} />
                    )}
                    {showPrayerDivider && (
                      <div className="flex items-center gap-3 mt-12 mb-1">
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                        <span className={`text-sm font-semibold uppercase text-[#1B6B7B] dark:text-[#2D9DB3]${disableHeadingTracking ? '' : ' tracking-[0.14em]'}`}>{prayerSection}</span>
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                      </div>
                    )}
                    {showChapter && prayerTitle && (
                      <h2 className="text-center text-xl font-semibold text-gray-900 dark:text-[#E2EAF2] mt-3 mb-1">
                        {prayerTitle}
                      </h2>
                    )}
                    {showSection && (
                      <h3 className={`text-center text-xs font-normal text-gray-400 dark:text-[#5C7A8E] uppercase mb-5${disableHeadingTracking ? '' : ' tracking-wide'}`}>
                        {passage.section_title}
                      </h3>
                    )}
                  </>
                ) : isLayoutStyle ? (
                  <>
                    {showExcerptDivider && (
                      <div className="h-px w-16 mx-auto my-10" style={{ background: 'var(--reader-rule)' }} />
                    )}
                    {showChapter && passage.chapter_label && (
                      <div className="flex items-center gap-3 mt-12 mb-1">
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                        <span className={`text-sm font-semibold uppercase text-[#1B6B7B] dark:text-[#2D9DB3]${disableHeadingTracking ? '' : ' tracking-[0.14em]'}`}>{headingText(passage.chapter_label!)}</span>
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                      </div>
                    )}
                    {showSection && (
                      <h2 className="text-center text-xl font-semibold text-gray-900 dark:text-[#E2EAF2] mt-3 mb-4">
                        {headingText(passage.section_title!)}
                      </h2>
                    )}
                  </>
                ) : (
                  <>
                    {showChapter && (
                      <div className="flex items-center gap-3 mt-12 mb-4">
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                        <span className={`text-sm font-semibold uppercase text-[#1B6B7B] dark:text-[#2D9DB3]${disableHeadingTracking ? '' : ' tracking-[0.14em]'}`}>{headingText(passage.chapter_label!)}</span>
                        <span className="flex-1 h-px bg-[#1B6B7B]/25 dark:bg-[#2D9DB3]/25" />
                      </div>
                    )}
                    {(showTabletDivider || showExcerptDivider) && (
                      <div className="h-px w-16 mx-auto my-10" style={{ background: 'var(--reader-rule)' }} />
                    )}
                    {showSection && (
                      <h3 className={`text-sm font-medium text-gray-400 dark:text-[#5C7A8E] uppercase text-center mt-8 mb-3${disableHeadingTracking ? '' : ' tracking-wide'}`}>
                        {headingText(passage.section_title!)}
                      </h3>
                    )}
                  </>
                )}
                <div
                  className={`relative${
                    // A hidden heading echo collapses to zero height, which would
                    // stack its gutter icons exactly on top of the next passage's
                    // and make a chapter-start annotation unclickable. Reserve a
                    // row's worth of space, but only when there is one to reach.
                    isHeadingEcho && !isImported &&
                    (taggedPassageIds.has(passage.id) || notedPassageIds.has(passage.id) || xrefPassageIds.has(passage.id))
                      ? ' min-h-9' : ''
                  }`}
                  onClick={undefined}
                >
                  {!isImported && (taggedPassageIds.has(passage.id) || notedPassageIds.has(passage.id) || xrefPassageIds.has(passage.id)) && (
                    // Pinned ICON_EDGE px from the page edge at every margin
                    // setting, like mobile — see MARGINS in lib/readerTypography.
                    <div className="absolute top-1 flex flex-col gap-1" style={{ insetInlineStart: 'calc(-1 * var(--reader-icon-gutter, 47px))' }}>
                      {taggedPassageIds.has(passage.id) && (
                        <button
                          onClick={e => { e.stopPropagation(); handleTagIconClick(passage.id); }}
                          className="w-8 h-11 flex items-center justify-center cursor-pointer hover:opacity-60 active:opacity-40 transition-opacity drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.28)]"
                          title={t('reader.viewTags')}
                        >
                          <TagIcon size={20} glyph={false} />
                        </button>
                      )}
                      {notedPassageIds.has(passage.id) && (
                        <button
                          onClick={e => { e.stopPropagation(); handleNoteIconClick(passage.id); }}
                          className="w-8 h-11 flex items-center justify-center cursor-pointer hover:opacity-60 active:opacity-40 transition-opacity drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.28)]"
                          title={t('reader.viewNote')}
                        >
                          <NoteIcon size={20} glyph={false} />
                        </button>
                      )}
                      {xrefPassageIds.has(passage.id) && (
                        <button
                          onClick={e => { e.stopPropagation(); handleXrefIconClick(passage.id); }}
                          className="w-8 h-11 flex items-center justify-center cursor-pointer hover:opacity-60 active:opacity-40 transition-opacity drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.28)]"
                          title={t('reader.viewXrefs')}
                        >
                          <XRefIcon size={20} glyph={false} />
                        </button>
                      )}
                    </div>
                  )}
                  {/* paragraph_number 0 is the corpus-wide "not numbered" sentinel —
                      real numbering starts at 1 — so a truthiness test is what
                      belongs here. `!= null` printed a literal "0" beside headings
                      and unnumbered matter like a translator's colophon. */}
                  {/* Boolean(), not a bare truthiness test: JSX renders a falsy
                      NUMBER, so `0 && <span/>` puts a literal "0" in the DOM. */}
                  {placeMark?.pid === passage.id && !isHeadingEcho && (
                    <span key={`${placeMark.pid}:${placeMark.top}`} className="place-mark" style={{ top: placeMark.top }} aria-hidden />
                  )}
                  {(tdMargin != null || Boolean(passage.paragraph_number)) && !isLetterDate && !isHeadingEcho && (
                    /* .pnum: the inline-end inset, muted colour and the
                       show/hide toggle all come from the reader variables, so
                       the gutter tracks the margin setting and can be turned
                       off entirely. */
                    <span className="pnum absolute top-[3px] text-[11px] select-none w-7 text-end leading-relaxed tabular-nums">
                      {tdMargin ?? passage.paragraph_number}
                    </span>
                  )}
                  {/* No font-serif / leading-relaxed / text-gray-800 / mb-4 and
                      no inline fontSize: every one of those is now a reader
                      variable on .reader-page, which is what makes typeface,
                      line spacing, colour and paragraph gap adjustable at all.
                      Prayer-style centring and the letter-date weight stay —
                      they are per-passage semantics, not preferences. */}
                  {!isHeadingEcho && <p
                    data-pid={passage.id}
                    // Inline: the reader's paragraph rule (alignment + first-line
                    // indent) outranks a utility class.
                    style={isStanza ? { textAlign: 'center', textIndent: 0 } : undefined}
                    className={`${isLetterDate ? 'font-bold mt-6' : ''}${isStanza ? 'font-semibold text-[0.95em] mt-6 mb-1' : ''}${isCredit ? ' credit' : ''}${!isCredit && keepsVerseLines(book) && !hasParagraphBreaks && bodyText.includes('\n') ? ' verse' : ''}${isPrayerStyle || isCredit || (keepsVerseLines(book) && !hasParagraphBreaks) ? ' whitespace-pre-line' : ''}${isPrayerStyle && !passage.chapter_label ? ' italic text-center' : ''}${isInvocation ? ' text-center font-semibold' : ''}${isFrameEnd ? ' text-end italic text-gray-500 dark:text-[#8FA4B8]' : ''}${applyDropCap ? ' dropcap-open' : ''}`}
                  >
                    <PassageContent
                      text={bodyText}
                      onFootnoteClick={n => {
                        setActiveFootnote({ num: n, text: resolveFootnoteText(passage, n, footnoteMap) });
                      }}
                      hasFootnote={n => !!resolveFootnoteText(passage, n, footnoteMap)}
                      highlight={searchHighlight?.passageId === passage.id ? searchHighlight.query : undefined}
                      highlightExact={searchHighlight?.passageId === passage.id ? searchHighlight.exact : undefined}
                      prayerBreaks={hasParagraphBreaks}
                    />
                    {attribution && (
                      <span className="block text-end italic text-gray-500 dark:text-[#8FA4B8] mt-2">{attribution}</span>
                    )}
                  </p>}
                </div>
              </div>
            );
          })}
        </div>
      </div>}

      {/* Whalie — over the text but BELOW every overlay: z-5 sits above the
          passage (which has no positioned stacking of its own) and under the
          TOC backdrop z-10 / panel z-20, the loading banner z-20, the
          selection bar z-30 and every sheet z-30/40/50. Only a click on him is
          his; the rest of the page behaves as before. Pinned by
          __tests__/ReaderPanel.whalieZ.test.ts. */}
      {!pdfUrl && book && (
        <WhalieLayer
          enabled={whalie.enabled}
          palette={whaliePaletteFor(readerTheme, appDark)}
          floor={whalieFloor}
          paused={false}
          className="z-[5]"
        />
      )}

      {/* Footnote panel */}
      {activeFootnote && (
        <>
          <div className="absolute inset-0 z-30" onClick={() => setActiveFootnote(null)} />
          <div className="absolute bottom-0 start-0 end-0 z-40 bg-white dark:bg-[#1B2A38] border-t border-gray-200 dark:border-[#2D4050] shadow-xl rounded-t-2xl px-6 py-5 min-h-[40vh] max-h-[60vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="text-xs font-bold text-[#1B6B7B] dark:text-[#2D9DB3] uppercase tracking-widest mb-2 block">
                  {t('reader.footnote')} {activeFootnote.num}
                </span>
                <p className="text-sm text-gray-700 dark:text-[#B8C7D6] leading-relaxed whitespace-pre-line">
                  {activeFootnote.text || <span className="text-gray-400 dark:text-[#5C7A8E]">{t('reader.footnoteUnavailable')}</span>}
                </p>
              </div>
              <button
                onClick={() => setActiveFootnote(null)}
                className="text-gray-400 dark:text-[#5C7A8E] hover:text-gray-600 dark:hover:text-[#8FA4B8] text-lg shrink-0 mt-0.5"
              >
                ✕
              </button>
            </div>
          </div>
        </>
      )}

      {/* Sign-in prompt for guests */}
      <PanelSheet visible={activePanel === 'signin'} onClose={closePanel} title={t('reader.signInRequired')}>
        <div className="px-5 py-8 text-center">
          <div className="text-4xl mb-4">✦</div>
          <p className="text-sm text-gray-600 dark:text-[#8FA4B8] leading-relaxed mb-6">
            {t('reader.signInBody')}
          </p>
          <a
            href="/login"
            className="block w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors text-sm"
          >
            {t('common.signInCreate')}
          </a>
        </div>
      </PanelSheet>

      {/* Annotation panels */}
      {/* selectionText uses the captured pending ref — the live selectionBar state
          gets nulled by the document mousedown listener on the first click inside
          a panel, which blanked the quote preview (and the layout shift swallowed
          that click). */}
      <TagPanel
        visible={activePanel === 'tag'}
        onClose={closePanel}
        userId={userId}
        selectionText={(pendingSelectionRef.current ?? selectionBar)?.text ?? ''}
        onSave={handleTagSave}
      />
      <NotePanel
        visible={activePanel === 'note'}
        onClose={closePanel}
        selectionText={(pendingSelectionRef.current ?? selectionBar)?.text ?? ''}
        onSave={handleNoteSave}
      />
      <AiPanel
        visible={activePanel === 'ai'}
        onClose={closePanel}
        selectionText={(pendingSelectionRef.current ?? selectionBar)?.text ?? ''}
        bookTitle={book?.title ?? ''}
        authorName={book?.authorName ?? ''}
        bookLanguage={book?.language}
        isBahai={!!book?.isBahai}
        isPro={isPro}
        userId={userId || null}
      />

      {/* Tags view panel — opened by tapping the 🏷 margin icon */}
      {(() => {
        const data = annotationPanel?.type === 'tags' ? passageToTags.get(annotationPanel.passageId) : undefined;
        return (
          <PanelSheet
            visible={annotationPanel?.type === 'tags'}
            onClose={closeAnnotationPanel}
            title={t('tagPanel.viewTitle')}
          >
            {data && (
              <div className="pt-4 pb-4">
                <div className="mx-5 mb-1 px-3 py-2.5 bg-gray-50 dark:bg-[#243040] rounded-xl border border-gray-100 dark:border-[#2D4050]">
                  <p className="font-serif text-xs text-gray-500 dark:text-[#8FA4B8] line-clamp-2">"{data.snapshotText}"</p>
                </div>
                <button
                  onClick={() => startEditSelection([data.selectionId], { type: 'tags', passageId: annotationPanel!.passageId })}
                  className="mx-5 mb-3 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
                >
                  {t('panel.editSelection')}
                </button>
                {data.tags.length === 0 ? (
                  <p className="text-sm text-gray-400 dark:text-[#5C7A8E] text-center py-4">{t('tagPanel.emptyView')}</p>
                ) : (
                  <div>
                    {data.tags.map(tag => (
                      <TagViewNode
                        key={tag.id}
                        tag={tag}
                        allTags={allTags}
                        depth={0}
                        fetchQuotes={fetchTagQuotes}
                        onOpenBook={onOpenBook ? (bookId, passageId, passageSnapshot) => { onOpenBook(bookId, passageId, passageSnapshot); closeAnnotationPanel(); } : undefined}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </PanelSheet>
        );
      })()}

      {/* Note edit panel — opened by tapping the 📝 margin icon */}
      {(() => {
        const data = annotationPanel?.type === 'note' ? passageToNote.get(annotationPanel.passageId) : undefined;
        return (
          <PanelSheet
            visible={annotationPanel?.type === 'note'}
            onClose={closeAnnotationPanel}
            title={t('note.title')}
            footer={
              <div className="flex gap-3">
                <button
                  onClick={handleDeleteNote}
                  className="px-4 py-2.5 rounded-xl border border-red-200 text-sm text-red-600 hover:bg-red-50 transition-colors"
                >
                  {t('common.delete')}
                </button>
                <button
                  onClick={handleSaveEditNote}
                  className="flex-1 py-2.5 rounded-xl bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white text-sm font-semibold hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors"
                >
                  {t('common.save')}
                </button>
              </div>
            }
          >
            {data && (
              <div className="px-5 pt-4 pb-2">
                <div className="mb-1 px-3 py-2.5 bg-gray-50 dark:bg-[#243040] rounded-xl border border-gray-100 dark:border-[#2D4050]">
                  <p className="font-serif text-xs text-gray-500 dark:text-[#8FA4B8] line-clamp-2">"{data.snapshotText}"</p>
                </div>
                <button
                  onClick={() => startEditSelection([data.selectionId], { type: 'note', passageId: annotationPanel!.passageId })}
                  className="mb-4 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
                >
                  {t('panel.editSelection')}
                </button>
                <textarea
                  autoFocus
                  value={editNoteContent}
                  onChange={e => setEditNoteContent(e.target.value)}
                  rows={5}
                  className="w-full border border-gray-200 dark:border-[#2D4050] rounded-xl px-4 py-3 text-sm text-gray-900 dark:text-[#E2EAF2] outline-none focus:ring-2 focus:ring-[#1B6B7B]/30 dark:focus:ring-[#2D9DB3]/30 focus:border-[#1B6B7B] dark:focus:border-[#2D9DB3] resize-none leading-relaxed"
                />
              </div>
            )}
          </PanelSheet>
        );
      })()}

      {/* Xref view panel — opened by tapping the chain-link margin icon */}
      {(() => {
        const entries = annotationPanel?.type === 'xrefs' ? (passageToXrefs.get(annotationPanel.passageId) ?? []) : [];
        const thisSnap = entries[0]?.thisSnapshotText ?? '';
        // Edit re-anchors the source quote shown at top. One highlight can spawn a
        // duplicate source selection per xref, so gather every source selection covering
        // the same range (offsets) as the displayed quote and move them all together.
        // Matching on offsets (not snapshot text) avoids touching a different highlight
        // that happens to share identical text.
        const first = entries[0];
        const editSelIds = first
          ? [...new Set(
              entries
                .filter(e => e.thisStartOffset === first.thisStartOffset && e.thisEndOffset === first.thisEndOffset)
                .map(e => e.thisSelectionId),
            )]
          : [];
        return (
          <PanelSheet
            visible={annotationPanel?.type === 'xrefs'}
            onClose={closeAnnotationPanel}
            title={t('xref.title')}
          >
            <div className="px-5 pt-4 pb-4">
              {thisSnap && (
                <div className="mb-1 px-3 py-2.5 bg-gray-50 dark:bg-[#243040] rounded-xl border border-gray-100 dark:border-[#2D4050]">
                  <p className="text-xs text-gray-500 dark:text-[#8FA4B8] line-clamp-2">"{thisSnap}"</p>
                </div>
              )}
              {editSelIds.length > 0 && (
                <button
                  onClick={() => startEditSelection(editSelIds, { type: 'xrefs', passageId: annotationPanel!.passageId })}
                  className="mb-4 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
                >
                  {t('panel.editSelection')}
                </button>
              )}
              {entries.length === 0 ? (
                <p className="text-sm text-gray-400 dark:text-[#5C7A8E] text-center py-4">{t('xref.noneFound')}</p>
              ) : (
                <div className="space-y-3">
                  {entries.map(entry => (
                    <XrefEntryBlock
                      key={entry.xrefId}
                      entry={entry}
                      onOpenBook={onOpenBook ? (bookId, passageId, passageSnapshot) => { onOpenBook(bookId, passageId, passageSnapshot); closeAnnotationPanel(); } : undefined}
                      onDelete={() => handleDeleteXref(annotationPanel!.passageId, entry.xrefId)}
                    />
                  ))}
                </div>
              )}
            </div>
          </PanelSheet>
        );
      })()}

      {/* Xref second passage (suggested and pre-selected, or selected by hand):
          adjustable, saved from here. Save stays greyed until there is a selection. */}
      {xrefPickFrom && (
        <div className="absolute bottom-0 inset-x-0 z-30 flex gap-3 px-5 py-4 bg-white/95 dark:bg-[#1A2633]/95 backdrop-blur border-t border-gray-200 dark:border-[#2D4050]">
          <button
            onClick={cancelSuggestedPick}
            disabled={pickSaving}
            className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-[#2D4050] text-sm font-medium text-gray-600 dark:text-[#8FA4B8] hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handlePickFromSelection}
            disabled={!selectionBar || pickSaving}
            className="flex-1 py-2.5 rounded-xl bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white text-sm font-semibold hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors disabled:opacity-50"
          >
            {pickSaving ? t('common.saving') : t('common.save')}
          </button>
        </div>
      )}

      {/* Phase 6: AI cross-reference suggestions sheet. Shown while the request
          is in flight / errored, or once results are back AND the source
          passage is in the currently-loaded book (so it hides while the reader
          is off in a candidate's book during "accept", and reappears if that
          pick is cancelled and the reader returns to the source). */}
      {(() => {
        // `xrefSuggestSource` is set before the fetch await, so inCurrentBook is
        // true during normal loading too. Gating loading/error on it means the
        // ✕/tap-away can always dismiss, and an `unavailable` error can't pop up
        // after the user already dismissed. Also never show over the pick-mode
        // banner — during "accept" the user is selecting the target text; the
        // sheet returns when the pick ends or is cancelled.
        const inCurrentBook =
          !!xrefSuggestSource && passages.some(p => p.id === xrefSuggestSource.passageId);
        const visible =
          !xrefPickFrom &&
          inCurrentBook &&
          (suggesting || suggestError || xrefSuggestions != null);
        if (!visible) return null;
        return (
          <PanelSheet
            visible
            onClose={() => { setXrefSuggestions?.(null); setXrefSuggestSource?.(null); setSuggestError(false); setSuggesting(false); }}
            title={t('xref.suggestMatch')}
          >
            <div className="px-5 pt-4 pb-4" dir={directionOf(bcp47(book?.language))}>
              {suggesting ? (
                <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                  <div className="w-4 h-4 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm text-gray-500 dark:text-[#8FA4B8]">{t('xref.suggesting')}</p>
                </div>
              ) : suggestError ? (
                <p className="text-sm text-gray-400 dark:text-[#5C7A8E] text-center py-10">{t('xref.suggestError')}</p>
              ) : !xrefSuggestions || xrefSuggestions.length === 0 ? (
                <p className="text-sm text-gray-400 dark:text-[#5C7A8E] text-center py-10">{t('xref.noMatches')}</p>
              ) : (
                <div className="space-y-3">
                  {xrefSuggestions.map(s => (
                    <SuggestionCard key={s.id} suggestion={s} onAccept={acceptSuggestion} />
                  ))}
                </div>
              )}
            </div>
          </PanelSheet>
        );
      })()}
    </div>
  );
}
