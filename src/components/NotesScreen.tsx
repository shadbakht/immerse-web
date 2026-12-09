'use client';

import { PaperToggle } from './PaperToggle';
import { useEffect, useRef, useState, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchSelectionsByUser } from '@/lib/fetchAnnotationSelections';
import { pushNote, deleteRemote, cleanupOrphanedSelection } from '@/lib/annotationSync';
import { ContextMenu, type MenuOption } from './ContextMenu';
import { loadCatalog, loadSlugMaps, type CatalogCategory, type CatalogBook } from '@/lib/catalog';
import { Highlight } from './Highlight';
import { AnnotationCard } from './AnnotationCard';
import { scriptScale } from '@/lib/readerTypography';
import { useTranslation } from '@/contexts/LanguageProvider';
import TeachingEmptyState from './TeachingEmptyState';
import { NoteIcon } from './Icons';
import type { TranslationKey, TranslateVars } from '@immerse/i18n';
import {
  exportAsDocx, exportAsPdf, exportAsCsv, exportAsMarkdown, buildNoteSharePayload, type NoteExportRow,
} from '@/lib/noteExport';
import { createNoteShareLink, findNoteShareForSelection, revokeSharedSet } from '@/lib/sharedSets';

interface NoteRow {
  noteId:       string;
  selectionId:  string;
  content:      string;
  updatedAt:    string;
  createdAt:    string;
  snapshotText: string;
  citation:     string;
  passageId:    string;
  bookId:       string;   // Supabase UUID
  bookSlug:     string;   // corpus slug (catalog key)
  bookTitle:    string;
  bookLanguage: string;   // BCP-47; 'en' when unknown (drives per-script sizing)
  rootCatId:    string;
  rootCatName:  string;
  rootCatSort:  number;
}

interface NotesScreenProps {
  userId: string;
  onOpenBook: (bookId: string, passageId?: string, passageSnapshot?: string) => void;
  /** Switches to the Library tab — the empty state's way to go and make one. */
  onOpenLibrary: () => void;
}

// Module-level, so the locale has to be handed in rather than hooked for.
function formatDate(
  iso: string,
  t: (key: TranslationKey, vars?: TranslateVars) => string,
  uiLanguage: string,
) {
  const d = new Date(iso), diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 3600)   return t('common.minutesAgo', { count: Math.floor(diff / 60) });
  if (diff < 86400)  return t('common.hoursAgo',   { count: Math.floor(diff / 3600) });
  if (diff < 604800) return t('common.daysAgo',    { count: Math.floor(diff / 86400) });
  // Month names follow the UI language, not the browser's, so the row reads
  // in one language.
  return d.toLocaleDateString(uiLanguage, { month: 'short', day: 'numeric' });
}

// "June 2026" — section header for the by-date journal view
function formatMonthLabel(iso: string, uiLanguage: string) {
  return new Date(iso).toLocaleDateString(uiLanguage, { month: 'long', year: 'numeric' });
}

// Stable year-month grouping key (e.g. "2026-05")
function monthKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
}

