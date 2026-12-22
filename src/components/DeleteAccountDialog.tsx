'use client';

// Settings → Delete Account: two questions, as on mobile, then the deletion.

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@/contexts/LanguageProvider';

export function DeleteAccountDialog({ onDelete, onClose }: {
  /** Resolves once the account is gone; throws on failure. */
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'confirm' | 'final' | 'deleting' | 'failed'>('confirm');
  const deleting = step === 'deleting';
  const close = () => { if (!deleting) onClose(); };

  async function run() {
    setStep('deleting');
    try { await onDelete(); } catch { setStep('failed'); }
  }

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40 p-4" onMouseDown={close}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="delete-account-title" aria-describedby="delete-account-body"
        onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') close(); }}
        className="w-full max-w-sm p-5 bg-white dark:bg-[#1B2A38] rounded-xl shadow-xl border border-gray-200 dark:border-[#2D4050]">
        <h2 id="delete-account-title" className="font-semibold text-gray-900 dark:text-[#E2EAF2] mb-2">
          {step === 'confirm' ? t('settings.deleteAccount') : step === 'failed' ? t('settings.error') : t('settings.areYouSure')}
        </h2>
        <p id="delete-account-body" role={step === 'failed' ? 'alert' : undefined} className="text-sm leading-relaxed text-gray-600 dark:text-[#8FA4B8]">
          {step === 'confirm' ? t('settings.deleteAccountConfirm')
            : step === 'failed' ? `${t('common.somethingWrong')} ${t('common.tryAgain')}`
            : t('settings.deleteAccountFinal')}
        </p>
        <div className="flex flex-wrap justify-end gap-2 mt-5">
          {/* Focus starts on Cancel, so Enter never deletes by accident. */}
          <button key={step === 'confirm' ? 'c1' : 'c2'} autoFocus onClick={close} disabled={deleting}
            className="text-sm font-semibold text-gray-500 dark:text-[#8FA4B8] px-3 py-2 rounded-lg hover:bg-gray-50 dark:hover:bg-[#243040] disabled:opacity-50">
            {t('common.cancel')}
          </button>
          {step === 'confirm' ? (
            <button onClick={() => setStep('final')}
              className="text-sm font-semibold text-red-600 dark:text-red-400 px-3 py-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-400/10">
              {t('settings.deleteAccount')}
            </button>
          ) : step !== 'failed' && (
            <button onClick={run} disabled={deleting}
              className="text-sm font-semibold bg-red-600 text-white px-3 py-2 rounded-lg hover:bg-red-700 disabled:opacity-50">
              {deleting ? t('settings.deleting') : t('settings.deletePermanently')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
