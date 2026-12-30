'use client';

import {
  AlignmentType, BorderStyle, Document, PageBreak, Packer, Paragraph, TextRun,
  Table, TableCell, TableLayoutType, TableRow, WidthType,
} from 'docx';
import { groupXrefsByPair } from './xrefGrouping';
import { exportTranslator } from './tagExport';
import {
  escapeHtml, citationInParens, citationBare, csvField, triggerDownload, safeFilename, depthHeading,
  DOC_PRIMARY, DOC_BODY, DOC_MUTED, DOC_FAINT, DOC_DIVIDER, currentPaper, docPageProps, printPageCss, sheetTable, SHEET_ROWS_SCRIPT, docStyles, madeWithFooter, docContentWidth,
} from './exportShared';

export interface XRefExportSide {
  snapshotText: string;
  bookTitle:    string;
  citation:     string;
}
export interface XRefExportRow {
  id:        string;
  label:     string | null;
  createdAt: string;
  pairKey:   string;
  pairName:  string;
  a: XRefExportSide;
  b: XRefExportSide;
}

/** "Cross Reference - <name of the first cross-reference exported>" (no extension). */
function fileBase(rows: XRefExportRow[]): string {
  const first = grouped(rows)[0]?.items[0]?.label?.trim();
  return safeFilename(first ? `Cross Reference - ${first}` : 'Cross Reference').slice(0, 100).trim();
}

function grouped(rows: XRefExportRow[]) {
  return groupXrefsByPair(rows, {
    getLabel:     r => r.label,
    getCreatedAt: r => r.createdAt,
    getPairKey:   r => r.pairKey,
    getPairName:  r => r.pairName,
  });
}

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'auto' } as const;
const DIVIDER   = { style: BorderStyle.SINGLE, size: 6, color: DOC_DIVIDER } as const;
// Pages ignores cell margins, so the room around the divider is two real gutter COLUMNS
// (the rule is the right edge of the first), not padding.
const GUTTER_W = 360;                                              // twips each side of the rule (~0.63 cm)
const SIDE_W   = () => Math.floor((docContentWidth() - 2 * GUTTER_W) / 2);
const gutterCell = (rule: boolean) => new TableCell({
  width: { size: GUTTER_W, type: WidthType.DXA },
  margins: { top: 0, bottom: 0, left: 0, right: 0 },
  borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: rule ? DIVIDER : NO_BORDER },
  children: [new Paragraph({ children: [] })],
});

function entryTable(row: XRefExportRow): Table {
  const cell = (side: XRefExportSide, isRight: boolean) =>
    new TableCell({
      width: { size: SIDE_W(), type: WidthType.DXA },
      margins: { top: 60, bottom: 60, left: 0, right: 0 },
      borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
      children: [
        new Paragraph({
          alignment: AlignmentType.BOTH, spacing: { after: 60 },
          children: [new TextRun({ text: `“${side.snapshotText}”`, size: 22, color: DOC_BODY })],
        }),
        new Paragraph({
          children: [new TextRun({ text: citationInParens(side.citation), size: 16, italics: true, color: DOC_MUTED })],
        }),
      ],
    });
  return new Table({
    // Explicit twip widths: the percentage form leaves the column grid at ~100 twips each,
    // which Pages (and some Word versions) read literally — squeezing the quotes into slivers.
    width: { size: 2 * SIDE_W() + 2 * GUTTER_W, type: WidthType.DXA },
    columnWidths: [SIDE_W(), GUTTER_W, GUTTER_W, SIDE_W()],
    layout: TableLayoutType.FIXED,
    borders: {
      top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
      insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
    },
    rows: [new TableRow({ cantSplit: true, children: [cell(row.a, false), gutterCell(true), gutterCell(false), cell(row.b, true)] })],
  });
}

/** A centred xref title with a gray rule under it. A one-cell table, because Pages does not reliably
 *  draw a paragraph's bottom border here but does draw cell borders. */
