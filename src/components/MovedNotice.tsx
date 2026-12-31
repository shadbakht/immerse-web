'use client';

import { useState } from 'react';
import { useTranslation } from '@/contexts/LanguageProvider';
import { useFirstUseHint } from '@/lib/useFirstUseHint';
import { MOVED_HINT, MOVED_NOTICE, movedNoticeActive } from '@/lib/movedNotice';
import FirstUseHint from './FirstUseHint';

/** One-time "please import your books again" line (see lib/movedNotice). Render
 *  only once the Library has loaded, as useFirstUseHint asks. */
export default function MovedNotice({ host = window.location.hostname, now }: { host?: string; now?: number }) {
  const { uiLanguage } = useTranslation();
  const { due, spend } = useFirstUseHint(MOVED_HINT);
  const [active] = useState(() => movedNoticeActive(host, now ?? Date.now()));
  if (!due || !active) return null;
  return <FirstUseHint text={MOVED_NOTICE[uiLanguage] ?? MOVED_NOTICE.en} onClose={spend} className="mt-3" />;
}