function NoteItem({
  note, searchQuery, onOpenBook, onDelete, onSave, dateIso, selected, onToggleSelected,
}: {
  note: NoteRow;
  searchQuery: string;
  onOpenBook: (b: string, p?: string, s?: string) => void;
  onDelete: (id: string) => void;
  onSave:   (id: string, content: string) => void;
  dateIso?: string;
  selected: boolean;
  onToggleSelected: () => void;
}) {
  const { t, uiLanguage }       = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing]   = useState(false);
  const [draft, setDraft]       = useState(note.content);

  const startEdit  = () => { setDraft(note.content); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setDraft(note.content); };
  const saveEdit   = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSave(note.noteId, trimmed);
    setEditing(false);
  };

  const menuOptions: MenuOption[] = [
    { label: t('common.edit'), icon: '✏️', onClick: startEdit },
    { label: t('common.delete'), icon: '🗑️', color: 'danger', onClick: () => { if (confirm(`${t('notes.deleteConfirm')}\n\n${t('notes.deleteBody')}`)) onDelete(note.noteId); } },
  ];

  return (
    <div className="relative ps-12 pe-4 py-1.5">
      <button
        onClick={e => { e.stopPropagation(); onToggleSelected(); }}
        className={`absolute start-5 top-5 w-[18px] h-[18px] rounded border-2 flex items-center justify-center transition-colors ${
          selected ? 'bg-[#1B6B7B] dark:bg-[#2D9DB3] border-[#1B6B7B] dark:border-[#2D9DB3]' : 'border-gray-300 dark:border-[#3A4D60]'
        }`}
        aria-label={t('notes.exportSelected')}
        aria-pressed={selected}
      >
        {selected && <span className="text-white text-[10px] leading-none font-bold">✓</span>}
      </button>
      <AnnotationCard
        variant="note"
        quote={note.snapshotText}
        sizeScale={scriptScale(note.bookLanguage)}
        citation={note.citation}
        date={formatDate(dateIso ?? note.updatedAt, t, uiLanguage)}
        query={searchQuery}
        quoteLines={1}
        citationFirst
        onClick={editing ? undefined : () => setExpanded(v => !v)}
        action={<ContextMenu options={menuOptions} />}
        belowQuote={note.bookId && note.passageId ? (
          <button
            onClick={e => { e.stopPropagation(); onOpenBook(note.bookId, note.passageId, note.snapshotText); }}
            className="mt-1.5 text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline"
          >
            {t('common.openInReader')} →
          </button>
        ) : undefined}
      >
        {editing ? (
          <div className="mt-1.5" onClick={e => e.stopPropagation()}>
            <textarea
              autoFocus
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') cancelEdit();
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveEdit();
              }}
              className="w-full px-3 py-2 border border-gray-200 dark:border-[#2D4050] rounded-lg text-sm text-gray-900 dark:text-[#E2EAF2] bg-white/80 dark:bg-[#243040]/80 focus:outline-none focus:ring-2 focus:ring-[#1B6B7B]/30 dark:focus:ring-[#2D9DB3]/30 min-h-24 resize-y"
            />
            <div className="flex gap-2 justify-end mt-2">
              <button onClick={cancelEdit}
                className="px-3 py-1.5 text-xs text-gray-600 dark:text-[#8FA4B8] hover:bg-gray-100 dark:hover:bg-[#2D4050] rounded-lg">{t('common.cancel')}</button>
              <button onClick={saveEdit}
                className="px-3 py-1.5 text-xs bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white rounded-lg hover:bg-[#1B6B7B]/90 dark:hover:bg-[#2D9DB3]/90">{t('common.save')}</button>
            </div>
          </div>
        ) : (
          <p className={`text-sm text-gray-800 dark:text-[#D2DCE8] leading-relaxed mt-1.5 ${expanded ? '' : 'line-clamp-3'}`}>
            <Highlight text={note.content} q={searchQuery} />
          </p>
        )}
      </AnnotationCard>
    </div>
  );
}