function labelBlock(label: string): Table {
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' } as const;
  return new Table({
    width: { size: docContentWidth(), type: WidthType.DXA },
    columnWidths: [docContentWidth()],
    layout: TableLayoutType.FIXED,
    borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows: [new TableRow({ children: [new TableCell({
      width: { size: docContentWidth(), type: WidthType.DXA },
      margins: { top: 120, bottom: 60, left: 0, right: 0 },
      borders: { top: none, left: none, right: none, bottom: { style: BorderStyle.SINGLE, size: 4, color: DOC_DIVIDER } },
      children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: label, size: 20, bold: true, color: DOC_PRIMARY })],
      })],
    })] })],
  });
}

/** Word body for a set of cross-references. `afterOtherContent` puts the first pair on a fresh page
 *  (Discover exports follow compilations in the same document). */
export function xrefDocxChildren(rows: XRefExportRow[], afterOtherContent = false): (Paragraph | Table)[] {
  const t = exportTranslator();
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      // An explicit break character: Pages ignores pageBreakBefore on some paragraphs.
      children: [...(afterOtherContent ? [new PageBreak()] : []), new TextRun({ text: t('xrefs.title'), size: 22, color: DOC_FAINT })],
      spacing: { after: 400 },
    }),
  ];
  for (const [pairIdx, pair] of grouped(rows).entries()) {
    children.push(new Paragraph({
      heading: depthHeading(0),
      alignment: AlignmentType.CENTER,
      pageBreakBefore: pairIdx > 0,
      children: [new TextRun({ text: pair.pairName, size: 40, color: DOC_PRIMARY })],
      spacing: { before: pairIdx > 0 ? 0 : 500, after: 200 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: DOC_DIVIDER, space: 4 } },
    }));
    for (const row of pair.items) {
      if (row.label) children.push(labelBlock(row.label));
      children.push(entryTable(row));
      children.push(new Paragraph({ text: '', spacing: { after: 200 } }));
    }
  }
  return children;
}

export async function exportAsDocx(rows: XRefExportRow[]): Promise<void> {
  const children = xrefDocxChildren(rows);
  const footer = madeWithFooter();
  const doc = new Document({ styles: docStyles(), sections: [{ properties: docPageProps(), footers: { default: footer }, children }] });
  const buffer = await Packer.toBuffer(doc);
  triggerDownload(
    new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    `${fileBase(rows)}.docx`,
  );
}

/** HTML sections (one per pair, each starting a page) for a set of cross-references. */
export function xrefPdfSections(rows: XRefExportRow[]): string[] {
  const t = exportTranslator();
  const sections: string[] = [];
  for (const [pairIdx, pair] of grouped(rows).entries()) {
    let inner = pairIdx === 0 ? `<p class="export-title">${escapeHtml(t('xrefs.title'))}</p>` : '';
    inner += `\n  <h2 class="pair-h${pairIdx > 0 ? ' new-page' : ''}">${escapeHtml(pair.pairName)}</h2>`;
    for (const [rowIdx, row] of pair.items.entries()) {
      inner += `\n  <div class="xref-block"${rowIdx === 0 ? ' data-lead' : ''}>`;
      if (row.label) inner += `\n    <p class="xref-label">${escapeHtml(row.label)}</p>`;
      inner += `\n    <div class="xref-row">` +
        `\n      <div class="xref-side"><p class="quote">“${escapeHtml(row.a.snapshotText)}”</p>` +
        `<p class="citation">${escapeHtml(citationInParens(row.a.citation))}</p></div>` +
        `\n      <div class="xref-rule"></div>` +
        `\n      <div class="xref-side"><p class="quote">“${escapeHtml(row.b.snapshotText)}”</p>` +
        `<p class="citation">${escapeHtml(citationInParens(row.b.citation))}</p></div>` +
        `\n    </div>\n  </div>`;
    }
    sections.push(inner);
  }
  return sections;
}

