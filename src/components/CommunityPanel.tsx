'use client';

import { PaperToggle } from './PaperToggle';
import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  importCommunityTag,
  syncSubscribedTags,
  syncFollowedUsers,
  followUser,
  unfollowUser,
  type CommunityTagRow,
} from '@/lib/communitySync';
import { importCommunityXref, liveSubscribedXrefIds, type CommunityXrefRow } from '@/lib/communityXrefs';
import { groupDiscoverFeed, initialsFor, type DiscoverGroup } from '@/lib/discoverGroups';
import { exportAsDocx, exportAsPdf, exportAsCsv, exportAsMarkdown, type TagRow } from '@/lib/tagExport';
import { loadCatalog, loadSlugMaps } from '@/lib/catalog';
import { makeTraditionResolver } from '@/lib/tradition';
import { traditionLabelKey } from '@/lib/traditionKey';
import { traditionPairOf } from '@/lib/sharedSets';
import { xrefDocxChildren, xrefPdfSections, XREF_PDF_CSS, type XRefExportRow } from '@/lib/xrefExport';
import { createDiscoverBundleShare, revokeSharedSet } from '@/lib/sharedSets';
import { shareUrl } from '@/lib/shareUrl';
import { scriptScaleForText, treeDepthWeight } from '@/lib/readerTypography';
import { useTranslation } from '@/contexts/LanguageProvider';
import { DiscoverIcon } from './Icons';
import { ContextMenu } from './ContextMenu';
import { ReportDialog } from './ReportDialog';
import { reportContent, fetchBlockedIds, blockUser, type ReportKind } from '@/lib/moderation';
import type { TranslationKey, TranslateVars } from '@immerse/i18n';
import {
  CompilationTree,
  Checkbox,
  openCommunitySelection,
  rootNodeOf,
  subtreeExportIds,
  nodeCheckState,
  type OpenBookFn,
} from './CompilationTree';

const EMPTY_SET: Set<string> = new Set();
const isUserKey = (k: string) => /^(?:trending|recent):user:/.test(k);

// Guests (no session) are not allowed to read profiles.full_name — asking for
// it fails the whole query — so they get usernames only.
const CARD_COLS = 'id, user_id, name, payload, selection_count, import_count, published_at, updated_at';
const XREF_COLS = 'id, user_id, xref_id, label, payload, import_count, published_at, updated_at';
const PROFILE_SIGNED_IN = 'profiles(full_name, username, avatar_url)';
const PROFILE_GUEST = 'profiles(username, avatar_url)';
const withProfiles = (cols: string, signedIn: boolean) =>
  `${cols}, ${signedIn ? PROFILE_SIGNED_IN : PROFILE_GUEST}`;
function cardSelect(signedIn: boolean) { return withProfiles(CARD_COLS, signedIn); }
// Every listed row is loaded once and grouped by publisher here — paging rows
// would split one user's compilations across pages. FEED_LIMIT is the ceiling.
const FEED_LIMIT = 1000;

const compilationText = (ct: CommunityTag) => ct.name ?? '';
const xrefText = (cx: CommunityXrefRow) => [cx.label, cx.payload?.a?.snapshotText, cx.payload?.b?.snapshotText,
  cx.payload?.a?.citation, cx.payload?.b?.citation].filter(Boolean).join(' ');
/** A public X-Ref with no label is named by its two books. */
const xrefTitle = (cx: CommunityXrefRow) => cx.label?.trim()
  || `${cx.payload?.a?.bookTitle ?? ''} ↔ ${cx.payload?.b?.bookTitle ?? ''}`;

/** Flat rows for CSV / Markdown: one entry per xref, its two quotes. */
function stackedXrefRows(xrefs: CommunityXrefRow[]): TagRow[] {
  return xrefs.map(cx => ({
    id: `xref:${cx.id}`, name: xrefTitle(cx), parent_id: null, depth: 0, sort_order: 0,
    created_at: '', visibility: 'published',
    selections: [cx.payload?.a, cx.payload?.b].filter(Boolean).map((s: any, i: number) => ({
      id: `xref:${cx.id}:${i}`, snapshot_text: s.snapshotText ?? '', passage_id: '', book_id: '',
      citation: s.citation ?? s.bookTitle ?? '',
    })),
  }));
}

/** Export rows for selected public X-Refs: laid out side by side like the X-Refs screen's own export. */
function xrefsToExportRows(
  xrefs: CommunityXrefRow[],
  tradOf: (bookKey: string) => Parameters<typeof traditionPairOf>[0],
): XRefExportRow[] {
  return xrefs.map(cx => {
    const side = (x: any) => ({ snapshotText: x?.snapshotText ?? '', bookTitle: x?.bookTitle ?? '', citation: x?.citation ?? x?.bookTitle ?? '' });
    const { pairKey, pairName } = traditionPairOf(tradOf(cx.payload?.a?.bookId ?? ''), tradOf(cx.payload?.b?.bookId ?? ''));
    return { id: cx.id, label: cx.label?.trim() || null, createdAt: cx.published_at ?? '', pairKey, pairName, a: side(cx.payload?.a), b: side(cx.payload?.b) };
  });
}

/** Build export-ready TagRow[] from a community tag's payload, keeping only the
 *  selected nodes (quotes + citations only — no notes/xrefs). */
