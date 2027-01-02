'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { isInTrial } from '@/lib/proStatus';
import { FONT_OPTIONS, applyFontSize, DEFAULT_FONT_SIZE, type FontSize } from '@/lib/fontSize';
import { webProPrice } from '@/lib/proPrice';
import { applyColorMode, getStoredColorMode, type ColorMode } from '@/lib/colorMode';
import AppearanceSection, { Toggle } from './AppearanceSection';
import { useAiRecap } from '@/lib/aiRecap';
import { UI_LANGUAGES, type TranslationKey } from '@immerse/i18n';
import { useLanguage, useTranslation } from '@/contexts/LanguageProvider';
import Onboarding from './Onboarding';
import AvatarCropDialog from './AvatarCropDialog';
import {
  cropToAvatar, uploadAvatar, pruneOldAvatars, providerPhotoFor, providerLabelFor,
  secondaryAvatarAction, isUploadedAvatar,
} from '@/lib/avatarUpload';
import type { User } from '@supabase/supabase-js';
import pkg from '../../package.json';
import { containsObjectionable, isObjectionableError } from '@/lib/moderation';
import { BlockedUsersSection } from './BlockedUsersSection';
import { DeleteAccountDialog } from './DeleteAccountDialog';

// Alphabetical by language code, so this "App Language" list matches the order
// of the library's content-language switcher (LibraryPanel's availableLanguages).
const APP_LANGUAGES = [...UI_LANGUAGES].sort((a, b) => a.code.localeCompare(b.code));

// Single source of truth for the displayed version: package.json.
const APP_VERSION = pkg.version;

// Full feature walkthrough on YouTube (Help → "Watch How-To Video").
// Same constant exists in the mobile repo: src/screens/SettingsScreen.js.
const FEATURE_VIDEO_URL = 'https://youtu.be/6LfBemF6O30';

// Same address as mobile's Settings → Help → Contact Support and /support.
const SUPPORT_EMAIL = 'support@immerseinterfaith.app';

// Sign-in provider brand names, never translated.
const PROVIDERS = [
  { id: 'google', label: 'Google' },
  { id: 'apple', label: 'Apple' },
  { id: 'discord', label: 'Discord' },
] as const;

const CARD =
  'bg-white dark:bg-[#1B2A38] rounded-2xl border border-gray-100 dark:border-[#2D4050] shadow-sm overflow-hidden';
// A label/action row inside a card: whole row is the link or button.
const ROW =
  'px-5 py-4 flex items-center justify-between gap-3 border-b border-gray-50 dark:border-[#2D4050]/60 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors';

const ACTION_ROW =
  'block px-5 py-4 text-start text-sm font-semibold text-[#1B6B7B] dark:text-[#2D9DB3] hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors';

// Module-level so the light/dark/system buttons can name themselves without a
// switch at the call site.
const APPEARANCE_KEYS = {
  light:  'settings.appearanceLight',
  dark:   'settings.appearanceDark',
  system: 'settings.appearanceSystem',
} as const satisfies Record<ColorMode, TranslationKey>;


// "Shahrooz Shadbakht" → SS · "Shahrooz" → S · falls back to the username.
// Mirrors mobile's initialsFor() in src/components/AvatarButton.tsx — same
// algorithm, kept as a small local copy since it's plain logic with no RN
// dependency worth sharing across a package boundary for two lines.
function initialsFor(fullName?: string | null, username?: string | null) {
  const words = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0][0].toUpperCase();
  const u = (username ?? '').trim();
  return u ? u[0].toUpperCase() : '';
}

// The parts of Settings with a list or many controls open as pages of their own.
type Page = 'appearance' | 'login' | 'blocked';
const PAGE_TITLES = {
  appearance: 'settings.readerAppearance',
  login: 'settings.signInMethods',
  blocked: 'moderation.blockedUsers',
} as const satisfies Record<Page, TranslationKey>;