export default function NotesScreen({ userId, onOpenBook, onOpenLibrary }: NotesScreenProps) {
  const supabase = createClient();
  const { t, uiLanguage } = useTranslation();
  const [notes, setNotes]               = useState<NoteRow[]>([]);
  const [loading, setLoading]           = useState(true);
  const [searchQuery, setSearchQuery]   = useState('');
  const [openTraditions, setOpenTraditions] = useState<Set<string>>(new Set());
  const [openBooks, setOpenBooks]           = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds]       = useState<Set<string>>(new Set());
  const toggleSelected = (id: string) =>
    setSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exporting, setExporting]           = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Share link for the currently-selected set of notes.
  const [shareInfo, setShareInfo]   = useState<{ id: string; url: string } | null>(null);
  const [shareBusy, setShareBusy]   = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const closeExportMenu = () => {
    setShowExportMenu(false);
    setShareInfo(null);
    setLinkCopied(false);
  };

  function selectedExportRows(): NoteExportRow[] {
    return notes
      .filter(n => selectedIds.has(n.noteId))
      .map(n => ({
        noteId: n.noteId, quote: n.snapshotText, note: n.content,
        bookTitle: n.bookTitle, citation: n.citation, createdAt: n.createdAt,
      }));
  }

  function toggleExportMenu() {
    if (showExportMenu) { closeExportMenu(); return; }
    setShowExportMenu(true);
    if (selectedIds.size > 0 && userId) {
      findNoteShareForSelection([...selectedIds], buildNoteSharePayload(selectedExportRows()), userId)
        .then(setShareInfo).catch(() => setShareInfo(null));
    }
  }

  // The selection changed while the menu was open — any pre-fetched link no
  // longer describes it.
  useEffect(() => { setShareInfo(null); setLinkCopied(false); }, [selectedIds]);

  useEffect(() => {
    if (!showExportMenu) return;
    const h = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) closeExportMenu();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showExportMenu]);
  // No By Book / By Date toggle on web — both groupings are always on screen.

  useEffect(() => { if (userId) load(); }, [userId]);

  // Keep a stable ref so the Realtime callback always calls the latest load()
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });

  // Realtime: re-fetch when notes change on any other platform
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`notes-live-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes', filter: `user_id=eq.${userId}` },
        () => { loadRef.current().catch(() => {}); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [userId]);

  async function load() {
    setLoading(true);
    try {
      const [{ data: noteData }, selMap, catalog, { uuidToSlug }] = await Promise.all([
        supabase.from('notes').select('id, content, updated_at, created_at, selection_id').eq('user_id', userId).order('updated_at', { ascending: false }),
        fetchSelectionsByUser(userId),
        loadCatalog(),
        loadSlugMaps(supabase),
      ]);

      // Build catalog lookup maps
      const catMap   = new Map<string, CatalogCategory>(catalog.categories.map(c => [c.id, c]));
      const bookMap  = new Map<string, CatalogBook>(catalog.books.map(b => [b.id, b]));

      const getRootCat = (catId: string): CatalogCategory | null => {
        let c = catMap.get(catId);
        while (c?.parentId) c = catMap.get(c.parentId) ?? undefined as any;
        return c ?? null;
      };

      const loaded: NoteRow[] = [];
      for (const n of (noteData ?? []) as any[]) {
        const sel      = selMap[n.selection_id];
        if (!sel) continue;
        const bookUuid = sel.book_id;
        const bookSlug = uuidToSlug.get(bookUuid) ?? '';
        const catBook  = bookSlug ? bookMap.get(bookSlug) : null;
        const root     = catBook ? getRootCat(catBook.categoryId) : null;

        loaded.push({
          noteId:      n.id,
          selectionId: n.selection_id,
          content:     n.content,
          updatedAt:   n.updated_at,
          createdAt:   n.created_at ?? n.updated_at,
          snapshotText: sel.snapshot_text,
          // Synced imported books carry no citation — fall back to the title.
          citation:    sel.citation || sel.book_title,
          passageId:   sel.passage_id,
          bookId:      bookUuid,
          bookSlug,
          bookTitle:   catBook?.title ?? sel.book_title ?? '',
          bookLanguage: catBook?.language ?? 'en',
          rootCatId:   root?.id   ?? 'uncategorized',
          rootCatName: root?.name ?? t('common.otherTradition'),
          rootCatSort: root?.sortOrder ?? 9999,
        });
      }
      setNotes(loaded);
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteNote(id: string) {
    const selectionId = notes.find(n => n.noteId === id)?.selectionId;
    await deleteRemote('notes', id).catch(() => {});
    void cleanupOrphanedSelection(selectionId);
    setNotes(prev => prev.filter(n => n.noteId !== id));
    setSelectedIds(prev => { if (!prev.has(id)) return prev; const n = new Set(prev); n.delete(id); return n; });
  }

  // Default title for a new note share link: the one book's title when every
  // selected note is from it, else a generic label.
  function defaultShareTitle(): string {
    const titles = new Set(notes.filter(n => selectedIds.has(n.noteId)).map(n => n.bookTitle));
    return titles.size === 1 ? [...titles][0] : t('notes.title');
  }

  async function handleCreateShareLink() {
    if (shareBusy || selectedIds.size === 0) return;
    const entered = window.prompt(t('share.createLink'), defaultShareTitle());
    if (entered === null) return;
    setShareBusy(true);
    try {
      const { id, url } = await createNoteShareLink(
        [...selectedIds], buildNoteSharePayload(selectedExportRows()), entered || defaultShareTitle(), userId,
      );
      setShareInfo({ id, url });
      try {
        await navigator.clipboard.writeText(url);
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 2000);
      } catch { /* clipboard blocked — link is still created */ }
    } catch {
      /* create failed — no link */
    } finally {
      setShareBusy(false);
    }
  }

  async function handleRevokeShareLink() {
    if (shareBusy || !shareInfo) return;
    if (!confirm(t('share.revokeConfirm'))) return;
    setShareBusy(true);
    try {
      await revokeSharedSet(shareInfo.id, userId);
      setShareInfo(null);
    } catch {
      /* revoke failed — leave the link visible */
    } finally {
      setShareBusy(false);
    }
  }

  async function handleExport(format: 'pdf' | 'docx' | 'csv' | 'markdown') {
    closeExportMenu();
    setExporting(true);
    try {
      const chosen = selectedExportRows();
      if (format === 'pdf')      await exportAsPdf(chosen);
      if (format === 'docx')     await exportAsDocx(chosen);
      if (format === 'csv')      await exportAsCsv(chosen);
      if (format === 'markdown') await exportAsMarkdown(chosen);
    } catch (e) {
      console.error('[NoteExport] failed:', e);
    } finally {
      setExporting(false);
    }
  }

  async function handleSaveEdit(id: string, content: string) {
    const trimmed = content.trim();
    if (!trimmed) return;
    const note = notes.find(n => n.noteId === id);
    if (note) {
      await pushNote({
        id: note.noteId, user_id: userId,
        selection_id: '', content: trimmed,
        updated_at: new Date().toISOString(),
      }).catch(() => {});
      setNotes(prev => prev.map(n => n.noteId === id ? { ...n, content: trimmed } : n));
    }
  }

  // Filter notes by search
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(n =>
      n.content.toLowerCase().includes(q) ||
      n.snapshotText.toLowerCase().includes(q) ||
      n.citation.toLowerCase().includes(q),
    );
  }, [notes, searchQuery]);

  // Build Tradition → Book → Notes hierarchy
  const hierarchy = useMemo(() => {
    type BookEntry = { title: string; notes: NoteRow[] };
    type TradEntry = { name: string; sort: number; books: Map<string, BookEntry> };

    const tradMap = new Map<string, TradEntry>();
    for (const row of filtered) {
      let trad = tradMap.get(row.rootCatId);
      if (!trad) {
        trad = { name: row.rootCatName, sort: row.rootCatSort, books: new Map() };
        tradMap.set(row.rootCatId, trad);
      }
      let book = trad.books.get(row.bookSlug || row.bookId);
      if (!book) {
        book = { title: row.bookTitle || row.bookId, notes: [] };
        trad.books.set(row.bookSlug || row.bookId, book);
      }
      book.notes.push(row);
    }

    // Notes within each book: most-recently-updated first
    for (const trad of tradMap.values()) {
      for (const book of trad.books.values()) {
        book.notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      }
    }

    return [...tradMap.entries()]
      .sort(([, a], [, b]) => a.sort !== b.sort ? a.sort - b.sort : a.name.localeCompare(b.name))
      .map(([catId, trad]) => ({
        catId,
        name: trad.name,
        books: [...trad.books.entries()]
          .sort(([, a], [, b]) => a.title.localeCompare(b.title))
          .map(([bookKey, book]) => ({ bookKey, ...book })),
      }));
  }, [filtered]);

  // By-date journal: notes newest-first, grouped under month-year headers.
  const dateGroups = useMemo(() => {
    const sorted = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const groups: { key: string; label: string; notes: NoteRow[] }[] = [];
    let cur: { key: string; label: string; notes: NoteRow[] } | null = null;
    for (const n of sorted) {
      const k = monthKey(n.createdAt);
      if (!cur || cur.key !== k) {
        cur = { key: k, label: formatMonthLabel(n.createdAt, uiLanguage), notes: [] };
        groups.push(cur);
      }
      cur.notes.push(n);
    }
    return groups;
  }, [filtered, uiLanguage]);

  // A "small" tradition expands all the way (books + their notes) on a single
  // tap, so the user doesn't have to tap the tradition then each book. Applies
  // when it has ≤5 books and no book has >5 notes; larger ones keep the
  // tap-tradition-then-tap-book behavior.
  const SMALL_MAX = 5;
  const toggleTradition = (trad: { catId: string; books: { bookKey: string; notes: NoteRow[] }[] }) => {
    const isOpen = openTraditions.has(trad.catId);
    setOpenTraditions(prev => { const next = new Set(prev); isOpen ? next.delete(trad.catId) : next.add(trad.catId); return next; });
    if (!isOpen && trad.books.length <= SMALL_MAX && trad.books.every(b => b.notes.length <= SMALL_MAX)) {
      setOpenBooks(prev => { const next = new Set(prev); trad.books.forEach(b => next.add(b.bookKey)); return next; });
    }
  };

  const toggleBook = (bookKey: string) =>
    setOpenBooks(prev => { const next = new Set(prev); next.has(bookKey) ? next.delete(bookKey) : next.add(bookKey); return next; });

  // ── Column bodies ───────────────────────────────────────────────────────────
  // Both groupings render side by side (Discover's two-column pattern), so each
  // body is built once here and dropped into its own scrolling column below.

  const dateBody = (
    <div>
      {dateGroups.map((g, gi) => (
        <div key={g.key}>
          {/* Full-width divider between months */}
          {gi > 0 && <div className="bg-gray-100 dark:bg-[#2D4050]" style={{ height: 1 }} />}
          {/* Month header */}
          <div className="flex items-center gap-2 px-4 py-3.5 select-none">
            <span className="flex-1 text-sm font-semibold tracking-wide text-gray-700 dark:text-[#B8C7D6] truncate">{g.label}</span>
            <span className="text-xs text-gray-400 dark:text-[#5C7A8E] shrink-0">{g.notes.length}</span>
          </div>
          {g.notes.map(note => (
            <NoteItem
              key={note.noteId}
              note={note}
              dateIso={note.createdAt}
              searchQuery={searchQuery}
              onOpenBook={onOpenBook}
              onDelete={handleDeleteNote}
              onSave={handleSaveEdit}
              selected={selectedIds.has(note.noteId)}
              onToggleSelected={() => toggleSelected(note.noteId)}
            />
          ))}
        </div>
      ))}
    </div>
  );

  const bookBody = (
    <div>
      {hierarchy.map((trad, ti) => {
        const tradOpen   = openTraditions.has(trad.catId);
        const totalNotes = trad.books.reduce((s, b) => s + b.notes.length, 0);
        return (
          <div key={trad.catId}>
            {/* Full-width divider between top-level traditions */}
            {ti > 0 && <div className="bg-gray-100 dark:bg-[#2D4050]" style={{ height: 1 }} />}
            {/* Tradition header */}
            <button
              className="w-full flex items-center gap-2 px-4 py-3.5 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors text-start select-none"
              onClick={() => toggleTradition(trad)}
            >
              <span className="flex-1 text-sm font-medium text-gray-800 dark:text-[#D2DCE8] truncate">{trad.name}</span>
              <span className="text-xs text-gray-400 dark:text-[#5C7A8E] shrink-0">{totalNotes}</span>
              <span className={`text-gray-400 dark:text-[#5C7A8E] text-sm shrink-0 transition-transform duration-150 inline-block rtl:-scale-x-100 ${tradOpen ? 'rotate-90' : ''}`}>›</span>
            </button>

            {tradOpen && trad.books.map(book => {
              const bookOpen = openBooks.has(book.bookKey);
              return (
                <div key={book.bookKey}>
                  {/* Inset divider above each book (sub-level) */}
                  <div className="bg-gray-100 dark:bg-[#2D4050]" style={{ height: 1, marginInlineStart: 32 }} />
                  {/* Book sub-header */}
                  <button
                    className="w-full flex items-center gap-2 ps-8 pe-4 py-3 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors text-start select-none"
                    onClick={() => toggleBook(book.bookKey)}
                  >
                    <span className="flex-1 text-sm text-gray-700 dark:text-[#B8C7D6] truncate">{book.title}</span>
                    <span className="text-xs text-gray-400 dark:text-[#5C7A8E] shrink-0">{book.notes.length}</span>
                    <span className={`text-gray-400 dark:text-[#5C7A8E] text-sm shrink-0 transition-transform duration-150 inline-block rtl:-scale-x-100 ${bookOpen ? 'rotate-90' : ''}`}>›</span>
                  </button>

                  {/* Note items */}
                  {bookOpen && book.notes.map(note => (
                    <NoteItem
                      key={note.noteId}
                      note={note}
                      searchQuery={searchQuery}
                      onOpenBook={onOpenBook}
                      onDelete={handleDeleteNote}
                      onSave={handleSaveEdit}
                      selected={selectedIds.has(note.noteId)}
                      onToggleSelected={() => toggleSelected(note.noteId)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  // Plain function, called (not rendered as <Column/>): a nested component would
  // be a fresh type on every render and remount the notes — losing edit drafts
  // and scroll position on each keystroke in the search box.
  function renderColumn(title: string, body: React.ReactNode) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <div className="px-4 py-2.5 border-b border-gray-100 dark:border-[#2D4050] shrink-0">
          <span className="text-xs font-semibold text-gray-500 dark:text-[#8FA4B8] uppercase tracking-wide">{title}</span>
        </div>
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-16">
              <div className="w-6 h-6 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : filtered.length === 0 ? (
            searchQuery ? (
              <p className="text-sm text-gray-400 dark:text-[#5C7A8E] text-center py-16 px-4">{t('notes.noMatch')}</p>
            ) : (
              <TeachingEmptyState Icon={NoteIcon} color="#D4BC6A" title={t('notes.emptyTitle')} body={t('notes.emptyBody')} onOpenLibrary={onOpenLibrary} />
            )
          ) : body}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col w-full bg-white dark:bg-[#1B2A38]">
      {/* Header + search — spans both columns */}
      <div className="px-4 pt-4 pb-3 border-b border-gray-100 dark:border-[#2D4050] shrink-0">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-[#E2EAF2]">{t('notes.title')}</h1>
          {selectedIds.size > 0 && (
            <div className="relative" ref={exportMenuRef}>
              <button
                onClick={toggleExportMenu}
                disabled={exporting}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white text-sm font-medium rounded-lg hover:bg-[#1B6B7B]/90 dark:hover:bg-[#2D9DB3]/90 disabled:opacity-60 transition-colors"
                title={t('notes.exportSelected')}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                  <polyline points="17 8 12 3 7 8"/>
                  <line x1="12" y1="3" x2="12" y2="15"/>
                </svg>
                {exporting ? t('tags.exporting') : `${t('tags.export')} (${selectedIds.size})`}
              </button>
              {showExportMenu && (
                <div className="absolute end-0 top-full mt-1 bg-white dark:bg-[#1B2A38] rounded-xl shadow-lg border border-gray-200 dark:border-[#2D4050] z-20 min-w-[200px]">
                  <PaperToggle />
                  <div className="py-1">
                    {([
                      { label: 'PDF',                 format: 'pdf'      },
                      { label: t('export.docxShort'), format: 'docx'     },
                      { label: 'CSV',                 format: 'csv'      },
                      { label: 'MD',                  format: 'markdown' },
                    ] as const).map(({ label, format }) => (
                      <button
                        key={format}
                        onClick={() => handleExport(format)}
                        className="w-full text-start px-4 py-2 text-sm text-gray-700 dark:text-[#B8C7D6] hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="py-1 border-t border-gray-100 dark:border-[#2D4050]">
                    {!shareInfo ? (
                      <button
                        disabled={shareBusy}
                        onClick={handleCreateShareLink}
                        className="w-full text-start px-4 py-2 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors disabled:opacity-60"
                      >
                        <span className="block text-sm text-gray-700 dark:text-[#B8C7D6]">
                          {linkCopied ? t('share.linkCopied') : t('share.createLink')}
                        </span>
                        <span className="block text-[11px] text-gray-400 dark:text-[#5C7A8E]">{t('share.createLinkNotesHint')}</span>
                      </button>
                    ) : (
                      <div className="px-4 py-2">
                        <p className="font-mono text-xs text-gray-500 dark:text-[#8FA4B8] truncate" title={shareInfo.url}>
                          {shareInfo.url}
                        </p>
                        <div className="flex items-center gap-3 mt-2">
                          <button
                            disabled={shareBusy}
                            onClick={() => {
                              navigator.clipboard.writeText(shareInfo.url)
                                .then(() => {
                                  setLinkCopied(true);
                                  setTimeout(() => setLinkCopied(false), 2000);
                                })
                                .catch(() => {});
                            }}
                            className="text-sm font-medium text-[#1B6B7B] dark:text-[#2D9DB3] hover:opacity-70 disabled:opacity-60"
                          >
                            {linkCopied ? t('share.linkCopied') : t('share.copyLink')}
                          </button>
                          <button
                            disabled={shareBusy}
                            onClick={handleRevokeShareLink}
                            className="text-sm font-medium text-red-600 dark:text-red-400 hover:opacity-70 disabled:opacity-60"
                          >
                            {t('share.revoke')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="relative">
          <svg className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-[#5C7A8E] w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
          </svg>
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t('notes.searchPlaceholder')}
            className="w-full ps-9 pe-14 py-2 text-sm text-gray-900 dark:text-[#E2EAF2] border border-gray-200 dark:border-[#2D4050] rounded-xl outline-none focus:ring-2 focus:ring-[#1B6B7B]/30 dark:focus:ring-[#2D9DB3]/30 focus:border-[#1B6B7B] dark:focus:border-[#2D9DB3] bg-gray-50 dark:bg-[#243040]"
          />
          {(searchQuery || selectedIds.size > 0) && (
            <button onClick={() => { setSearchQuery(''); setSelectedIds(new Set()); }} className="absolute end-3 top-1/2 -translate-y-1/2 text-xs font-medium text-[#1B6B7B] dark:text-[#2D9DB3] hover:text-[#0f4a56]">{t('common.clear')}</button>
          )}
        </div>
      </div>

      {/* Two-column split: By Book | By Date */}
      <div className="flex-1 flex overflow-hidden">
        {renderColumn(t('notes.byBook'), bookBody)}
        <div className="w-px bg-gray-200 dark:bg-[#354759] shrink-0" />
        {renderColumn(t('notes.byDate'), dateBody)}
      </div>
    </div>
  );
}