/** The stylesheet for xrefPdfSections, scoped so it can sit beside a compilation's styles. */
export const XREF_PDF_CSS = `
    .export-title { font-size: 11px; color: #9CA3AF; margin: 0 0 34px; }
    .pair-h { font-size: 20px; color: #1B6B7B; font-weight: 400; margin: 34px 0 14px; text-align: center;
              padding-bottom: 6px; border-bottom: 1px solid #E5E7EB; page-break-after: avoid; break-after: avoid; }
    .pair-h:first-of-type { margin-top: 0; }
    .pair-h.new-page { margin-top: 0; }
    .xref-block { margin-bottom: 22px; page-break-inside: avoid; break-inside: avoid; }
    .xref-label { font-size: 12px; font-weight: 700; color: #1B6B7B; margin: 0 0 8px; padding-bottom: 4px; border-bottom: 1px solid #E5E7EB; text-align: center; }
    .xref-block[data-lead] { page-break-inside: auto; break-inside: auto; }
    .xref-block[data-lead] .xref-row { page-break-inside: auto; break-inside: auto; }
    .xref-row { display: flex; page-break-inside: avoid; break-inside: avoid; }
    .xref-rule { width: 0; border-left: 1px solid #D1D5DB; flex: 0 0 0; }
    .xref-side { flex: 1; padding: 0 18px; }
    .xref-side:first-child { padding-left: 0; }
    .xref-side:last-child { padding-right: 0; }
    .xref-block .quote { margin: 0; text-align: justify; font-size: 13px; }
    .xref-block .citation { margin: 6px 0 0; font-size: 10px; color: #6B7280; font-style: italic; text-align: left; }`;

export async function exportAsPdf(rows: XRefExportRow[]): Promise<void> {
  const body = xrefPdfSections(rows).map((inner, i) => sheetTable(inner, i > 0)).join('');
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>${escapeHtml(fileBase(rows))}</title>
  <style>
    body { font-family: Georgia, 'Times New Roman', serif; margin: 0 auto; padding: 40px 36px;
           line-height: 1.7; color: #1C2B35; font-size: 14px; max-width: 720px; orphans: 2; widows: 2;
           -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    ${XREF_PDF_CSS}
    ${printPageCss()}
  </style>
</head>
<body>${body}
  ${SHEET_ROWS_SCRIPT}
</body>
</html>`;
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }
}

export async function exportAsCsv(rows: XRefExportRow[]): Promise<void> {
  const t = exportTranslator();
  const out: string[] = [
    ['Pair', 'Label', 'Book A', 'Citation A', 'Quote A', 'Book B', 'Citation B', 'Quote B'].map(csvField).join(','),
  ];
  for (const pair of grouped(rows)) {
    for (const row of pair.items) {
      out.push([
        pair.pairName, row.label ?? '',
        row.a.bookTitle, citationBare(row.a.citation), row.a.snapshotText,
        row.b.bookTitle, citationBare(row.b.citation), row.b.snapshotText,
      ].map(csvField).join(','));
    }
  }
  triggerDownload(new Blob(['﻿' + out.join('\n')], { type: 'text/csv;charset=utf-8' }), `${fileBase(rows)}.csv`);
}

export async function exportAsMarkdown(rows: XRefExportRow[]): Promise<void> {
  const t = exportTranslator();
  const lines: string[] = [];
  for (const pair of grouped(rows)) {
    if (lines.length > 0) lines.push('');
    lines.push(`# ${pair.pairName}`);
    for (const row of pair.items) {
      lines.push('');
      if (row.label) { lines.push(`**${row.label}**`); lines.push(''); }
      lines.push(`> "${row.a.snapshotText}"`);
      lines.push(`> *${citationInParens(row.a.citation)}*`);
      lines.push('', '↔', '');
      lines.push(`> "${row.b.snapshotText}"`);
      lines.push(`> *${citationInParens(row.b.citation)}*`);
    }
  }
  lines.push('', '---', '*Made with Immerse Interfaith*');
  triggerDownload(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), `${fileBase(rows)}.md`);
}