/** "Email · Google": the ways this account can log in. */
function loginMethodNames(user: User, t: (key: TranslationKey) => string) {
  const linked = new Set((user.identities ?? []).map(i => i.provider));
  return [
    ...(linked.has('email') ? [t('settings.providerEmail')] : []),
    ...PROVIDERS.filter(p => linked.has(p.id)).map(p => p.label),
  ].join(' · ');
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="ms-1 mb-2 text-xs font-bold tracking-widest uppercase text-gray-400 dark:text-[#5C7A8E]">{title}</h2>
      <div className={CARD}>{children}</div>
    </section>
  );
}

function NavRow({ label, sub, value, onClick }: { label: string; sub?: string; value?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`${ROW} w-full text-start last:border-b-0`}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-gray-700 dark:text-[#D2DCE8]">{label}</span>
        {sub && <span className="block text-xs text-gray-400 dark:text-[#5C7A8E] mt-0.5">{sub}</span>}
      </span>
      {value && <span className="text-sm text-gray-500 dark:text-[#8FA4B8]">{value}</span>}
      <span className="text-lg leading-none text-gray-400 dark:text-[#5C7A8E] rtl:-scale-x-100" aria-hidden>›</span>
    </button>
  );
}

/** A row that opens in place, closed at first, showing the current choice while closed. */
function ExpandRow({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} className={`${ROW} w-full text-start border-b-0`}>
        <span className="min-w-0 flex-1 text-sm text-gray-700 dark:text-[#D2DCE8]">{label}</span>
        {value && !open && <span className="text-sm text-gray-500 dark:text-[#8FA4B8]">{value}</span>}
        <span
          className={`text-lg leading-none text-gray-400 dark:text-[#5C7A8E] transition-transform ${open ? 'rotate-90' : 'rtl:-scale-x-100'}`}
          aria-hidden
        >
          ›
        </span>
      </button>
      {open && <div className="ps-8 pe-5 pb-3">{children}</div>}
    </div>
  );
}

interface SettingsPanelProps {
  user: User | null;
}

