'use client';

import { translate, type TranslationKey, type TranslateVars } from '@immerse/i18n';
import { createClient } from './supabase/client';
import { getStoredUiLanguage } from './language';
import { fetchSelectionsByIds } from './fetchAnnotationSelections';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Packer,
  Paragraph,
  Table,
  TextRun,
} from 'docx';
import {
  escapeHtml, safeFilename, citationInParens, citationBare, csvField, triggerDownload,
  depthHeading, DOC_PRIMARY, DOC_BODY, DOC_MUTED, DOC_FAINT, DOC_DIVIDER, currentPaper, docPageProps, printPageCss, sheetTable, SHEET_ROWS_SCRIPT, docStyles, madeWithFooter, docContentWidth,
} from './exportShared';

// ─── Shared types (imported by TagsScreen) ────────────────────────────────────

export interface SelRow {
  id: string;
  snapshot_text: string;
  passage_id: string;
  book_id: string;
  book_title?: string;
  citation: string;
  /** Book language for per-script sizing (undefined for imported books). */
  book_language?: string;
}

export interface TagRow {
  id: string;
  name: string;
  parent_id: string | null;
  depth: number;
  sort_order: number;
  created_at: string;
  visibility: string;
  selections: SelRow[];
}

export interface ExportOptions {
  includeNotes: boolean;
  includeXrefs: boolean;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Filename stem for an export: the main (top-level) tag heading, which is what
 * the document leads with. Falls back to the first tag when the selection is
 * sub-tags only.
 */
function exportBaseName(selectedTags: TagRow[]): string {
  const root = selectedTags.find(t => (t.depth ?? 0) === 0) ?? selectedTags[0];
  return safeFilename(root?.name ?? 'tags');
}

/** True when another exported tag nests under `tag`. Such a parent prints as a
 *  heading only — never with "No passages tagged" under it. */
export function hasSubTags(tags: TagRow[], tag: TagRow): boolean {
  return tags.some(o => o.parent_id === tag.id);
}

/** A compilation in its own right: nothing else in the export is its parent. Each one starts a new page. */
export function isRootTag(tags: TagRow[], tag: TagRow): boolean {
  return !tags.some(o => o.id === tag.parent_id);
}

// ─── Enrich with notes + full selection offsets from Supabase ─────────────────

interface EnrichedData {
  notesBySelId: Record<string, string[]>;
  xrefsBySel:   Record<string, string[]>; // selId → display strings for linked passages
  selFullMap:   Record<string, { start_pid: string; end_pid: string; start_offset: number; end_offset: number; created_at: string }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fetchEnrichedData(selIds: string[], opts: ExportOptions): Promise<EnrichedData> {
  // A Discover export carries synthetic selection ids ("<ctId>:<exportId>:<i>"),
  // since nothing has been imported: there are no rows to enrich, and sending
  // those to PostgREST is a guaranteed invalid-uuid error. Quotes and citations
  // come from the payload either way; notes and xrefs are never shared.
  const allSelIds = selIds.filter(id => UUID_RE.test(id));
  if (!allSelIds.length) return { notesBySelId: {}, xrefsBySel: {}, selFullMap: {} };

  const supabase = createClient();

  // A quote's notes and cross-references count when they sit on its own highlight OR on another
  // highlight of the user's inside the same paragraph (a note is usually made on a sentence or two
  // of a quoted paragraph, not on the whole of it). `groupOf` maps every highlight in play to the
  // compilation quotes it belongs to.
  const groupOf: Record<string, string[]> = {};
  const add = (member: string, primary: string) => { const g = (groupOf[member] ??= []); if (!g.includes(primary)) g.push(primary); };
  allSelIds.forEach(id => add(id, id));
  const { data: ownRows } = await supabase.from('selections').select('id, passage_id').in('id', allSelIds);
  const passageOf: Record<string, string> = {};
  for (const r of (ownRows ?? []) as any[]) if (r.passage_id) passageOf[r.id] = r.passage_id;
  const passageIds = [...new Set(Object.values(passageOf))];
  if (passageIds.length) {
    const { data: sibs } = await supabase.from('selections').select('id, passage_id').in('passage_id', passageIds);
    for (const sb of (sibs ?? []) as any[]) {
      for (const [primary, pid] of Object.entries(passageOf)) if (pid === sb.passage_id) add(sb.id, primary);
    }
  }
  const queryIds = Object.keys(groupOf);
  const queryIdSet = new Set(queryIds);

  const [{ data: selFullData }, { data: notesData }, xrefsResult] = await Promise.all([
    supabase.from('selections').select('id, start_pid, end_pid, start_offset, end_offset, created_at').in('id', allSelIds),
    opts.includeNotes
      ? supabase.from('notes').select('selection_id, content').in('selection_id', queryIds)
      : Promise.resolve({ data: [] }),
    opts.includeXrefs
      ? (async () => {
          const [{ data: ra }, { data: rb }] = await Promise.all([
            supabase.from('xrefs').select('id, selection_a_id, selection_b_id, label').in('selection_a_id', queryIds),
            supabase.from('xrefs').select('id, selection_a_id, selection_b_id, label').in('selection_b_id', queryIds),
          ]);
          const seen = new Set<string>();
          const all = [...(ra ?? []), ...(rb ?? [])].filter(x => { if (seen.has(x.id)) return false; seen.add(x.id); return true; });
          // Fetch snapshot texts for the "other" side
          const otherIds = [...new Set(all.map(x => queryIdSet.has(x.selection_a_id) ? x.selection_b_id : x.selection_a_id).filter(id => !queryIdSet.has(id)))];
          // The far passage's own citation is what a cross-reference shows in an export.
          const otherInfo: Record<string, { citation: string; snapshot_text: string }> = {};
          if (otherIds.length) {
            const { data: sess } = await supabase.auth.getSession();
            Object.assign(otherInfo, await fetchSelectionsByIds(otherIds, sess.session?.user.id ?? ''));
          }
          return all.map(x => {
            const myId    = queryIdSet.has(x.selection_a_id) ? x.selection_a_id : x.selection_b_id;
            const otherId = myId === x.selection_a_id ? x.selection_b_id : x.selection_a_id;
            const snap = otherInfo[otherId]?.snapshot_text ?? '';
            const display = citationBare(otherInfo[otherId]?.citation ?? '') || `"${snap.slice(0, 80)}${snap.length > 80 ? '…' : ''}"`;
            return { myId, display };
          });
        })()
      : Promise.resolve([]),
  ]);

  const notesBySelId: Record<string, string[]> = {};
  for (const n of (notesData ?? []) as any[]) {
    for (const primary of groupOf[n.selection_id] ?? []) {
      const list = (notesBySelId[primary] ??= []);
      if (!list.includes(n.content ?? '')) list.push(n.content ?? '');
    }
  }

  const xrefsBySel: Record<string, string[]> = {};
  for (const { myId, display } of (xrefsResult as any[])) {
    for (const primary of groupOf[myId] ?? []) {
      const list = (xrefsBySel[primary] ??= []);
      if (!list.includes(display)) list.push(display);
    }
  }

  const selFullMap: Record<string, any> = {};
  for (const s of (selFullData ?? []) as any[]) selFullMap[s.id] = s;

  return { notesBySelId, xrefsBySel, selFullMap };
}

// ─── Export: DOCX ─────────────────────────────────────────────────────────────

/**
 * Translation for the export document, which is assembled outside React.
 * Both builders run in the browser, so the stored language is readable
 * directly rather than threaded through every call site.
 */
export const exportTranslator = () => {
  const lang = getStoredUiLanguage();
  return (key: TranslationKey, vars?: TranslateVars) => translate(lang, key, vars);
};

export async function exportAsDocx(selectedTags: TagRow[], opts: ExportOptions = { includeNotes: true, includeXrefs: true }, extraChildren: (Paragraph | Table)[] = []): Promise<void> {
  const t = exportTranslator();
  const allSelIds = selectedTags.flatMap(tag => tag.selections.map(s => s.id));
  const { notesBySelId, xrefsBySel } = await fetchEnrichedData(allSelIds, opts);

  const children: (Paragraph | Table)[] = [];
  let rootsSeen = 0;

  for (const tag of selectedTags) {
    const D   = tag.depth ?? 0;
    const dI  = D * 360;                              // indent in twips (0.25 in per level)
    const hSz = D === 0 ? 48 : D === 1 ? 36 : 28;   // 24 / 18 / 14 pt
    const newPage = isRootTag(selectedTags, tag) && rootsSeen++ > 0;   // each compilation starts a page

    children.push(
      new Paragraph({
        heading: depthHeading(D),
        children: [new TextRun({ text: tag.name, size: hSz, color: DOC_PRIMARY })],
        indent:  D > 0 ? { left: dI } : undefined,
        pageBreakBefore: newPage,
        spacing: { before: newPage ? 0 : D === 0 ? 600 : 400, after: 160 },
        border:  { bottom: { style: BorderStyle.SINGLE, size: 4, color: DOC_DIVIDER, space: 4 } },
      }),
    );

    if (tag.selections.length === 0) {
      // Its quotes all sit in its sub-compilations: a heading, not an empty tag.
      if (hasSubTags(selectedTags, tag)) continue;
      children.push(
        new Paragraph({
          children: [new TextRun({ text: t('export.noPassagesTagged'), italics: true, size: 20, color: DOC_FAINT })],
          indent:  D > 0 ? { left: dI } : undefined,
          spacing: { after: 200 },
        }),
      );
      continue;
    }

    for (const sel of tag.selections) {
      const notes = opts.includeNotes ? (notesBySelId[sel.id] ?? []) : [];
      const xrefs = opts.includeXrefs ? (xrefsBySel[sel.id] ?? []) : [];
      const hasExtra = notes.length > 0 || xrefs.length > 0;
      const cit = citationInParens(sel.citation);

      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: '“', size: 22, color: DOC_BODY }),
            new TextRun({ text: sel.snapshot_text, size: 22, color: DOC_BODY }),
            new TextRun({ text: '”', size: 22, color: DOC_BODY }),
          ],
          style:     'ExportQuote',
          alignment: AlignmentType.BOTH,
          indent:    D > 0 ? { left: dI } : undefined,
          spacing:   { before: 160, after: 0 },
        }),
      );

      children.push(
        new Paragraph({
          children: [new TextRun({ text: cit, size: 18, italics: true, color: DOC_MUTED })],
          style:     'ExportCitation',
          alignment: AlignmentType.RIGHT,
          indent:    D > 0 ? { left: dI } : undefined,
          spacing:   { before: 0, after: hasExtra ? 80 : 300 },
        }),
      );

      notes.forEach((note, ni) => {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: '•  ', size: 20, color: DOC_BODY }),
              new TextRun({ text: note, size: 20, color: DOC_BODY }),
            ],
            indent:  { left: dI + 432, hanging: 216 },
            spacing: { after: ni === notes.length - 1 && xrefs.length === 0 ? 300 : 80 },
          }),
        );
      });
      xrefs.forEach((xref, xi) => {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: `◇  ${t('export.seeAlso')} `, size: 20, italics: true, color: DOC_BODY }),
              new TextRun({ text: xref, size: 20, italics: true, color: DOC_BODY }),
            ],
            indent:  { left: dI + 432, hanging: 216 },
            spacing: { after: xi === xrefs.length - 1 ? 300 : 80 },
          }),
        );
      });
    }
  }

  const pageFooter = madeWithFooter();

  children.push(...extraChildren);
  const doc = new Document({ styles: docStyles(), sections: [{ properties: docPageProps(), footers: { default: pageFooter }, children }] });
  const buffer = await Packer.toBuffer(doc);
  const blob = new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  triggerDownload(blob, `${exportBaseName(selectedTags)}.docx`);
}

