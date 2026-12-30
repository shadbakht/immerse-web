import { AlignmentType, Footer, HeadingLevel, LineRuleType, Paragraph, TextRun } from 'docx';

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
// Every printed page is an explicit box of the paper's size, with its own 1.75cm margins and
// its own "Made with" footer, filled by the script below. The popup prints with @page margin 0
// (any other value makes browsers add their own header/footer lines). Table head/foot rows were
// tried first and fail: Safari does not repeat them on later pages.

/** CSS to append after a document's own styles. */
export function printPageCss(): string {
  // The page box is sized in CSS px so the packing script (which measures on screen) agrees with
  // the printed page. Physical units are wrong in Safari: it ignores @page size and prints CSS px at
  // 0.8pt (Chrome: 0.75pt), so a fixed 11in box overran the sheet and pushed the footer onto the next one.
  const safari = typeof navigator !== 'undefined' && /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
  const k = safari ? 0.8 : 0.75;
  const h = `${Math.floor(currentPaper().ptH / k) - 3}px`;
  // Width too: the script measures on screen, so the box must wrap text exactly as the printed page will.
  const w = `${Math.floor(currentPaper().ptW / k)}px`;
  return `
    @page { size: ${currentPaper().css}; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; max-width: none !important; }
    .pg { box-sizing: border-box; position: relative; width: ${w}; height: ${h}; padding: 1.75cm 1.75cm 0;
          overflow: visible; page-break-after: always; break-after: page; }
    .pg:last-child { page-break-after: auto; break-after: auto; }
    .pg-in { height: calc(100% - 1.75cm); }
    .pg-in > :first-child { margin-top: 0 !important; }
    .pg .new-page { page-break-before: auto; break-before: auto; margin-top: 0; }
    .pg-foot { position: absolute; left: 0; right: 0; bottom: 0; height: 1.75cm; box-sizing: border-box;
               display: flex; align-items: flex-end; justify-content: center; padding-bottom: 0.7cm;
               font-size: 10px; line-height: 1; color: #9CA3AF; font-style: italic; }
    @media screen { .pg { margin: 0 auto 16px; box-shadow: 0 0 0 1px #E5E7EB; background: #fff; } }`;
}

/** Marks a document section. The script below lays the sections out onto pages, each starting
 *  on a fresh page. (newPage is kept for callers; every section after the first starts a page.) */
export function sheetTable(inner: string, _newPage = false): string {
  return `<div class="sheet-src">${inner}</div>`;
}

/** Inline script, placed at the end of <body>: packs each section's blocks (a heading stays with
 *  the block after it) into page boxes, moving a block to a new page when it would overflow. */
export const SHEET_ROWS_SCRIPT = `<script>
(function () {
  var srcs = Array.prototype.slice.call(document.querySelectorAll('.sheet-src'));
  if (!srcs.length) return;
  var out = document.createElement('div');
  srcs[0].parentNode.insertBefore(out, srcs[0]);
  function newPage() {
    var d = document.createElement('div'); d.className = 'pg';
    var i = document.createElement('div'); i.className = 'pg-in';
    var f = document.createElement('div'); f.className = 'pg-foot'; f.textContent = 'Made with Immerse Interfaith';
    d.appendChild(i); d.appendChild(f); out.appendChild(d);
    return i;
  }
  srcs.forEach(function (src) {
    var units = [], cur = null;
    Array.prototype.slice.call(src.children).forEach(function (k) {
      var heading = k.matches('h1,h2,h3,.pair-h,.tag-heading,.book-h');
      if (!cur) cur = [];
      cur.push(k);
      if (!heading) { units.push(cur); cur = null; }
    });
    if (cur) units.push(cur);
    var page = newPage();
    units.forEach(function (u) {
      u.forEach(function (k) { page.appendChild(k); });
      var last = u[u.length - 1], bottom = last.getBoundingClientRect().bottom - page.getBoundingClientRect().top;
      if (bottom > page.clientHeight - 6 && page.children.length > u.length) {
        u.forEach(function (k) { page.removeChild(k); });
        page = newPage();
        u.forEach(function (k) { page.appendChild(k); });
      }
    });
    src.parentNode.removeChild(src);
  });
})();
</script>`;

// ─── Word defaults ───────────────────────────────────────────────────────────
// The docx library writes an EMPTY style sheet, so each app falls back to its own
// paragraph defaults: Pages added extra space between a quote and its citation and
// ignored the centred footer. State the defaults explicitly instead.
export function docStyles() {
  return {
    default: { document: { paragraph: { spacing: { before: 0, after: 0, line: 240, lineRule: LineRuleType.AUTO } } } },
    paragraphStyles: [
      { id: 'Normal', name: 'Normal', quickFormat: true },
      { id: 'Footer', name: 'footer', basedOn: 'Normal', quickFormat: true, paragraph: { alignment: AlignmentType.CENTER } },
      // Named styles for the quote / citation pairs, so Pages (which is stricter than Word about
      // direct formatting) gets alignment and spacing from the style as well.
      { id: 'ExportQuote', name: 'Export Quote', basedOn: 'Normal', quickFormat: true,
        paragraph: { alignment: AlignmentType.BOTH, spacing: { before: 160, after: 0 } } },
      { id: 'ExportCitation', name: 'Export Citation', basedOn: 'Normal', quickFormat: true,
        paragraph: { alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 300 } } },
    ],
  };
}

/** The centred "Made with Immerse Interfaith" page footer, in a real Footer style. */
export function madeWithFooter(): Footer {
  return new Footer({
    children: [new Paragraph({
      style: 'Footer',
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0 },
      children: [new TextRun({ text: 'Made with Immerse Interfaith', size: 20, italics: true, color: DOC_FAINT })],
    })],
  });
}

/** Width of the text area in twips: the paper minus 1.75cm margins either side. */
export function docContentWidth(p: Paper = currentPaper()): number {
  return p.twipW - 2 * 992;
}
