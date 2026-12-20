'use client';

import { useCallback, useState } from 'react';
import { useTranslation } from '@/contexts/LanguageProvider';
import {
  fetchImportedMeta, ensureSeenBaseline, markSeen, pillFor,
  type ImportedMeta, type ImportedInfo, type SeenMap, type Pill,
} from '@/lib/importedMeta';

const EMPTY: ImportedMeta = { tags: new Map(), xrefs: new Map() };

/** Imported-row metadata for the Compilations / X-Refs screens. */
export function useImportedMeta(userId: string) {
  const { t } = useTranslation();
  const [meta, setMeta] = useState<ImportedMeta>(EMPTY);
  const [seen, setSeen] = useState<SeenMap>({});

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const m = await fetchImportedMeta(userId);
      setSeen(ensureSeenBaseline(m));
      setMeta(m);
    } catch { /* leave as is */ }
  }, [userId]);

  const tagInfo = (id: string): ImportedInfo | undefined => meta.tags.get(id);
  const xrefInfo = (id: string): ImportedInfo | undefined => meta.xrefs.get(id);
  const pillOf = (info?: ImportedInfo): Pill => pillFor(info, seen);
  const pillLabel = (p: Pill): string | undefined =>
    p === 'new' ? t('library.newBadge') : p === 'updated' ? t('tags.updatedBadge') : undefined;
  const opened = (info?: ImportedInfo) => { if (info) setSeen(markSeen(info)); };

  return { refresh, tagInfo, xrefInfo, pillOf, pillLabel, opened };
}
