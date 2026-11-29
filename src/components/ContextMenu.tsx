'use client';

import { useState, useRef, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@/contexts/LanguageProvider';

export interface MenuOption {
  label: string;
  /** An emoji, or an icon element (PublishMenuIcon). */
  icon?: ReactNode;
  color?: 'default' | 'danger';
  onClick: () => void;
}

/**
 * The Publish / Private item's icon: a blue globe or a teal lock, the same
 * marks and colours as mobile's swipe-right button.
 */
export function PublishMenuIcon({ isPublic }: { isPublic: boolean }) {
  return isPublic ? (
    // lucide `lock`
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0D9488" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  ) : (
    // lucide `globe`
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </svg>
  );
}

export function ContextMenu({ options, attention = false }: {
  options: MenuOption[];
  /** Pulse the ⋮ button three times to draw the eye (the publish tip). */
  attention?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClose(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node) &&
          buttonRef.current && !buttonRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener('mousedown', handleClose);
    return () => document.removeEventListener('mousedown', handleClose);
  }, [open]);

  function handleOpen() {
    if (buttonRef.current) {
      const r = buttonRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen(v => !v);
  }

  return (
    <div className="relative">
      {/* Three pings, then it ends faded out (ping's last frame is opacity 0). */}
      {attention && (
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-lg ring-2 ring-[#3B82F6] animate-[ping_1s_cubic-bezier(0,0,0.2,1)_3_forwards]" />
      )}
      <button
        ref={buttonRef}
        onClick={handleOpen}
        className="p-1.5 hover:bg-gray-100 dark:hover:bg-[#2D4050] rounded-lg transition-colors shrink-0"
        title={t('common.options')}
      >
        <span className="text-gray-400 dark:text-[#5C7A8E] text-lg">⋮</span>
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: pos.top, right: pos.right }}
          className="w-48 bg-white dark:bg-[#1B2A38] rounded-lg shadow-lg border border-gray-200 dark:border-[#2D4050] z-[9999] overflow-hidden"
        >
          {options.map((option, i) => (
            <button
              key={i}
              onClick={() => {
                option.onClick();
                setOpen(false);
              }}
              className={`w-full px-4 py-2.5 text-start text-sm flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors border-b border-gray-100 dark:border-[#2D4050] last:border-b-0 ${
                option.color === 'danger' ? 'text-red-600 hover:bg-red-50' : 'text-gray-700 dark:text-[#B8C7D6]'
              }`}
            >
              {option.icon && <span className="text-base inline-flex items-center">{option.icon}</span>}
              {option.label}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