function payloadToTagRows(ct: CommunityTag, exportIds: Set<string>): TagRow[] {
  const payload = Array.isArray(ct.payload) ? ct.payload : [];
  return (payload as any[])
    .filter(t => exportIds.has(t.exportId))
    .map(t => ({
      id:         `${ct.id}:${t.exportId}`,
      name:       t.name,
      parent_id:  t.parentExportId ? `${ct.id}:${t.parentExportId}` : null,
      depth:      t.depth ?? 0,
      sort_order: t.sortOrder ?? 0,
      created_at: '',
      visibility: 'published',
      selections: (t.selections ?? []).map((s: any, i: number) => ({
        id:            `${ct.id}:${t.exportId}:${i}`,
        snapshot_text: s.snapshotText ?? '',
        passage_id:    '',
        book_id:       '',
        citation:      s.citation ?? s.bookTitle ?? '',
      })),
    }));
}

interface CommunityTag extends CommunityTagRow {
  import_count: number;
  profiles: { full_name: string | null; username: string | null; avatar_url: string | null } | null;
}

interface CommunityPanelProps {
  user: import('@supabase/supabase-js').User | null;
  onOpenBook?: (bookId: string, passageId?: string, passageSnapshot?: string) => void;
}

// Module-level, so the locale has to be handed in rather than hooked for.
function formatDate(
  iso: string,
  t: (key: TranslationKey, vars?: TranslateVars) => string,
  uiLanguage: string,
) {
  const d    = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60)     return t('common.justNow');
  if (diff < 3600)   return t('common.minutesAgo', { count: Math.floor(diff / 60) });
  if (diff < 86400)  return t('common.hoursAgo',   { count: Math.floor(diff / 3600) });
  if (diff < 604800) return t('common.daysAgo',    { count: Math.floor(diff / 86400) });
  // Month names follow the UI language, not the browser's, so the row reads
  // in one language.
  return d.toLocaleDateString(uiLanguage, { month: 'short', day: 'numeric' });
}

// ── Second tier: compilation / X-Ref cards ───────────────────────────────────

const BTN_PRIMARY = 'text-xs font-semibold text-white bg-[#1B6B7B] dark:bg-[#2D9DB3] hover:bg-[#155a68] dark:hover:bg-[#2589A0] disabled:opacity-60 px-3 py-1 rounded-full transition-colors';
const BTN_MUTED = 'text-xs font-semibold text-gray-400 dark:text-[#5C7A8E] bg-gray-100 dark:bg-[#2D4050] px-3 py-1 rounded-full';

