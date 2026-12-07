'use client';

import { useState, useRef, useEffect, Suspense } from 'react';
import { AppleLogo, GoogleLogo, DiscordLogo } from '@/components/SocialLogos';
import { createClient } from '@/lib/supabase/client';
import { useRouter, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { useTranslation } from '@/contexts/LanguageProvider';
import { containsObjectionable } from '@/lib/moderation';

// 'choose' = the 3-button landing screen (Sign in / Sign up / Guest access, no
// fields). 'signin' / 'signup' expand into the matching form, each ending in
// the same Apple/Google row — those two do the exact same thing regardless of
// which panel they're tapped from (OAuth doesn't distinguish signing in from
// signing up). Mirrors the mobile LoginScreen redesign.
function LoginPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get('redirect') ?? '/';
  const supabase = createClient();
  const { t } = useTranslation();

  const [screenMode, setScreenMode] = useState<'choose' | 'signin' | 'signup'>('choose');
  const isSignUp = screenMode === 'signup';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<null | 'checking' | 'available' | 'taken' | 'invalid'>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState<null | 'google' | 'apple' | 'discord'>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // When set, a 6-digit code panel replaces the form.
  const [verify, setVerify] = useState<{ email: string; mode: 'signup' | 'recovery' } | null>(null);
  const [code, setCode] = useState('');
  const [codeCooldown, setCodeCooldown] = useState(0);

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const id = setTimeout(() => setCodeCooldown(s => s - 1), 1000);
    return () => clearTimeout(id);
  }, [codeCooldown]);

  useEffect(() => {
    if (!isSignUp) return;
    const raw = username.toLowerCase().trim();
    if (!raw) { setUsernameStatus(null); return; }
    if (!/^[a-z0-9_]{3,20}$/.test(raw)) { setUsernameStatus('invalid'); return; }
    setUsernameStatus('checking');
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const { data } = await supabase.from('profiles').select('id').eq('username', raw).maybeSingle();
      setUsernameStatus(data ? 'taken' : 'available');
    }, 400);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [username, isSignUp]);

  async function handleForgot() {
    setError('');
    if (!email) { setError(t('auth.enterEmailBody')); return; }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      if (error) throw error;
      setForgotMode(false);
      setVerify({ email, mode: 'recovery' });
      setCode(''); setCodeCooldown(60);
    } catch (err: any) {
      setError(err.message ?? t('common.somethingWrong'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyCode() {
    setError('');
    const clean = code.replace(/\D/g, '');
    if (clean.length < 6) { setError(t('auth.codeIncorrect')); return; }
    setLoading(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: verify!.email,
        token: clean,
        type: verify!.mode === 'signup' ? 'signup' : 'recovery',
      });
      if (error) {
        setError(/rate|too many|429/i.test(error.message ?? '') ? t('auth.tooManyAttempts') : t('auth.codeIncorrect'));
        return;
      }
      if (verify!.mode === 'recovery') { router.push('/auth/reset'); router.refresh(); }
      else { router.push(redirectTo); router.refresh(); }
    } catch (err: any) {
      setError(err.message ?? t('common.somethingWrong'));
    } finally {
      setLoading(false);
    }
  }

  async function handleResendCode() {
    if (codeCooldown > 0 || !verify) return;
    setError(''); setSuccess('');
    const { error } = verify.mode === 'recovery'
      ? await supabase.auth.resetPasswordForEmail(verify.email)
      : await supabase.auth.resend({ type: 'signup', email: verify.email });
    if (error) {
      setError(/rate|too many|429/i.test(error.message ?? '') ? t('auth.tooManyAttempts') : t('auth.codeIncorrect'));
      return;
    }
    setSuccess(t('auth.codeResent'));
    setCodeCooldown(60);
  }

  async function handleSubmit() {
    setError('');
    if (!email || !password) { setError(t('auth.missingFieldsBody')); return; }

    if (isSignUp) {
      const raw = username.toLowerCase().trim();
      if (!raw || !/^[a-z0-9_]{3,20}$/.test(raw)) {
        setError(t('auth.invalidUsernameBody'));
        return;
      }
      if (usernameStatus === 'taken')     { setError(t('auth.usernameAlreadyTaken')); return; }
      if (usernameStatus !== 'available') { setError(t('auth.checkUsernameBody')); return; }
    }

    setLoading(true);
    try {
      if (!isSignUp) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          if (/email not confirmed/i.test(error.message ?? '')) {
            await supabase.auth.resend({ type: 'signup', email });
            setVerify({ email, mode: 'signup' });
            setCode(''); setCodeCooldown(60);
            return;
          }
          throw error;
        }
        router.push(redirectTo);
        router.refresh();
      } else {
        // A word Discover does not allow (Apple 1.2) in the username or name.
        if (await containsObjectionable(username.toLowerCase().trim(), fullName)) {
          throw new Error(t('moderation.objectionable'));
        }
        const { data: signUpData, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName || email, username: username.toLowerCase().trim() } },
        });
        if (error) throw error;
        // Email already registered (often via Google/Apple): Supabase answers
        // with a stand-in user that has no identities and sends NO email, so
        // waiting for a code would wait forever. Send them to Log In instead.
        if (signUpData?.user && (signUpData.user.identities?.length ?? 0) === 0) {
          setScreenMode('signin');
          setError(`${t('auth.emailExists')}. ${t('auth.emailExistsBody')}`);
          return;
        }
        // Create profiles row immediately so Settings screen shows the right info on first login
        if (signUpData?.user?.id) {
          supabase.from('profiles').insert({
            id:         signUpData.user.id,
            username:   username.toLowerCase().trim(),
            full_name:  fullName || email,
          }).then(() => {}); // best-effort; doesn't block the signup flow
        }
        setVerify({ email, mode: 'signup' });
        setCode(''); setCodeCooldown(60);
      }
    } catch (err: any) {
      setError(err.message ?? t('common.somethingWrong'));
    } finally {
      setLoading(false);
    }
  }

  // Web has no App Store native-button requirement, so Google and Apple both
  // go through the same generic browser-redirect OAuth flow — the provider's
  // own page, then back to /auth/callback, which already does
  // exchangeCodeForSession for the email-confirmation link case too. `next`
  // carries the post-login destination through that round trip; the callback
  // route also checks profiles.username_confirmed and detours to
  // /auth/choose-username first when it's false (fresh Google/Apple signups
  // only — email signup already collects a real username in this form).
  async function handleSocial(provider: 'google' | 'apple' | 'discord') {
    setError('');
    setSocialLoading(provider);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTo)}` },
    });
    if (error) {
      setError(error.message);
      setSocialLoading(null);
    }
    // On success the browser navigates away — no further state update needed.
  }

  const SocialButtons = (
    <>
      <div className="flex items-center gap-3 my-1">
        <div className="flex-1 h-px bg-white/10" />
        <span className="text-xs text-gray-600 dark:text-[#8FA4B8]">{t('auth.orContinueWith')}</span>
        <div className="flex-1 h-px bg-white/10" />
      </div>
      <button
        onClick={() => handleSocial('apple')}
        disabled={socialLoading !== null}
        className="w-full flex items-center justify-center gap-2.5 bg-black text-white font-semibold py-3.5 rounded-xl hover:bg-black/85 transition disabled:opacity-50"
      >
        {socialLoading === 'apple' ? t('common.pleaseWait') : (<><AppleLogo />{t('auth.continueWithApple')}</>)}
      </button>
      <button
        onClick={() => handleSocial('google')}
        disabled={socialLoading !== null}
        className="w-full flex items-center justify-center gap-2.5 bg-white text-gray-900 font-semibold py-3.5 rounded-xl border border-white/15 hover:bg-white/90 transition disabled:opacity-50"
      >
        {socialLoading === 'google' ? t('common.pleaseWait') : (<><GoogleLogo />{t('auth.continueWithGoogle')}</>)}
      </button>
      <button
        onClick={() => handleSocial('discord')}
        disabled={socialLoading !== null}
        className="w-full flex items-center justify-center gap-2.5 bg-[#5865F2] text-white font-semibold py-3.5 rounded-xl hover:bg-[#4752C4] transition disabled:opacity-50"
      >
        {socialLoading === 'discord' ? t('common.pleaseWait') : (<><DiscordLogo />{t('auth.continueWithDiscord')}</>)}
      </button>
    </>
  );

  return (
    <div className="min-h-screen bg-[#0F1923] flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="flex justify-center mb-4">
            <Image src="/immerse-icon.png" alt="Immerse" width={72} height={72} className="rounded-2xl" />
          </div>
          <h1 className="text-3xl font-bold text-white tracking-tight">Immerse</h1>
          <p className="text-sm text-gray-400 dark:text-[#5C7A8E] mt-2">{t('auth.tagline')}</p>
        </div>

        {verify ? (
          <div className="space-y-3">
            <p className="text-white font-semibold text-lg text-center">{t('auth.enterCode')}</p>
            <p className="text-gray-400 dark:text-[#5C7A8E] text-sm text-center">{t('auth.enterCodeBody', { email: verify.email })}</p>
            <input
              inputMode="numeric"
              maxLength={6}
              placeholder={t('auth.codePlaceholder')}
              value={code}
              onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={e => { if (e.key === 'Enter') handleVerifyCode(); }}
              autoFocus
              className="w-full bg-white/10 text-white text-center text-2xl tracking-[0.5em] placeholder-gray-500 rounded-xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3]"
            />
            {error && <p className="text-red-400 text-sm">{error}</p>}
            {success && <p className="text-green-400 text-sm">{success}</p>}
            <button
              onClick={handleVerifyCode}
              disabled={loading}
              className="w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3.5 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition disabled:opacity-50"
            >
              {loading ? t('auth.verifying') : t('auth.verify')}
            </button>
            <button
              onClick={handleResendCode}
              disabled={codeCooldown > 0}
              className="w-full text-center text-[#1B6B7B] dark:text-[#2D9DB3] text-sm py-1 hover:underline disabled:opacity-50 disabled:no-underline"
            >
              {codeCooldown > 0 ? t('auth.resendCodeIn', { seconds: codeCooldown }) : t('auth.resendCode')}
            </button>
            <button
              onClick={() => { setVerify(null); setCode(''); setError(''); setSuccess(''); setScreenMode('choose'); }}
              className="w-full text-center text-gray-400 dark:text-[#5C7A8E] text-sm py-2 hover:text-white transition"
            >
              {t('auth.wrongEmailBack')}
            </button>
          </div>
        ) : forgotMode ? (
          <div className="space-y-3">
            <p className="text-gray-400 dark:text-[#5C7A8E] text-sm leading-relaxed text-center mb-1">
              {t('auth.forgotBlurb')}
            </p>
            <input
              type="email"
              placeholder={t('auth.emailPlaceholder')}
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleForgot(); }}
              autoFocus
              className="w-full bg-white/10 text-white placeholder-gray-500 rounded-xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3]"
            />

            {error && <p className="text-red-400 text-sm">{error}</p>}

            <button
              onClick={handleForgot}
              disabled={loading}
              className="w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3.5 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition disabled:opacity-50"
            >
              {loading ? t('common.pleaseWait') : t('auth.sendResetLink')}
            </button>

            <button
              onClick={() => { setForgotMode(false); setError(''); }}
              className="w-full text-center text-gray-400 dark:text-[#5C7A8E] text-sm py-2 hover:text-white transition"
            >
              {t('auth.backToSignIn')}
            </button>
          </div>
        ) : screenMode === 'choose' ? (
          <div className="space-y-3">
            <button
              onClick={() => setScreenMode('signin')}
              className="w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3.5 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition"
            >
              {t('auth.signIn')}
            </button>
            <button
              onClick={() => setScreenMode('signup')}
              className="w-full border border-[#1B6B7B] dark:border-[#2D9DB3] text-[#1B6B7B] dark:text-[#2D9DB3] font-semibold py-3.5 rounded-xl hover:bg-[#1B6B7B]/10 dark:hover:bg-[#2D9DB3]/10 transition"
            >
              {t('auth.signUp')}
            </button>
            <a
              href="/"
              className="block w-full text-center text-white/70 font-medium py-3 hover:text-white transition"
            >
              {t('auth.guestAccess')}
            </a>
          </div>
        ) : (
          <div className="space-y-3">
            <button
              onClick={() => { setScreenMode('choose'); setError(''); }}
              className="flex items-center gap-1 text-gray-400 dark:text-[#5C7A8E] text-sm hover:text-white transition mb-1"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
              {t('common.back')}
            </button>

            {/* Sign-up only fields */}
            {isSignUp && (
              <>
                <div className="relative">
                  <input
                    type="text"
                    placeholder={t('auth.usernamePlaceholder')}
                    value={username}
                    onChange={e => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className={`w-full bg-white/10 text-white placeholder-gray-500 rounded-xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3] ${
                      usernameStatus === 'taken'     ? 'ring-2 ring-red-500'   :
                      usernameStatus === 'available' ? 'ring-2 ring-green-500' : ''
                    }`}
                  />
                  {usernameStatus && (
                    <span className={`absolute end-4 top-1/2 -translate-y-1/2 text-xs font-medium ${
                      usernameStatus === 'available' ? 'text-green-400' :
                      usernameStatus === 'taken'     ? 'text-red-400'   :
                      usernameStatus === 'invalid'   ? 'text-red-400'   : 'text-gray-400 dark:text-[#5C7A8E]'
                    }`}>
                      {usernameStatus === 'checking'  ? '…'                          :
                       usernameStatus === 'available' ? t('auth.usernameAvailable')  :
                       usernameStatus === 'taken'     ? t('auth.usernameTakenShort') : t('auth.usernameHint')}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  placeholder={t('auth.fullNamePlaceholder')}
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  className="w-full bg-white/10 text-white placeholder-gray-500 rounded-xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3]"
                />
              </>
            )}

            <input
              type="email"
              placeholder={t('auth.emailPlaceholder')}
              value={email}
              onChange={e => setEmail(e.target.value)}
              className="w-full bg-white/10 text-white placeholder-gray-500 rounded-xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3]"
            />
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder={isSignUp ? t('auth.createPasswordPlaceholder') : t('auth.passwordPlaceholder')}
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                className="w-full bg-white/10 text-white placeholder-gray-500 rounded-xl px-4 pe-11 py-3.5 outline-none focus:ring-2 focus:ring-[#1B6B7B] dark:focus:ring-[#2D9DB3]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                className="absolute end-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-[#8FA4B8] hover:text-gray-300 dark:hover:text-[#4A6478] transition"
                tabIndex={-1}
              >
                {showPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                    <line x1="1" y1="1" x2="23" y2="23"/>
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                    <circle cx="12" cy="12" r="3"/>
                  </svg>
                )}
              </button>
            </div>

            {error && <p className="text-red-400 text-sm">{error}</p>}

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="w-full bg-[#1B6B7B] dark:bg-[#2D9DB3] text-white font-semibold py-3.5 rounded-xl hover:bg-[#155a68] dark:hover:bg-[#2589A0] transition disabled:opacity-50"
            >
              {loading ? t('common.pleaseWait') : isSignUp ? t('auth.createAccount') : t('auth.signIn')}
            </button>

            {!isSignUp && (
              <button
                onClick={() => { setForgotMode(true); setError(''); }}
                className="w-full text-center text-[#1B6B7B] dark:text-[#2D9DB3] text-sm py-1 hover:underline"
              >
                {t('auth.forgotPassword')}
              </button>
            )}

            {SocialButtons}
          </div>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginPageInner />
    </Suspense>
  );
}
