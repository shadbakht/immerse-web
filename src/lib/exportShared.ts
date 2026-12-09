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

/** Word section properties: the paper size at 1.75cm margins. */
export function docPageProps(p: Paper = currentPaper()) {
  return { page: { size: { width: p.twipW, height: p.twipH }, margin: { top: 992, right: 992, bottom: 992, left: 992 } } };
}

// ─── Print layout for the browser "print to PDF" exports ─────────────────────
// The popup prints with @page margin 0: any non-zero @page margin makes Chrome add
// its own header/footer lines (title, date, URL, page number). The 1.75cm margins
// are drawn instead by a table whose thead/tfoot spacers repeat on every page, and
// the "Made with" line is fixed to the bottom of the sheet (also repeats per page).

/** CSS to append after a document's own styles. */
export function printPageCss(): string {
  return `
    @page { size: ${currentPaper().css}; margin: 0; }
    table.sheet { width: 100%; border-collapse: collapse; }
    table.sheet > thead > tr > td, table.sheet > tbody > tr > td, table.sheet > tfoot > tr > td { padding: 0; }
    .print-footer { text-align: center; font-size: 10px; line-height: 1; color: #9CA3AF; font-style: italic; margin-top: 40px; }
    .sheet-gap, .sheet-foot { height: 0; }
    @media print {
      body { margin: 0; padding: 0 1.75cm; max-width: none; }
      .sheet-gap, .sheet-foot { height: 1.75cm; }
      table.sheet.new-page { page-break-before: always; break-before: page; }
      .print-footer { position: fixed; left: 0; right: 0; bottom: 0.7cm; margin: 0; }
    }`;
}

/** Wraps content in a table whose head/foot spacers give every printed page its margins.
 *  newPage starts this table on a fresh page (a tradition pair after the first). */
export function sheetTable(inner: string, newPage = false): string {
  return `<table class="sheet${newPage ? ' new-page' : ''}">` +
    `<thead><tr><td><div class="sheet-gap"></div></td></tr></thead>` +
    `<tbody><tr><td>${inner}</td></tr></tbody>` +
    `<tfoot><tr><td><div class="sheet-foot"></div></td></tr></tfoot></table>`;
}

export const PRINT_FOOTER_HTML = '<div class="print-footer">Made with Immerse Research</div>';