/** Import / Imported — and nothing at all on your own items (owner, 2026-11-14). */
function ImportButton({ isOwn, isImported, onImport }: { isOwn: boolean; isImported: boolean; onImport: () => Promise<void> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  if (isOwn) return null;
  if (isImported) {
    return <button disabled title={t('discover.alreadyImported')} className={`${BTN_MUTED} cursor-not-allowed`}>{t('discover.imported')}</button>;
  }
  return (
    <button
      onClick={async e => { e.stopPropagation(); setBusy(true); await onImport(); setBusy(false); }}
      disabled={busy}
      className={BTN_PRIMARY}
    >
      {busy ? '…' : t('discover.import')}
    </button>
  );
}

function Chevron({ open, onClick }: { open: boolean; onClick?: () => void }) {
  return (
    <span
      className={`text-gray-400 dark:text-[#5C7A8E] text-sm transition-transform cursor-pointer rtl:-scale-x-100 ${open ? 'rotate-90' : ''}`}
      onClick={onClick}
    >›</span>
  );
}

// Row-type mark at the start of the gray meta line (2026-11-15): a small blue
// tag for a compilation, a small green hexagon for an X-Ref. Same shapes as the
// nav icons, same colors as the quote rails. Mirrors mobile CommunityScreen TypeMark.
function TypeMark({ kind }: { kind: 'compilation' | 'xref' }) {
  return kind === 'xref' ? (
    <svg width={14} height={11.5} viewBox="0 0 16 13" className="shrink-0 text-[#5A9460] dark:text-[#6BB073]" aria-hidden>
      <path d="M4.5 1h7l3.5 5.5-3.5 5.5h-7L1 6.5z" fill="currentColor" fillOpacity={0.25} stroke="currentColor" strokeOpacity={0.5} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width={14} height={10.5} viewBox="0 0 16 12" className="shrink-0 text-[#5B8EC4] dark:text-[#7BAFD8]" aria-hidden>
      <path d="M1.5 2.5a1.5 1.5 0 0 1 1.5-1.5h7.6l4 5-4 5H3a1.5 1.5 0 0 1-1.5-1.5z" fill="currentColor" fillOpacity={0.25} stroke="currentColor" strokeOpacity={0.5} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

function TagCard({
  ct, isImported, isOwn, onImport, onOpenBook, selectedIds, onToggleSelect, open, onToggleOpen, menu,
}: {
  menu?:          React.ReactNode;
  ct:             CommunityTag;
  isImported:     boolean;
  isOwn:          boolean;
  onImport:       (ct: CommunityTag) => Promise<void>;
  onOpenBook?:    OpenBookFn;
  selectedIds:    Set<string>;
  onToggleSelect: (ct: CommunityTag, exportId: string) => void;
  open:           boolean;
  onToggleOpen:   () => void;
}) {
  const { t, uiLanguage } = useTranslation();
  const payload = Array.isArray(ct.payload) ? ct.payload : [];
  const root = rootNodeOf(payload);

  const lastAddedAt = useMemo(() => {
    const dates = payload.flatMap((n: any) => n.selections ?? []).map((s: any) => s.createdAt).filter(Boolean);
    if (dates.length === 0) return ct.updated_at;
    return dates.reduce((max: string, d: string) => (d > max ? d : max), dates[0]);
  }, [payload, ct.updated_at]);

  return (
    <div className="border-b border-gray-100 dark:border-[#2D4050]">
      <div className="flex items-center ps-10 pe-4 py-3 gap-2">
        {root && (
          <Checkbox
            state={nodeCheckState(payload, root.exportId, selectedIds)}
            onChange={() => onToggleSelect(ct, root.exportId)}
          />
        )}
        <div className="flex-1 min-w-0 cursor-pointer" onClick={onToggleOpen}>
          <div
            className="text-gray-800 dark:text-[#D2DCE8] truncate leading-5"
            style={{ fontSize: `calc(0.875rem * ${scriptScaleForText(ct.name)})`, fontWeight: treeDepthWeight(0) }}
          >{ct.name}</div>
          <div className="text-xs text-gray-400 dark:text-[#5C7A8E] mt-0.5 flex items-center gap-1.5">
            <TypeMark kind="compilation" />
            {formatDate(lastAddedAt, t, uiLanguage)}
            {'  ·  '}{t('discover.import', { count: ct.import_count })}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!isOwn && menu}
          <ImportButton isOwn={isOwn} isImported={isImported} onImport={() => onImport(ct)} />
          <span className="text-xs text-gray-400 dark:text-[#5C7A8E]">{ct.selection_count}</span>
          <Chevron open={open} onClick={onToggleOpen} />
        </div>
      </div>
      {open && (
        <div className="ps-6">
          <CompilationTree
            payload={payload}
            onOpenBook={onOpenBook}
            selectedIds={selectedIds}
            onToggleSelect={(exportId) => onToggleSelect(ct, exportId)}
          />
        </div>
      )}
    </div>
  );
}

// Both passages side by side with the green X-Ref rail — same card as the
// X-Refs screen. Click toggles full text.
function XrefPair({ sides, onOpenBook }: { sides: CommunityXrefRow['payload']['a'][]; onOpenBook?: OpenBookFn }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="ps-16 pe-4 pb-3">
      <div className="flex rounded-xl border border-gray-200 dark:border-[#2D4050] bg-white dark:bg-[#1B2A38] overflow-hidden">
        <div className="w-1 shrink-0 bg-[#5A9460] dark:bg-[#6BB073]" aria-hidden />
        <div
          className="flex-1 min-w-0 grid grid-cols-2 divide-x rtl:divide-x-reverse divide-gray-100 dark:divide-[#2D4050] cursor-pointer select-none hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors"
          onClick={() => setExpanded(v => !v)}
        >
          {sides.map((side, i) => (
            <div key={i} className="px-4 py-4 flex flex-col gap-2 min-w-0">
              <p className={`font-serif text-gray-700 dark:text-[#B8C7D6] leading-relaxed ${expanded ? '' : 'line-clamp-3'}`}
                style={{ fontSize: `calc(var(--quote-font-size) * ${scriptScaleForText(side.snapshotText)})` }}>
                &quot;{side.snapshotText}&quot;
              </p>
              <p className="uppercase tracking-wide text-gray-400 dark:text-[#5C7A8E] leading-snug truncate"
                style={{ fontSize: `calc(10px * ${scriptScaleForText(side.snapshotText)})` }}>
                {side.citation || side.bookTitle}
              </p>
              {expanded && onOpenBook && side.bookId && (
                <button
                  onClick={e => { e.stopPropagation(); void openCommunitySelection(side, onOpenBook); }}
                  className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-medium hover:underline text-start"
                >
                  {t('common.openInReader')} →
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function XrefCard({
  cx, isImported, isOwn, onImport, onOpenBook, selected, onToggleSelect, open, onToggleOpen, menu,
}: {
  menu?: React.ReactNode;
  cx: CommunityXrefRow;
  isImported: boolean;
  isOwn: boolean;
  onImport: (cx: CommunityXrefRow) => Promise<void>;
  onOpenBook?: OpenBookFn;
  selected: boolean;
  onToggleSelect: (cx: CommunityXrefRow) => void;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const { t, uiLanguage } = useTranslation();
  const title = xrefTitle(cx);
  const sides = [cx.payload?.a, cx.payload?.b].filter(Boolean);
  return (
    <div className="border-b border-gray-100 dark:border-[#2D4050]">
      <div className="flex items-center ps-10 pe-4 py-3 gap-2">
        <Checkbox state={selected ? 'checked' : 'unchecked'} onChange={() => onToggleSelect(cx)} />
        <div className="flex-1 min-w-0 cursor-pointer" onClick={onToggleOpen}>
          <div
            className="text-gray-800 dark:text-[#D2DCE8] truncate leading-5"
            style={{ fontSize: `calc(0.875rem * ${scriptScaleForText(title)})`, fontWeight: treeDepthWeight(0) }}
          >{title}</div>
          <div className="text-xs text-gray-400 dark:text-[#5C7A8E] mt-0.5 flex items-center gap-1.5">
            <TypeMark kind="xref" />
            {formatDate(cx.updated_at ?? cx.published_at, t, uiLanguage)}
            {'  ·  '}{t('discover.import', { count: cx.import_count })}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!isOwn && menu}
          <ImportButton isOwn={isOwn} isImported={isImported} onImport={() => onImport(cx)} />
          <Chevron open={open} onClick={onToggleOpen} />
        </div>
      </div>
      {open && sides.length > 0 && <XrefPair sides={sides} onOpenBook={onOpenBook} />}
    </div>
  );
}

// ── First tier: the publisher ────────────────────────────────────────────────

function Avatar({ profile }: { profile: DiscoverGroup<CommunityTag, CommunityXrefRow>['profile'] }) {
  const [failed, setFailed] = useState(false);
  const url = profile?.avatar_url;
  return (
    <div className="w-9 h-9 rounded-full bg-[#E5E7EB] dark:bg-[#2D4050] flex items-center justify-center shrink-0 overflow-hidden">
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="w-full h-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <span className="text-[#6B7280] dark:text-[#8FA4B8] font-bold text-sm">{initialsFor(profile?.full_name, profile?.username)}</span>
      )}
    </div>
  );
}

type Group = DiscoverGroup<CommunityTag, CommunityXrefRow>;

function UserRow({
  group, isOwn, isFollowing, onFollowToggle, open, onToggleOpen, menu, children,
}: {
  menu?: React.ReactNode;
  group: Group;
  isOwn: boolean;
  isFollowing: boolean;
  onFollowToggle: (userId: string, following: boolean) => Promise<void>;
  open: boolean;
  onToggleOpen: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const fullName = group.profile?.full_name?.trim();
  const username = group.profile?.username;
  const counts = [
    group.compilations.length ? t('discover.compilationCount', { count: group.compilations.length }) : null,
    group.xrefs.length ? t('discover.xrefCount', { count: group.xrefs.length }) : null,
  ].filter(Boolean).join('  ·  ');
  return (
    <div>
      <div className="flex items-center px-4 py-3 gap-3 border-b border-gray-100 dark:border-[#2D4050]">
        <div className="flex-1 min-w-0 flex items-center gap-3 cursor-pointer" onClick={onToggleOpen}>
          <Avatar profile={group.profile} />
          <div className="min-w-0">
            {fullName && <div className="text-sm font-bold text-gray-900 dark:text-[#E2EAF2] truncate">{fullName}</div>}
            <div className="text-xs text-gray-400 dark:text-[#5C7A8E] truncate">
              {username ? `@${username}` : t('discover.anonymous')}
              {counts ? `  ·  ${counts}` : ''}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!isOwn && menu}
          {!isOwn && (
            <button
              onClick={async e => { e.stopPropagation(); setBusy(true); await onFollowToggle(group.userId, isFollowing); setBusy(false); }}
              disabled={busy}
              title={isFollowing ? undefined : t('usertags.autoImports')}
              className={isFollowing ? `${BTN_MUTED} hover:opacity-80` : BTN_PRIMARY}
            >
              {busy ? '…' : isFollowing ? t('usertags.following') : t('usertags.follow')}
            </button>
          )}
          <Chevron open={open} onClick={onToggleOpen} />
        </div>
      </div>
      {open && children}
    </div>
  );
}

// ── Feed column ───────────────────────────────────────────────────────────────

function FeedColumn({ title, groups, loading, searchQuery, hasAny, renderGroup }: {
  title: string;
  groups: Group[];
  loading: boolean;
  searchQuery: string;
  hasAny: boolean;
  renderGroup: (g: Group) => React.ReactNode;
}) {
  const { t } = useTranslation();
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
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <p className="text-3xl mb-3">{searchQuery && hasAny ? '🔍' : '🏷️'}</p>
            <p className="text-sm font-semibold text-gray-700 dark:text-[#B8C7D6] mb-1">{searchQuery && hasAny ? t('discover.noResults') : t('discover.noneYet')}</p>
            <p className="text-xs text-gray-400 dark:text-[#5C7A8E]">{searchQuery && hasAny ? t('discover.tryDifferent') : t('discover.beFirst')}</p>
          </div>
        ) : (
          <div>{groups.map(g => <div key={g.userId}>{renderGroup(g)}</div>)}</div>
        )}
      </div>
    </div>
  );
}

// ── Guest sign-in card ────────────────────────────────────────────────────────

/**
 * Guests can browse and read Discover; this opens when one taps something that
 * needs an account (Import, Follow, Export). The card is a solid surface, not
 * the 40% glass the panels use: the feed behind it is text, and translucent
 * text over text was unreadable.
 */
function GuestSignInCard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      className="absolute inset-0 z-30 bg-black/50 backdrop-blur-sm flex items-center justify-center px-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white dark:bg-[#1B2A38] border border-gray-100 dark:border-[#2D4050] shadow-2xl rounded-2xl p-8 max-w-sm w-full text-center"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center mb-4"><DiscoverIcon size={40} /></div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-[#E2EAF2] mb-2">{t('discover.signInTitle')}</h2>
        <p className="text-sm text-gray-500 dark:text-[#8FA4B8] leading-relaxed mb-6">
          {t('discover.signInBody')}
        </p>
        <a
          href="/login"
          className="block w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors text-sm"
        >
          {t('common.signInCreate')}
        </a>
        <button
          onClick={onClose}
          className="mt-2 w-full py-2.5 text-sm font-medium text-gray-500 dark:text-[#8FA4B8] hover:text-gray-700 dark:hover:text-[#B8C7D6] transition-colors"
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export default function CommunityPanel({ user, onOpenBook }: CommunityPanelProps) {
  const supabase = createClient();
  const { t } = useTranslation();
  const [allTags, setAllTags]   = useState<CommunityTag[]>([]);
  const [allXrefs, setAllXrefs] = useState<CommunityXrefRow[]>([]);
  const [loading, setLoading]   = useState(true);
  const [searchQuery, setSearchQuery]     = useState('');
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(new Set());
  const [subscribedXrefIds, setSubscribedXrefIds] = useState<Set<string>>(new Set());
  const [followingIds, setFollowingIds]   = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds]       = useState<Set<string>>(new Set());
  const [reportTarget, setReportTarget]   = useState<{ kind: ReportKind; id: string; userId: string } | null>(null);
  // A guest tapped Import, Follow or Export: show the sign-in card.
  const [askSignIn, setAskSignIn]         = useState(false);

  // Export selection: ctId → set of selected exportIds; plus selected public X-Refs.
  const [selection, setSelection] = useState<Map<string, { ct: CommunityTag; ids: Set<string> }>>(new Map());
  const [xrefSelection, setXrefSelection] = useState<Map<string, CommunityXrefRow>>(new Map());
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [shareState, setShareState] = useState<{ id: string } | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const selectionIds = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const [ctId, { ids }] of selection) m.set(ctId, ids);
    return m;
  }, [selection]);

  const selectedCount = useMemo(
    () => [...selection.values()].reduce((sum, { ids }) => sum + ids.size, 0) + xrefSelection.size,
    [selection, xrefSelection],
  );

  const toggleSelect = useCallback((ct: CommunityTag, exportId: string) => {
    const payload = Array.isArray(ct.payload) ? ct.payload : [];
    const ids = subtreeExportIds(payload, exportId);
    setSelection(prev => {
      const next = new Map(prev);
      const cur = new Set(next.get(ct.id)?.ids ?? []);
      const allSel = ids.every(id => cur.has(id));
      if (allSel) ids.forEach(id => cur.delete(id));
      else ids.forEach(id => cur.add(id));
      if (cur.size === 0) next.delete(ct.id);
      else next.set(ct.id, { ct, ids: cur });
      return next;
    });
  }, []);
  const toggleXrefSelect = useCallback((cx: CommunityXrefRow) => {
    setXrefSelection(prev => {
      const next = new Map(prev);
      if (next.has(cx.id)) next.delete(cx.id); else next.set(cx.id, cx);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => { setSelection(new Map()); setXrefSelection(new Map()); }, []);

  // A bundle link is a snapshot of the exact selection — drop it when it changes.
  useEffect(() => { setShareState(null); }, [selection, xrefSelection]);

  // ImmTagExport-shaped nodes for the selection, re-keyed globally. A selected
  // X-Ref travels as a one-level node holding its two quotes.
  const collectSelectedNodes = useCallback(() => {
    const out: {
      exportId: string; parentExportId: string | null; name: string;
      depth: number; sortOrder: number; selections: unknown[];
    }[] = [];
    for (const { ct, ids } of selection.values()) {
      const payload = Array.isArray(ct.payload) ? ct.payload : [];
      for (const tnode of payload as any[]) {
        if (!ids.has(tnode.exportId)) continue;
        out.push({
          exportId: `${ct.id}:${tnode.exportId}`,
          parentExportId: tnode.parentExportId ? `${ct.id}:${tnode.parentExportId}` : null,
          name: tnode.name,
          depth: tnode.depth ?? 0,
          sortOrder: tnode.sortOrder ?? 0,
          selections: (tnode.selections ?? []).map((s: unknown) => ({ ...(s as object) })),
        });
      }
    }
    for (const cx of xrefSelection.values()) {
      out.push({
        exportId: `xref:${cx.id}`, parentExportId: null, name: xrefTitle(cx), depth: 0, sortOrder: 0,
        selections: [cx.payload?.a, cx.payload?.b].filter(Boolean)
          .map(s => ({ ...s, createdAt: cx.published_at, notes: [], xrefCitations: [] })),
      });
    }
    return out;
  }, [selection, xrefSelection]);

  const bundleShareTitle = useCallback(() => {
    if (selection.size === 1 && xrefSelection.size === 0) {
      const only = [...selection.values()][0].ct;
      if (only?.name) return only.name;
    }
    if (selection.size === 0 && xrefSelection.size === 1) return xrefTitle([...xrefSelection.values()][0]);
    return t('share.bundleTitle');
  }, [selection, xrefSelection, t]);

  async function createBundleLink() {
    if (!user?.id || shareBusy) return;
    setShareBusy(true);
    try {
      const nodes = collectSelectedNodes();
      if (nodes.length === 0) return;
      const { id, url } = await createDiscoverBundleShare(nodes, bundleShareTitle(), user.id);
      setShareState({ id });
      try {
        await navigator.clipboard.writeText(url);
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 2000);
      } catch { /* clipboard blocked — link still created */ }
    } catch (e) {
      console.warn('[Community] share link error:', e);
    } finally {
      setShareBusy(false);
    }
  }

  async function handleExport(format: 'pdf' | 'docx' | 'csv' | 'markdown') {
    setShowExportMenu(false);
    setExporting(true);
    try {
      const tagRows = [...selection.values()].flatMap(({ ct, ids }) => payloadToTagRows(ct, ids));
      let xrefRows: XRefExportRow[] = [];
      if (xrefSelection.size > 0) {
        const [catalog, { uuidToSlug }] = await Promise.all([loadCatalog(), loadSlugMaps(supabase)]);
        const tradOf = makeTraditionResolver(catalog, uuidToSlug, t('common.otherTradition'), k => t(traditionLabelKey(k)));
        xrefRows = xrefsToExportRows([...xrefSelection.values()], tradOf);
      }
      const opts = { includeNotes: false, includeXrefs: false };
      // Cross-references keep their side-by-side layout, after the compilations in the same document.
      // (CSV / Markdown stay one flat list, so they still take the stacked form.)
      if (format === 'pdf')  await exportAsPdf(tagRows, opts, xrefRows.length ? { sections: xrefPdfSections(xrefRows), css: XREF_PDF_CSS } : undefined);
      if (format === 'docx') await exportAsDocx(tagRows, opts, xrefRows.length ? xrefDocxChildren(xrefRows, tagRows.length > 0) : []);
      if (format === 'csv' || format === 'markdown') {
        const flat = [...tagRows, ...stackedXrefRows([...xrefSelection.values()])];
        if (format === 'csv') await exportAsCsv(flat, opts); else await exportAsMarkdown(flat, opts);
      }
    } catch (e) {
      console.warn('[Community] export error:', e);
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    if (!showExportMenu) return;
    function onDown(e: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) setShowExportMenu(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showExportMenu]);

  const uid = user?.id;
  const loadViewerState = useCallback(async () => {
    if (!uid) return;
    const [{ data: subs }, { data: follows }, xrefSubs] = await Promise.all([
      supabase.from('community_tag_subscriptions').select('community_tag_id').eq('subscriber_id', uid),
      supabase.from('community_user_follows').select('followed_user_id').eq('subscriber_id', uid),
      liveSubscribedXrefIds(uid).catch(() => new Set<string>()),
    ]);
    setSubscribedIds(new Set((subs ?? []).map((r: { community_tag_id: string }) => r.community_tag_id)));
    setFollowingIds(new Set((follows ?? []).map((r: { followed_user_id: string }) => r.followed_user_id)));
    setSubscribedXrefIds(xrefSubs);
    fetchBlockedIds(uid).then(setBlockedIds).catch(() => {});
  }, [uid]);

  async function loadFeed() {
    setLoading(true);
    try {
      const [tagsRes, xrefsRes] = await Promise.all([
        supabase.from('community_tags').select(cardSelect(!!user)).eq('listed', true)
          .order('published_at', { ascending: false }).range(0, FEED_LIMIT - 1),
        supabase.from('community_xrefs').select(withProfiles(XREF_COLS, !!user)).eq('listed', true)
          .order('published_at', { ascending: false }).range(0, FEED_LIMIT - 1),
      ]);
      setAllTags((tagsRes.data ?? []) as unknown as CommunityTag[]);
      // X-Refs failing must not blank the compilations.
      setAllXrefs(xrefsRes.error ? [] : ((xrefsRes.data ?? []) as unknown as CommunityXrefRow[]));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFeed();
    loadViewerState();
    if (user?.id) {
      syncSubscribedTags(user.id).catch(e => console.warn('[Community] syncSubscribed error:', e));
      syncFollowedUsers(user.id).catch(e => console.warn('[Community] syncFollowed error:', e));
    }
  }, []);

  const handleImport = useCallback(async (ct: CommunityTagRow) => {
    if (!uid) { setAskSignIn(true); return; }
    try {
      await importCommunityTag(ct, uid);
      setSubscribedIds(prev => new Set(prev).add(ct.id));
    } catch (e) {
      console.warn('[Community] import error:', e);
    }
  }, [uid]);

  const handleImportXref = useCallback(async (cx: CommunityXrefRow) => {
    if (!uid) { setAskSignIn(true); return; }
    try {
      await importCommunityXref(cx, uid);
      setSubscribedXrefIds(prev => new Set(prev).add(cx.id));
    } catch (e) {
      console.warn('[Community] xref import error:', e);
      alert(`${t('discover.importFailed')}: ${(e as Error)?.message ?? t('discover.unknownError')}`);
    }
  }, [uid, t]);

  // Following auto-imports the user's public compilations (communitySync).
  const handleFollowToggle = useCallback(async (targetId: string, following: boolean) => {
    if (!uid) { setAskSignIn(true); return; }
    try {
      if (following) {
        await unfollowUser(uid, targetId);
        setFollowingIds(prev => { const n = new Set(prev); n.delete(targetId); return n; });
      } else {
        await followUser(uid, targetId);
        setFollowingIds(prev => new Set(prev).add(targetId));
        loadViewerState().catch(() => {});
      }
    } catch (e) {
      console.warn('[CommunityPanel] follow toggle error:', e);
    }
  }, [uid, loadViewerState]);

  // ── Groups + open state ─────────────────────────────────────────────────────
  const trendingGroups = useMemo(
    () => groupDiscoverFeed(allTags, allXrefs, { mode: 'trending', query: searchQuery, compilationText, xrefText, blockedUserIds: blockedIds }),
    [allTags, allXrefs, searchQuery, blockedIds]);
  const recentGroups = useMemo(
    () => groupDiscoverFeed(allTags, allXrefs, { mode: 'recent', query: searchQuery, compilationText, xrefText, blockedUserIds: blockedIds }),
    [allTags, allXrefs, searchQuery, blockedIds]);

  // Not persisted. While searching, matches open on their own; a click during a
  // search overrides that until the query changes.
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  // User rows start open so their compilations and X-Refs show at a glance;
  // this holds the ones the viewer collapsed.
  const [closedUsers, setClosedUsers] = useState<Set<string>>(new Set());
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  useEffect(() => { setOverrides(new Map()); }, [searchQuery]);
  const searchOpen = useMemo(() => {
    const out = new Set<string>();
    if (!searchQuery.trim()) return out;
    for (const [prefix, groups] of [['trending:', trendingGroups], ['recent:', recentGroups]] as const) {
      for (const g of groups) {
        if (!g.openForSearch) continue;
        out.add(`${prefix}user:${g.userId}`);
        for (const id of g.matchedIds) out.add(`${prefix}${id}`);
      }
    }
    return out;
  }, [searchQuery, trendingGroups, recentGroups]);
  const isOpen = useCallback((k: string) => {
    if (overrides.has(k)) return !!overrides.get(k);
    if (isUserKey(k)) return !closedUsers.has(k);
    return searchOpen.has(k) || openKeys.has(k);
  }, [overrides, searchOpen, openKeys, closedUsers]);
  const toggleOpen = useCallback((k: string) => {
    if (searchQuery.trim()) { setOverrides(prev => new Map(prev).set(k, !isOpen(k))); return; }
    const flip = (prev: Set<string>) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; };
    if (isUserKey(k)) setClosedUsers(flip); else setOpenKeys(flip);
  }, [searchQuery, isOpen]);

  // ── Report / block (Apple 1.2) ──────────────────────────────────────────────
  async function handleBlock(userId: string, name: string) {
    if (!uid) { setAskSignIn(true); return; }
    if (!confirm(`${t('moderation.blockConfirmTitle', { name })}\n\n${t('moderation.blockConfirmBody')}`)) return;
    try {
      await blockUser(uid, userId);
      setBlockedIds(prev => new Set(prev).add(userId));
    } catch (e) {
      console.warn('[CommunityPanel] block error:', e);
      alert(t('moderation.blockFailed'));
    }
  }
  const REPORT_LABEL: Record<ReportKind, TranslationKey> = {
    user: 'moderation.reportUser', compilation: 'moderation.reportCompilation', xref: 'moderation.reportXref',
  };
  function modMenu(kind: ReportKind, id: string, userId: string, profile: Group['profile'] | undefined) {
    const name = profile?.full_name?.trim() || (profile?.username ? `@${profile.username}` : t('discover.anonymous'));
    return (
      <ContextMenu options={[
        { label: t(REPORT_LABEL[kind]), onClick: () => setReportTarget({ kind, id, userId }) },
        { label: t('moderation.blockUser'), color: 'danger', onClick: () => { void handleBlock(userId, name); } },
      ]} />
    );
  }

  const renderGroup = (prefix: string) => function DiscoverUser(g: Group) {
    const isOwn = !!user?.id && g.userId === user.id;
    const uk = `${prefix}user:${g.userId}`;
    return (
      <UserRow
        group={g}
        isOwn={isOwn}
        isFollowing={followingIds.has(g.userId)}
        onFollowToggle={handleFollowToggle}
        open={isOpen(uk)}
        onToggleOpen={() => toggleOpen(uk)}
        menu={modMenu('user', g.userId, g.userId, g.profile)}
      >
        {g.compilations.map(ct => (
          <TagCard
            key={ct.id}
            ct={ct}
            isImported={subscribedIds.has(ct.id)}
            isOwn={isOwn}
            onImport={handleImport}
            onOpenBook={onOpenBook}
            selectedIds={selectionIds.get(ct.id) ?? EMPTY_SET}
            onToggleSelect={toggleSelect}
            open={isOpen(`${prefix}${ct.id}`)}
            onToggleOpen={() => toggleOpen(`${prefix}${ct.id}`)}
            menu={modMenu('compilation', ct.id, ct.user_id, g.profile)}
          />
        ))}
        {g.xrefs.map(cx => (
          <XrefCard
            key={cx.id}
            cx={cx}
            isImported={subscribedXrefIds.has(cx.id)}
            isOwn={isOwn}
            onImport={handleImportXref}
            onOpenBook={onOpenBook}
            selected={xrefSelection.has(cx.id)}
            onToggleSelect={toggleXrefSelect}
            open={isOpen(`${prefix}${cx.id}`)}
            onToggleOpen={() => toggleOpen(`${prefix}${cx.id}`)}
            menu={modMenu('xref', cx.id, cx.user_id, g.profile)}
          />
        ))}
      </UserRow>
    );
  };
  const hasAny = allTags.length + allXrefs.length > 0;

  // ── Feed view ───────────────────────────────────────────────────────────────
  return (
    <div className="h-full flex flex-col w-full relative bg-white dark:bg-[#1B2A38]">
      {/* Header + search */}
      <div className="px-4 pt-4 pb-3 shrink-0 border-b border-gray-100 dark:border-[#2D4050]">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-[#E2EAF2]">{t('nav.discover')}</h1>
          {selectedCount > 0 && (
            <div className="flex items-center gap-2">
              <div className="relative" ref={exportMenuRef}>
                <button
                  onClick={() => (user?.id ? setShowExportMenu(v => !v) : setAskSignIn(true))}
                  disabled={exporting}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white text-sm font-medium rounded-lg hover:bg-[#1B6B7B]/90 dark:hover:bg-[#2D9DB3]/90 disabled:opacity-60 transition-colors"
                  title={t('tags.exportSelected')}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                    <polyline points="17 8 12 3 7 8"/>
                    <line x1="12" y1="3" x2="12" y2="15"/>
                  </svg>
                  {exporting ? t('tags.exporting') : `${t('tags.export')} (${selectedCount})`}
                </button>
                {showExportMenu && (
                  <div className="absolute end-0 top-full mt-1 bg-white dark:bg-[#1B2A38] rounded-xl shadow-lg border border-gray-200 dark:border-[#2D4050] z-20 min-w-[160px] py-1">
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
                    {user?.id && (
                      <div className="py-1 border-t border-gray-100 dark:border-[#2D4050]">
                        {!shareState ? (
                          <button
                            disabled={shareBusy}
                            onClick={createBundleLink}
                            className="w-full text-start px-4 py-2 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors disabled:opacity-60"
                          >
                            <span className="block text-sm text-gray-700 dark:text-[#B8C7D6]">
                              {linkCopied ? t('share.linkCopied') : t('share.createLink')}
                            </span>
                            <span className="block text-[11px] text-gray-400 dark:text-[#5C7A8E]">
                              {t('share.createLinkMultiHint')}
                            </span>
                          </button>
                        ) : (
                          <div className="px-4 py-2">
                            <p className="font-mono text-xs text-gray-500 dark:text-[#8FA4B8] truncate" title={shareUrl(shareState.id)}>
                              {shareUrl(shareState.id)}
                            </p>
                            <div className="flex items-center gap-3 mt-2">
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(shareUrl(shareState.id))
                                    .then(() => { setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000); })
                                    .catch(() => {});
                                }}
                                className="text-sm font-medium text-[#1B6B7B] dark:text-[#2D9DB3] hover:opacity-70"
                              >
                                {linkCopied ? t('share.linkCopied') : t('share.copyLink')}
                              </button>
                              <button
                                disabled={shareBusy}
                                onClick={async () => {
                                  if (shareBusy) return;
                                  if (!confirm(t('share.revokeConfirm'))) return;
                                  setShareBusy(true);
                                  try { await revokeSharedSet(shareState.id, user.id); setShareState(null); }
                                  catch { /* leave visible */ }
                                  finally { setShareBusy(false); }
                                }}
                                className="text-sm font-medium text-red-600 dark:text-red-400 hover:opacity-70 disabled:opacity-60"
                              >
                                {t('share.revoke')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  <PaperToggle />
</div>
                )}
              </div>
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
            placeholder={selectedCount > 0 ? t('discover.searchSelected') : t('discover.searchPlaceholder')}
            className="w-full ps-9 pe-14 py-2 text-sm text-gray-900 dark:text-[#E2EAF2] border border-gray-200 dark:border-[#2D4050] rounded-xl outline-none focus:ring-2 focus:ring-[#1B6B7B]/30 dark:focus:ring-[#2D9DB3]/30 focus:border-[#1B6B7B] dark:focus:border-[#2D9DB3] bg-gray-50 dark:bg-[#243040]"
          />
          {(searchQuery || selectedCount > 0) && (
            <button onClick={() => { setSearchQuery(''); clearSelection(); }} className="absolute end-3 top-1/2 -translate-y-1/2 text-xs font-medium text-[#1B6B7B] dark:text-[#2D9DB3] hover:text-[#0f4a56]">{t('common.clear')}</button>
          )}
        </div>
      </div>

      {/* Two-column split */}
      <div className="flex-1 flex overflow-hidden">
        <FeedColumn
          title={t('discover.trending')}
          groups={trendingGroups}
          loading={loading}
          searchQuery={searchQuery}
          hasAny={hasAny}
          renderGroup={renderGroup('trending:')}
        />
        <div className="w-px bg-gray-200 dark:bg-[#354759] shrink-0" />
        <FeedColumn
          title={t('discover.recent')}
          groups={recentGroups}
          loading={loading}
          searchQuery={searchQuery}
          hasAny={hasAny}
          renderGroup={renderGroup('recent:')}
        />
      </div>

      {askSignIn && <GuestSignInCard onClose={() => setAskSignIn(false)} />}
      {reportTarget && (
        <ReportDialog
          kind={reportTarget.kind}
          onClose={() => setReportTarget(null)}
          onSubmit={reason => reportContent({
            kind: reportTarget.kind, targetId: reportTarget.id, targetUserId: reportTarget.userId, reason, reporterId: uid ?? null,
          })}
        />
      )}
    </div>
  );
}