// ─── Export: PDF (print-to-PDF via browser) ───────────────────────────────────

export async function exportAsPdf(selectedTags: TagRow[], opts: ExportOptions = { includeNotes: true, includeXrefs: true }, extra?: { sections: string[]; css: string }): Promise<void> {
  const t = exportTranslator();
  const allSelIds = selectedTags.flatMap(tag => tag.selections.map(s => s.id));
  const { notesBySelId, xrefsBySel } = await fetchEnrichedData(allSelIds, opts);

  let body = '';
  const sheets: string[] = [];          // one printed table per compilation → each starts a page

  for (const tag of selectedTags) {
    if (isRootTag(selectedTags, tag) && body) { sheets.push(body); body = ''; }
    body += `\n  <h2 class="tag-heading">${escapeHtml(tag.name)}</h2>`;

    if (tag.selections.length === 0) {
      // Its quotes all sit in its sub-compilations: a heading, not an empty tag.
      if (hasSubTags(selectedTags, tag)) continue;
      body += `\n  <p class="empty">${escapeHtml(t('export.noPassagesTagged'))}</p>`;
      continue;
    }

    for (const sel of tag.selections) {
      const notes = opts.includeNotes ? (notesBySelId[sel.id] ?? []) : [];
      const xrefs = opts.includeXrefs ? (xrefsBySel[sel.id] ?? []) : [];
      const cit   = citationInParens(sel.citation);

      // NB: straight quotes on the attributes. These were curly, which the HTML
      // parser reads as part of an unquoted value — every class was wrong and
      // none of the stylesheet below applied.
      body += `\n  <div class="passage-block">`;
      body += `\n    <p class="quote">“${escapeHtml(sel.snapshot_text)}”</p>`;
      body += `\n    <p class="citation">${escapeHtml(cit)}</p>`;
      for (const note of notes) {
        body += `\n    <p class="note">•  ${escapeHtml(note)}</p>`;
      }
      for (const xref of xrefs) {
        body += `\n    <p class="xref">◇  ${escapeHtml(t('export.seeAlso'))} ${escapeHtml(xref)}</p>`;
      }
      body += `\n  </div>`;
    }
  }

  // The browser's print-to-PDF names the file after the document title, so the
  // title is the main tag heading rather than a joined list of every tag.
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>${escapeHtml(exportBaseName(selectedTags))}</title>
  <style>
    body { font-family: Georgia, 'Times New Roman', serif; margin: 0 auto; padding: 40px 36px; line-height: 1.75; color: #1C2B35; font-size: 14px; max-width: 640px; orphans: 2; widows: 2; }
    .tag-heading { font-size: 22px; color: #1B6B7B; font-weight: 400; margin: 48px 0 10px; padding-bottom: 6px; border-bottom: 1px solid #E5E7EB; page-break-after: avoid; break-after: avoid; }
    .tag-heading:first-child { margin-top: 0; }
    /* Keep a quote with its citation, notes and cross-references */
    .passage-block { margin-bottom: 24px; page-break-inside: avoid; break-inside: avoid; }
    .quote { margin: 0; text-align: justify; }
    .citation { margin: 0; text-align: right; font-size: 11px; color: #6B7280; font-style: italic; }
    .note { margin: 6px 0 3px; font-size: 13px; padding-left: 20px; text-indent: -12px; }
    .xref { margin: 4px 0 3px; font-size: 12px; color: #1C2B35; font-style: italic; padding-left: 20px; text-indent: -14px; }
    .empty { font-style: italic; color: #9CA3AF; font-size: 13px; }
    ${extra?.css ?? ''}
    ${printPageCss()}
  </style>
</head>
<body>${[...sheets, ...(body ? [body] : []), ...(extra?.sections ?? [])].map((b, i) => sheetTable(b, i > 0)).join('')}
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

// ─── Export: CSV ──────────────────────────────────────────────────────────────

/** Column-for-column identical to the mobile CSV export. */
export async function exportAsCsv(selectedTags: TagRow[], opts: ExportOptions = { includeNotes: true, includeXrefs: true }): Promise<void> {
  const allSelIds = selectedTags.flatMap(tag => tag.selections.map(s => s.id));
  const { notesBySelId, xrefsBySel } = await fetchEnrichedData(allSelIds, opts);

  const rows: string[] = [
    ['Tag', 'Sub-tag', 'Book', 'Citation', 'Quote', 'Notes', 'See Also']
      .map(csvField).join(','),
  ];

  // Track the root tag name as we walk the tree-ordered list
  let currentRootName = '';

  for (const tag of selectedTags) {
    if ((tag.depth ?? 0) === 0) currentRootName = tag.name;
    const tagCol    = currentRootName;
    const subTagCol = (tag.depth ?? 0) > 0 ? tag.name : '';

    for (const sel of tag.selections) {
      const notes = opts.includeNotes ? (notesBySelId[sel.id] ?? []) : [];
      const xrefs = opts.includeXrefs ? (xrefsBySel[sel.id] ?? []) : [];
      rows.push(
        [
          tagCol,
          subTagCol,
          sel.book_title ?? '',
          citationBare(sel.citation),
          sel.snapshot_text,
          notes.join('; '),
          xrefs.join('; '),
        ].map(csvField).join(','),
      );
    }
  }

  // BOM so Excel opens the accented citations as UTF-8
  const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `${exportBaseName(selectedTags)}.csv`);
}

// ─── Export: Markdown ─────────────────────────────────────────────────────────

export async function exportAsMarkdown(selectedTags: TagRow[], opts: ExportOptions = { includeNotes: true, includeXrefs: true }): Promise<void> {
  const t = exportTranslator();
  const allSelIds = selectedTags.flatMap(tag => tag.selections.map(s => s.id));
  const { notesBySelId, xrefsBySel } = await fetchEnrichedData(allSelIds, opts);

  const lines: string[] = [];

  for (const tag of selectedTags) {
    const prefix = '#'.repeat(Math.min((tag.depth ?? 0) + 1, 4));
    if (lines.length > 0) lines.push('');
    lines.push(`${prefix} ${tag.name}`);

    if (tag.selections.length === 0) {
      // Its quotes all sit in its sub-compilations: a heading, not an empty tag.
      if (hasSubTags(selectedTags, tag)) continue;
      lines.push('', `*${t('export.noPassagesTagged')}*`);
      continue;
    }

    for (const sel of tag.selections) {
      const notes = opts.includeNotes ? (notesBySelId[sel.id] ?? []) : [];
      const xrefs = opts.includeXrefs ? (xrefsBySel[sel.id] ?? []) : [];

      lines.push('');
      lines.push(`> "${sel.snapshot_text}"`);
      lines.push(`> *${citationInParens(sel.citation)}*`);

      // Keep hard-enters inside a note as Markdown hard breaks (two trailing
      // spaces) with a hanging indent so wrapped lines stay part of the bullet
      // instead of collapsing into one line.
      for (const note of notes) {
        lines.push('');
        lines.push(`- ${note.replace(/\r?\n/g, '  \n  ')}`);
      }

      if (xrefs.length > 0) {
        lines.push('');
        for (const xref of xrefs) lines.push(`◇ ${t('export.seeAlso')} *${xref}*`);
      }
    }
  }

  lines.push('', '---', '*Made with Immerse Interfaith*');

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `${exportBaseName(selectedTags)}.md`);
}