export default function SettingsPanel({ user }: SettingsPanelProps) {
  const supabase = createClient();
  const router = useRouter();
  const { t } = useTranslation();
  const { uiLanguage, setUiLanguage } = useLanguage();
  const isGuest = !user;
  const aiRecap = useAiRecap(supabase, user?.id ?? null);
  const [fontSize, setFontSize] = useState<FontSize>(DEFAULT_FONT_SIZE);
  const [colorMode, setColorMode] = useState<ColorMode>('light');
  const [isPro, setIsPro] = useState(false);
  const [isTrial, setIsTrial] = useState(false);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  // Profile photo: the menu under the avatar, the file waiting in the cropper, and a busy/error state.
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [nameInput, setNameInput] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const [stripeLoading, setStripeLoading] = useState(false);
  const [stripeError, setStripeError] = useState(false);
  const [loading, setLoading] = useState(!isGuest);
  const [justUpgraded, setJustUpgraded] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  const [page, setPage] = useState<Page | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const openPage = (p: Page) => { setLinkNotice(null); setPage(p); };
  const [connecting, setConnecting] = useState<string | null>(null);
  // Result of a Settings → Sign-in Methods round trip, read back from the URL
  // the provider redirected to (?linked=google or ?link_error=…).
  const [linkNotice, setLinkNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setColorMode(getStoredColorMode());
    if (!isGuest) {
      loadProfile();
    } else if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('immerse_font_size') as FontSize | null;
      if (saved) { setFontSize(saved); applyFontSize(saved); }
    }
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);
      setJustUpgraded(qs.get('upgraded') === '1');
      const linked = PROVIDERS.find(p => p.id === qs.get('linked'));
      const linkError = qs.get('link_error');
      if (linked) setPage('login');   // show the result where it was asked for
      if (linkError && linked) {
        setLinkNotice({
          ok: false,
          text: linkError === 'identity_already_exists'
            ? t('settings.identityInUseBody', { provider: linked.label })
            : `${t('common.somethingWrong')} (${linkError})`,
        });
      } else if (linked) {
        setLinkNotice({ ok: true, text: t('settings.connectSuccess', { provider: linked.label }) });
      }
    }
  }, [user?.id]);

  async function loadProfile() {
    if (!user) return;
    const { data } = await supabase
      .from('profiles')
      .select('font_size, is_pro, full_name, username, avatar_url')
      .eq('id', user.id)
      .single();
    if (data) {
      setAvatarUrl(data.avatar_url ?? null);
      const loadedSize = (data.font_size as FontSize) ?? DEFAULT_FONT_SIZE;
      setFontSize(loadedSize);
      applyFontSize(loadedSize);
      const paidPro = data.is_pro ?? false;
      const trial = !paidPro && isInTrial(user.created_at);
      setIsPro(paidPro || trial);
      setIsTrial(trial);
      const name = data.full_name || user.user_metadata?.full_name || '';
      setFullName(name);
      setNameInput(name);
      setUsername(data.username || user.user_metadata?.username || '');
    } else {
      // No profiles row yet (e.g. brand-new account) — still honor the trial.
      const trial = isInTrial(user.created_at);
      setIsPro(trial);
      setIsTrial(trial);
      const name = user.user_metadata?.full_name || '';
      setFullName(name);
      setNameInput(name);
      setUsername(user.user_metadata?.username || '');
    }
    setLoading(false);
  }

  async function handleConnect(provider: (typeof PROVIDERS)[number]['id']) {
    setConnecting(provider);
    setLinkNotice(null);
    const next = `/?tab=settings&linked=${provider}`;
    const { error } = await supabase.auth.linkIdentity({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    // On success the browser has navigated to the provider.
    if (error) {
      setLinkNotice({ ok: false, text: error.message });
      setConnecting(null);
    }
  }

  async function handleFontChange(size: FontSize) {
    setFontSize(size);
    applyFontSize(size);   // updates --quote-font-size + localStorage immediately, app-wide
    if (user) {
      await supabase.from('profiles').update({ font_size: size }).eq('id', user.id);
    }
  }

  // Only offer the provider's photo back when the provider can be named.
  const providerLabel = providerLabelFor(user);
  const providerUrl = providerLabel ? providerPhotoFor(user) : null;
  const secondPhotoAction = secondaryAvatarAction(avatarUrl, providerUrl);

  async function saveAvatarUrl(url: string | null) {
    if (!user) return;
    // avatar_hidden stops the sign-in trigger from refilling a removed Google photo.
    const { error } = await supabase.from('profiles').update({ avatar_url: url, avatar_hidden: !url }).eq('id', user.id);
    if (error) throw error;
    setAvatarUrl(url);
    pruneOldAvatars(supabase, user.id, isUploadedAvatar(url) ? url : null);
  }

  async function runPhotoChange(fn: () => Promise<void>) {
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      await fn();
    } catch (e) {
      setPhotoError(`${t('settings.photoUpdateFailed')}${e instanceof Error && e.message ? ` (${e.message})` : ''}`);
    } finally {
      setPhotoBusy(false);
    }
  }

  function handleAvatarClick() {
    if (photoBusy) return;
    setPhotoError(null);
    if (secondPhotoAction) setPhotoMenuOpen(o => !o);
    else fileInputRef.current?.click();
  }

  function handleCropConfirm(rect: { originX: number; originY: number; width: number; height: number }) {
    const file = cropFile;
    if (!file || !user) return;
    runPhotoChange(async () => {
      const blob = await cropToAvatar(file, rect);
      const url = await uploadAvatar(supabase, user.id, blob);
      await saveAvatarUrl(url);
      setCropFile(null);
    });
  }

  async function handleSaveName() {
    if (!user) return;
    const trimmed = nameInput.trim();
    if (!trimmed || trimmed === fullName) { setEditingName(false); return; }
    setNameSaving(true);
    // A word Discover does not allow (Apple 1.2): the profiles trigger refuses it too.
    if (await containsObjectionable(trimmed)) { setNameSaving(false); alert(t('moderation.objectionable')); return; }
    const { error } = await supabase.from('profiles').update({ full_name: trimmed }).eq('id', user.id);
    if (isObjectionableError(error)) { setNameSaving(false); alert(t('moderation.objectionable')); return; }
    setFullName(trimmed);
    setEditingName(false);
    setNameSaving(false);
  }

  async function handleUpgrade() {
    setStripeError(false);
    setStripeLoading(true);
    try {
      const res = await fetch('/api/stripe/checkout', { method: 'POST' });
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (data?.url) { window.location.href = data.url; return; }
      setStripeError(true);
    } catch {
      setStripeError(true);
    } finally {
      setStripeLoading(false);
    }
  }

  async function handleManageSubscription() {
    setStripeError(false);
    setStripeLoading(true);
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' });
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (data?.url) { window.location.href = data.url; return; }
      setStripeError(true);
    } catch {
      setStripeError(true);
    } finally {
      setStripeLoading(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  async function handleDeleteAccount() {
    const res = await fetch('/api/account/delete', { method: 'POST' });
    // Not just res.ok: an expired session is redirected to a login page that loads fine.
    const body = res.ok ? await res.json().catch(() => null) : null;
    if (body?.deleted !== true) throw new Error('delete_failed');
    // The account is gone; this only clears the session left in this browser.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    window.location.href = '/login';
  }

  function handleColorModeChange(mode: ColorMode) {
    setColorMode(mode);
    applyColorMode(mode);   // toggles .dark on <html> + persists to localStorage
  }


  if (page) {
    const title = t(PAGE_TITLES[page]);
    return (
      <div key={page} className="h-full overflow-y-auto">
        <div className="max-w-[680px] mx-auto px-4 sm:px-8 py-10">
          <div className="flex items-center gap-2 mb-6">
            <button
              onClick={() => setPage(null)}
              aria-label={t('common.back')}
              title={t('common.back')}
              className="w-9 h-9 -ms-2 flex items-center justify-center rounded-lg text-2xl leading-none text-gray-500 dark:text-[#8FA4B8] hover:bg-gray-100 dark:hover:bg-[#243040] transition-colors"
            >
              <span className="rtl:-scale-x-100" aria-hidden>‹</span>
            </button>
            <h1 className="text-2xl font-semibold text-gray-900 dark:text-[#E2EAF2]">{title}</h1>
          </div>

          {page === 'appearance' && (
            <AppearanceSection
              supabase={supabase}
              userId={user?.id ?? null}
              fontSize={fontSize}
              onFontChange={handleFontChange}
              fontOptions={FONT_OPTIONS}
              showTitle={false}
            />
          )}

          {page === 'login' && user && (() => { const linked = new Set((user.identities ?? []).map(i => i.provider)); return (
            <>
              <p className="text-sm text-gray-500 dark:text-[#8FA4B8] mb-4">{t('settings.signInMethodsHint')}</p>
              <section className={CARD}>
                  {linkNotice && (
                    <p className={`px-5 pt-3 text-sm ${linkNotice.ok ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}>
                      {linkNotice.text}
                    </p>
                  )}
                  {linked.has('email') && (
                    <div className="px-5 py-4 flex items-center justify-between gap-3 border-b border-gray-50 dark:border-[#2D4050]/60">
                      <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.providerEmail')}</span>
                      <span className="text-sm text-gray-500 dark:text-[#8FA4B8] truncate">{user.email}</span>
                    </div>
                  )}
                  {PROVIDERS.map(p => (
                    <div key={p.id} className="px-5 py-4 flex items-center justify-between gap-3 border-b last:border-b-0 border-gray-50 dark:border-[#2D4050]/60">
                      <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{p.label}</span>
                      {linked.has(p.id) ? (
                        <span className="text-sm text-gray-500 dark:text-[#8FA4B8]">{t('settings.connected')}</span>
                      ) : (
                        <button
                          onClick={() => handleConnect(p.id)}
                          disabled={!!connecting}
                          className="text-sm font-semibold text-[#1B6B7B] dark:text-[#2D9DB3] hover:underline disabled:opacity-50"
                        >
                          {connecting === p.id ? t('common.pleaseWait') : t('settings.connect')}
                        </button>
                      )}
                    </div>
                  ))}
              </section>
            </>
          ); })()}

          {page === 'blocked' && user && (
            <BlockedUsersSection userId={user.id} cardClass={CARD} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[680px] mx-auto px-4 sm:px-8 py-10">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-[#E2EAF2] mb-8">{t('nav.settings')}</h1>

        {/* Profile header — mirrors mobile's avatar + name/Edit atop Settings
            (src/screens/SettingsScreen.js). `avatar_url` is the Google/Discord
            photo copied in at signup (Apple provides none) or one the user
            uploaded here (lib/avatarUpload.ts + AvatarCropDialog); without
            one the identity is initials, same as mobile's AvatarButton. Full
            Name's row (and Edit) and the Username row both moved up here from
            the Account section below, since the name would otherwise show
            twice on the page. */}
        {!loading && (
          <div className="flex flex-col items-center gap-1.5 mb-8">
            {isGuest ? (
            <div className="w-16 h-16 rounded-full flex items-center justify-center bg-[#1B6B7B]/10 dark:bg-[#2D9DB3]/15 border border-[#1B6B7B]/20 dark:border-[#2D9DB3]/25 overflow-hidden">
              {!isGuest && avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
              ) : isGuest ? (
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#1B6B7B] dark:text-[#2D9DB3]" aria-hidden="true">
                  <path d="M20 21a8 8 0 0 0-16 0" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              ) : (
                <span className="text-xl font-semibold text-[#1B6B7B] dark:text-[#2D9DB3]">{initialsFor(fullName, username)}</span>
              )}
            </div>
            ) : (
              <div className="relative">
                <button
                  type="button"
                  onClick={handleAvatarClick}
                  disabled={photoBusy}
                  aria-label={t('settings.changePhoto')}
                  aria-haspopup={secondPhotoAction ? 'menu' : undefined}
                  aria-expanded={secondPhotoAction ? photoMenuOpen : undefined}
                  className="relative block rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B6B7B] dark:focus-visible:ring-[#2D9DB3] focus-visible:ring-offset-2"
                >
                  <div className="w-16 h-16 rounded-full flex items-center justify-center bg-[#1B6B7B]/10 dark:bg-[#2D9DB3]/15 border border-[#1B6B7B]/20 dark:border-[#2D9DB3]/25 overflow-hidden">
                    {!isGuest && avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : isGuest ? (
                      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#1B6B7B] dark:text-[#2D9DB3]" aria-hidden="true">
                        <path d="M20 21a8 8 0 0 0-16 0" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    ) : (
                      <span className="text-xl font-semibold text-[#1B6B7B] dark:text-[#2D9DB3]">{initialsFor(fullName, username)}</span>
                    )}
                  </div>
                  {/* Camera badge: says "tap to change". */}
                  <span className="absolute -bottom-0.5 -end-0.5 w-6 h-6 rounded-full bg-[#1B6B7B] dark:bg-[#2D9DB3] border-2 border-white dark:border-[#0F1923] flex items-center justify-center" aria-hidden="true">
                    {photoBusy ? (
                      <span className="w-3 h-3 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                    ) : (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                        <circle cx="12" cy="13" r="3" />
                      </svg>
                    )}
                  </span>
                </button>
                {photoMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setPhotoMenuOpen(false)} />
                    <div role="menu" className="absolute z-20 top-full mt-2 left-1/2 -translate-x-1/2 min-w-48 rounded-xl bg-white dark:bg-[#16222E] border border-gray-200 dark:border-[#2D4050] shadow-lg py-1 text-sm">
                      <button role="menuitem" className="w-full text-start px-4 py-2 text-gray-800 dark:text-[#E2EAF2] hover:bg-gray-50 dark:hover:bg-[#1E2D3A]"
                        onClick={() => { setPhotoMenuOpen(false); fileInputRef.current?.click(); }}>
                        {t('settings.choosePhoto')}
                      </button>
                      {secondPhotoAction === 'useProvider' && (
                        <button role="menuitem" className="w-full text-start px-4 py-2 text-gray-800 dark:text-[#E2EAF2] hover:bg-gray-50 dark:hover:bg-[#1E2D3A]"
                          onClick={() => { setPhotoMenuOpen(false); runPhotoChange(() => saveAvatarUrl(providerUrl)); }}>
                          {t('settings.useProviderPhoto', { provider: providerLabel ?? '' })}
                        </button>
                      )}
                      {secondPhotoAction === 'remove' && (
                        <button role="menuitem" className="w-full text-start px-4 py-2 text-red-600 hover:bg-gray-50 dark:hover:bg-[#1E2D3A]"
                          onClick={() => { setPhotoMenuOpen(false); runPhotoChange(() => saveAvatarUrl(null)); }}>
                          {t('settings.removePhoto')}
                        </button>
                      )}
                    </div>
                  </>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) setCropFile(f);
                  }}
                />
              </div>
            )}
            {photoError && <span role="alert" className="text-xs text-red-600 mt-1">{photoError}</span>}
            {cropFile && (
              <AvatarCropDialog file={cropFile} busy={photoBusy} onCancel={() => setCropFile(null)} onConfirm={handleCropConfirm} />
            )}
            {isGuest ? (
              <span className="text-sm font-semibold text-gray-900 dark:text-[#E2EAF2] mt-1">{t('nav.browsingAsGuest')}</span>
            ) : editingName ? (
              <div className="flex items-center gap-2 mt-1">
                <input
                  autoFocus
                  value={nameInput}
                  onChange={e => setNameInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveName(); if (e.key === 'Escape') { setEditingName(false); setNameInput(fullName); } }}
                  className="text-sm text-center text-gray-900 dark:text-[#E2EAF2] border border-gray-200 dark:border-[#2D4050] rounded-lg px-2.5 py-1.5 outline-none focus:ring-2 focus:ring-[#1B6B7B]/30 dark:focus:ring-[#2D9DB3]/30 focus:border-[#1B6B7B] dark:focus:border-[#2D9DB3]"
                />
                <button onClick={handleSaveName} disabled={nameSaving} className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] font-semibold hover:underline disabled:opacity-50">
                  {nameSaving ? t('common.saving') : t('common.save')}
                </button>
                <button onClick={() => { setEditingName(false); setNameInput(fullName); }} className="text-xs text-gray-400 dark:text-[#5C7A8E] hover:text-gray-600 dark:hover:text-[#8FA4B8]">{t('common.cancel')}</button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-sm font-semibold text-gray-900 dark:text-[#E2EAF2]">{fullName || '—'}</span>
                  <button onClick={() => { setEditingName(true); setNameInput(fullName); }} className="text-xs text-[#1B6B7B] dark:text-[#2D9DB3] hover:underline">{t('settings.edit')}</button>
                </div>
                {!!username && <span className="text-xs text-gray-400 dark:text-[#5C7A8E]">@{username}</span>}
              </>
            )}
          </div>
        )}

        {justUpgraded && (
          <div className="mb-6 bg-green-50 border border-green-200 text-green-800 text-sm rounded-2xl px-5 py-4 flex items-center gap-3">
            <span className="text-xl">🎉</span>
            <p><span className="font-semibold">{t('settings.welcomeToPro')}</span> {t('settings.proRestoredBody')}</p>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <div className="w-6 h-6 border-2 border-[#1B6B7B] dark:border-[#2D9DB3] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <div className="space-y-6">

            {/* Account */}
            <Section title={t('settings.account')}>

              {/* Plan */}
              <div className={`px-5 py-4 ${!isGuest ? 'border-b border-gray-50 dark:border-[#2D4050]/60' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.plan')}</span>
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-semibold ${isPro ? 'text-[#1B6B7B] dark:text-[#2D9DB3]' : 'text-gray-500 dark:text-[#8FA4B8]'}`}>
                      {isGuest ? t('settings.planGuest')
                        : isTrial ? t('settings.planTrial')
                        : isPro ? t('settings.planPro')
                        : t('settings.planStandard')}
                    </span>
                    {!isGuest && isPro && !isTrial && (
                      <button
                        onClick={handleManageSubscription}
                        disabled={stripeLoading}
                        className="text-xs text-gray-400 dark:text-[#5C7A8E] hover:text-gray-600 dark:hover:text-[#8FA4B8] hover:underline disabled:opacity-50"
                      >
                        {stripeLoading ? t('common.loading') : t('settings.manage')}
                      </button>
                    )}
                    {isGuest && (
                      <a
                        href="/login"
                        className="text-xs font-semibold bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white px-3 py-1.5 rounded-lg hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors"
                      >
                        {t('common.signInCreate')}
                      </a>
                    )}
                  </div>
                </div>
                {stripeError && (
                  <p className="mt-2 text-xs text-red-500 dark:text-red-400 text-end">
                    {t('common.somethingWrong')} {t('common.tryAgain')}
                  </p>
                )}
              </div>

              {/* Upgrade — used to be a small pill inline in the Plan row
                  above; now the full blurb + button, matching mobile's Account
                  card. Guest excluded (no account to attach a purchase to,
                  sign in first — the pill above already covers that case).
                  A trial counts as isPro but hasn't paid, so it still gets the
                  offer, same as mobile. */}
              {!isGuest && (!isPro || isTrial) && (
                <div className="px-5 py-4 border-b border-gray-50 dark:border-[#2D4050]/60">
                  <p className="text-xs text-gray-500 dark:text-[#8FA4B8] leading-relaxed mb-3">{t('settings.upgradeBlurb', { price: webProPrice(uiLanguage) })}</p>
                  <button
                    onClick={handleUpgrade}
                    disabled={stripeLoading}
                    className="w-full text-sm font-bold tracking-wide bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white py-3 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition-colors disabled:opacity-50"
                  >
                    {stripeLoading ? t('common.loading') : t('settings.upgradeCta', { price: webProPrice(uiLanguage) })}
                  </button>
                </div>
              )}

              {!isGuest && user && (
                <>
                  <NavRow label={t('settings.signInMethods')} sub={loginMethodNames(user, t)} onClick={() => openPage('login')} />
                  <NavRow label={t('moderation.blockedUsers')} onClick={() => openPage('blocked')} />
                </>
              )}
            </Section>

            {/* Same order as mobile (src/screens/SettingsScreen.js), 2026-12-21:
                Account → Reading → App → Help → About → Account actions. Mobile also has
                Daily Readings, Library Languages (downloads), Screen orientation
                and Rate; web has none of those features. Light/Dark stays
                here, not in Reader Appearance: it changes every screen, not the
                page (owner's call). */}

            <Section title={t('settings.sectionReading')}>
              <NavRow label={t('settings.readerAppearance')} sub={t('appearance.navHint')} onClick={() => openPage('appearance')} />
              {/* On mobile this sits in Daily Quotes & Reading Plan, a screen web lacks. */}
              {!isGuest && (
                <div className="px-5 pt-1 pb-4">
                  <Toggle
                    label={t('reminders.enableRecap')}
                    hint={aiRecap.enabled ? t('reminders.recapOnSub') : t('reminders.recapOffSub')}
                    value={aiRecap.enabled}
                    onChange={aiRecap.setEnabled}
                  />
                </div>
              )}
            </Section>

            <Section title={t('settings.sectionApp')}>
              <div className="px-5 py-4 border-b border-gray-50 dark:border-[#2D4050]/60">
                <div className="text-sm text-gray-700 dark:text-[#D2DCE8] mb-1">{t('appearance.appTheme')}</div>
                <p className="text-xs text-gray-400 dark:text-[#5C7A8E] mb-3">{t('settings.appThemeHint')}</p>
                <div role="radiogroup" className="flex gap-2">
                  {(['light', 'dark', 'system'] as ColorMode[]).map(m => (
                    <button
                      key={m}
                      role="radio"
                      aria-checked={colorMode === m}
                      onClick={() => handleColorModeChange(m)}
                      className={`flex-1 py-2 rounded-xl border text-sm font-medium transition-colors ${
                        colorMode === m
                          ? 'border-[#1B6B7B] dark:border-[#2D9DB3] bg-[#1B6B7B]/8 dark:bg-[#2D9DB3]/8 text-[#1B6B7B] dark:text-[#2D9DB3]'
                          : 'border-gray-200 dark:border-[#2D4050] text-gray-500 dark:text-[#8FA4B8] hover:border-gray-300 dark:hover:border-white/15'
                      }`}
                    >
                      {t(APPEARANCE_KEYS[m])}
                    </button>
                  ))}
                </div>
              </div>
              <ExpandRow
                label={t('settings.appLanguage')}
                value={APP_LANGUAGES.find(l => l.code === uiLanguage)?.label}
              >
                <p className="text-xs text-gray-400 dark:text-[#5C7A8E] mb-1">{t('settings.appLanguageHint')}</p>
                <div role="radiogroup" className="flex flex-col">
                  {APP_LANGUAGES.map(({ code, label }) => {
                    const active = uiLanguage === code;
                    return (
                      <button
                        key={code}
                        role="radio"
                        aria-checked={active}
                        onClick={() => setUiLanguage(code)}
                        className={`flex items-center justify-between gap-3 py-2.5 text-start text-sm transition-colors ${
                          active
                            ? 'text-[#1B6B7B] dark:text-[#2D9DB3] font-semibold'
                            : 'text-gray-600 dark:text-[#8FA4B8] hover:text-gray-900 dark:hover:text-[#D2DCE8]'
                        }`}
                      >
                        <span>{label}</span>
                        {active && (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                               stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                               strokeLinejoin="round" aria-hidden="true" className="shrink-0">
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              </ExpandRow>
            </Section>

            {/* Help */}
            <Section title={t('settings.help')}>
              <a
                href={FEATURE_VIDEO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={ROW}
              >
                <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.watchFeatureVideo')}</span>
                <span className="text-sm text-[#1B6B7B] dark:text-[#2D9DB3]">{t('settings.viewExternal')}</span>
              </a>
              <button onClick={() => setShowIntro(true)} className={`${ROW} w-full text-start`}>
                <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.replayOnboarding')}</span>
                <span className="text-sm text-[#1B6B7B] dark:text-[#2D9DB3]">{t('settings.view')}</span>
              </button>
              <a href={`mailto:${SUPPORT_EMAIL}`} className={`${ROW} border-b-0`}>
                <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.contactSupport')}</span>
                <span className="text-sm text-[#1B6B7B] dark:text-[#2D9DB3]">{SUPPORT_EMAIL}</span>
              </a>
            </Section>

            {/* About */}
            <Section title={t('settings.about')}>
              <div className="px-5 py-4 flex items-center justify-between border-b border-gray-50 dark:border-[#2D4050]/60">
                <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.version')}</span>
                <span className="text-sm text-gray-500 dark:text-[#8FA4B8]">{APP_VERSION}</span>
              </div>
              <a
                href={uiLanguage === 'en' ? '/privacy' : `/privacy?lang=${uiLanguage}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`${ROW} border-b-0`}
              >
                <span className="text-sm text-gray-700 dark:text-[#D2DCE8]">{t('settings.legal')}</span>
                <span className="text-sm text-[#1B6B7B] dark:text-[#2D9DB3]">{t('settings.viewExternal')}</span>
              </a>
            </Section>

            <div>
              <Section title={t('settings.accountActions')}>
                {user ? (
                  <button onClick={handleSignOut} className={`${ACTION_ROW} w-full`}>
                    {t('nav.signOut')}
                  </button>
                ) : (
                  <a href="/login" className={ACTION_ROW}>
                    {t('home.signInCreate')}
                  </a>
                )}
              </Section>
              {/* A card of its own under Log Out, as on mobile: the irreversible one stays last. */}
              {user && (
                <div className={`${CARD} mt-3`}>
                  <button
                    onClick={() => setConfirmingDelete(true)}
                    className="block w-full px-5 py-4 text-start text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-gray-50 dark:hover:bg-[#243040] transition-colors"
                  >
                    {t('settings.deleteAccount')}
                  </button>
                </div>
              )}
            </div>

          </div>
        )}
      </div>

      {confirmingDelete && (
        <DeleteAccountDialog onDelete={handleDeleteAccount} onClose={() => setConfirmingDelete(false)} />
      )}
      <Onboarding visible={showIntro} onClose={() => setShowIntro(false)} />
    </div>
  );
}
