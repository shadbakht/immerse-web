import { HeadingLevel } from 'docx';

export const DOC_PRIMARY = '1B6B7B';
export const DOC_BODY    = '1C2B35';
export const DOC_MUTED   = '6B7280';
export const DOC_FAINT   = '9CA3AF';
export const DOC_DIVIDER = 'D1D5DB';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function safeFilename(name: string): string {
  return name.replace(/[/\\?%*:|"<>]/g, '').replace(/\s+/g, ' ').trim() || 'export';
}

export function citationInParens(raw: string): string {
  if (!raw) return '';
  return `(${raw.replace(/^—\s*/, '').replace(/\.$/, '')})`;
}

export function citationBare(raw: string): string {
  if (!raw) return '';
  return raw.replace(/^—\s*/, '').replace(/\.$/, '');
}

export function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const DEPTH_HEADING = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const;

export function depthHeading(depth: number): (typeof DEPTH_HEADING)[number] {
  return DEPTH_HEADING[Math.min(Math.max(depth, 0), DEPTH_HEADING.length - 1)];
}

// ─── Paper size: US Letter where it is the norm, A4 everywhere else ───────────
export interface Paper {
  css:     'letter' | 'A4';
  twipW:   number; twipH: number;   // Word (1/20 pt)
  ptW:     number; ptH:   number;   // PDF points
}
const LETTER: Paper = { css: 'letter', twipW: 12240, twipH: 15840, ptW: 612,    ptH: 792 };
const A4:     Paper = { css: 'A4',     twipW: 11906, twipH: 16838, ptW: 595.28, ptH: 841.89 };
// Countries whose default paper is US Letter; the rest of the world uses A4.
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'CO', 'VE', 'CL', 'PH', 'PR', 'GU', 'CR', 'DO', 'GT', 'PA', 'SV', 'BZ', 'NI']);

/** Region ("US", "DE", …) from a locale tag like "en-US" / "de_DE"; undefined when it has none. */
export function regionOfLocale(locale?: string | null): string | undefined {
  return locale?.match(/[-_]([A-Za-z]{2})(?:[-_]|$)/)?.[1]?.toUpperCase();
}

/** Paper for a region. No region known ("en" alone) keeps the long-standing Letter default. */
export function paperForRegion(region?: string): Paper {
  return !region || LETTER_REGIONS.has(region) ? LETTER : A4;
}

const PAPER_KEY = 'immerse.exportPaper';

/** The reader's explicit Letter/A4 choice (null = follow the locale). */
export function getPaperChoice(): 'letter' | 'A4' | null {
  try {
    const v = localStorage.getItem(PAPER_KEY);
    return v === 'letter' || v === 'A4' ? v : null;
  } catch { return null; }
}
export function setPaperChoice(css: 'letter' | 'A4'): void {
  try { localStorage.setItem(PAPER_KEY, css); } catch { /* private mode: applies to this page only via state */ }
}

/** Paper for this browser: the reader's choice, else from its locale's region. */
export function currentPaper(): Paper {
  const chosen = getPaperChoice();
  if (chosen) return chosen === 'A4' ? A4 : LETTER;
  let locale: string | undefined;
  try {
    locale = (typeof navigator !== 'undefined' && navigator.languages?.[0])
      || Intl.DateTimeFormat().resolvedOptions().locale;
  } catch { /* no Intl: default */ }
  return paperForRegion(regionOfLocale(locale));
}

/** Word section properties: the paper size at 1in margins. */
export function docPageProps(p: Paper = currentPaper()) {
  return { page: { size: { width: p.twipW, height: p.twipH }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } };
}
