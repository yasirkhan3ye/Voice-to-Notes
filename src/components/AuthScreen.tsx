import { useState, useRef, useEffect, type FormEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Mic, Mail, Phone, Lock, User as UserIcon, ArrowRight, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { auth, RecaptchaVerifier, ConfirmationResult } from '../firebase';

const BRAND_BARS = [16, 28, 42, 22, 54, 34, 46, 20, 38, 26, 48, 18];

export const AuthScreen = () => {
  const { login, signup, loginWithGoogle, loginWithPhone } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [method, setMethod] = useState<'email' | 'phone'>('email');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore cleanup errors
        }
        recaptchaRef.current = null;
      }
    };
  }, []);

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else {
        await signup(email.trim(), password, name.trim());
      }
    } catch (err: any) {
      setError(err?.message || 'Could not sign in. Please check your details.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = phone.trim();
    if (!/^\+[0-9]{6,15}$/.test(cleaned)) {
      setError('Use international format, e.g. +14155551234.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, 'recaptcha-container', {
          size: 'invisible',
        });
      }
      const result = await loginWithPhone(cleaned, recaptchaRef.current);
      setConfirmation(result);
    } catch (err: any) {
      setError(err?.message || 'Could not send verification code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!confirmation || !otp.trim()) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await confirmation.confirm(otp.trim());
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await loginWithGoogle();
    } catch (err: any) {
      setError(err?.message || 'Google sign-in failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8f7f4] dark:bg-[#202020] text-[#202020] dark:text-[#f8f7f4] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-3xl overflow-hidden border border-[#202020]/12 dark:border-[#f8f7f4]/12 bg-white dark:bg-[#282828]">
        {/* Left Charcoal Editorial Brand Panel */}
        <div className="md:col-span-5 bg-[#202020] text-[#f8f7f4] p-8 sm:p-10 flex flex-col justify-between gap-10">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-xl bg-[#c84b31] flex items-center justify-center shrink-0">
              <Mic className="size-5 text-[#f8f7f4]" />
            </div>
            <div>
              <p
                className="text-lg font-semibold tracking-tight leading-none"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Voice to Notes
              </p>
              <p className="text-[11px] text-[#f8f7f4]/55 mt-1">
                English · Urdu · Italian · Pashto
              </p>
            </div>
          </div>

          <div className="space-y-6">
            <h1
              className="text-3xl sm:text-[34px] font-semibold leading-[1.12] tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Speak once.
              <br />
              Filed neatly.
            </h1>
            <p className="text-sm text-[#f8f7f4]/68 leading-relaxed">
              Capture thoughts in your own language, preview cleaned text right away, and let smart categories organize everything automatically.
            </p>
          </div>

          {/* Acoustic Waveform Signature */}
          <div className="pt-4 border-t border-[#f8f7f4]/12 flex items-end justify-between gap-1.5 h-16" aria-hidden="true">
            {BRAND_BARS.map((height, idx) => (
              <motion.span
                key={idx}
                initial={{ scaleY: 0.4, opacity: 0.5 }}
                animate={{ scaleY: [0.45, 1, 0.55], opacity: [0.55, 1, 0.6] }}
                transition={{
                  repeat: Infinity,
                  duration: 2.2 + (idx % 3) * 0.45,
                  delay: idx * 0.08,
                  ease: 'easeInOut',
                }}
                style={{ height: `${height}px`, transformOrigin: 'bottom' }}
                className={`flex-1 rounded-full ${
                  idx === 4 || idx === 6 || idx === 10 ? 'bg-[#c84b31]' : 'bg-[#f8f7f4]/30'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="md:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
          <div className="flex items-center gap-6 border-b border-[#202020]/10 dark:border-[#f8f7f4]/10 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`pb-3 text-sm font-semibold border-b-2 transition-colors -mb-[1px] ${
                mode === 'login'
                  ? 'border-[#c84b31] text-[#202020] dark:text-[#f8f7f4]'
                  : 'border-transparent text-[#202020]/50 dark:text-[#f8f7f4]/50 hover:text-[#202020] dark:hover:text-[#f8f7f4]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setMethod('email');
                setConfirmation(null);
                setError(null);
              }}
              className={`pb-3 text-sm font-semibold border-b-2 transition-colors -mb-[1px] ${
                mode === 'signup'
                  ? 'border-[#c84b31] text-[#202020] dark:text-[#f8f7f4]'
                  : 'border-transparent text-[#202020]/50 dark:text-[#f8f7f4]/50 hover:text-[#202020] dark:hover:text-[#f8f7f4]'
              }`}
            >
              Create account
            </button>
          </div>

          {mode === 'login' && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#202020]/5 dark:bg-[#f8f7f4]/7 mb-6">
              <button
                type="button"
                onClick={() => {
                  setMethod('email');
                  setError(null);
                }}
                className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors min-h-[38px] ${
                  method === 'email'
                    ? 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020]'
                    : 'text-[#202020]/65 dark:text-[#f8f7f4]/65'
                }`}
              >
                <Mail className="size-3.5" />
                Email
              </button>
              <button
                type="button"
                onClick={() => {
                  setMethod('phone');
                  setConfirmation(null);
                  setError(null);
                }}
                className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors min-h-[38px] ${
                  method === 'phone'
                    ? 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020]'
                    : 'text-[#202020]/65 dark:text-[#f8f7f4]/65'
                }`}
              >
                <Phone className="size-3.5" />
                Phone
              </button>
            </div>
          )}

          <AnimatePresence mode="wait">
            {error && (
              <motion.div
                key="auth-error"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#c84b31]/10 border border-[#c84b31]/30 text-[#c84b31] text-xs font-medium"
              >
                {error}
              </motion.div>
            )}
          </AnimatePresence>

          {method === 'email' || mode === 'signup' ? (
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block text-xs font-medium text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-1.5">
                    Full name
                  </label>
                  <div className="relative">
                    <UserIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-[#202020]/40 dark:text-[#f8f7f4]/40" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      className="editorial-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-1.5">
                  Email address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-[#202020]/40 dark:text-[#f8f7f4]/40" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="editorial-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-[#202020]/40 dark:text-[#f8f7f4]/40" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="editorial-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-accent w-full rounded-xl py-3 text-sm font-semibold flex items-center justify-center gap-2 min-h-[46px] disabled:opacity-60"
              >
                {isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <>
                    <span>{mode === 'login' ? 'Sign in' : 'Create account'}</span>
                    <ArrowRight className="size-4" />
                  </>
                )}
              </button>
            </form>
          ) : confirmation ? (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-1.5">
                  Verification code sent to {phone}
                </label>
                <input
                  type="text"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="123456"
                  className="editorial-input w-full rounded-xl px-4 py-2.5 text-sm tracking-widest min-h-[44px]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                />
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-accent w-full rounded-xl py-3 text-sm font-semibold flex items-center justify-center gap-2 min-h-[46px] disabled:opacity-60"
              >
                {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : 'Verify and continue'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-1.5">
                  Phone number
                </label>
                <div className="relative">
                  <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-[#202020]/40 dark:text-[#f8f7f4]/40" />
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+14155551234"
                    className="editorial-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-accent w-full rounded-xl py-3 text-sm font-semibold flex items-center justify-center gap-2 min-h-[46px] disabled:opacity-60"
              >
                {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : 'Send code'}
              </button>
            </form>
          )}

          <div id="recaptcha-container" />

          <div className="flex items-center gap-3 my-6">
            <span className="h-px flex-1 bg-[#202020]/10 dark:bg-[#f8f7f4]/10" />
            <span className="text-[11px] text-[#202020]/45 dark:text-[#f8f7f4]/45">or</span>
            <span className="h-px flex-1 bg-[#202020]/10 dark:bg-[#f8f7f4]/10" />
          </div>

          <button
            type="button"
            onClick={handleGoogle}
            disabled={isSubmitting}
            className="w-full rounded-xl py-3 px-4 border border-[#202020]/15 dark:border-[#f8f7f4]/18 hover:border-[#202020]/35 dark:hover:border-[#f8f7f4]/35 text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors min-h-[46px] disabled:opacity-60"
          >
            <svg className="size-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.24-.92 2.29-1.97 2.99v2.48h3.18c1.86-1.71 2.93-4.24 2.93-7.24 0-.7-.06-1.37-.18-2.02l-.05-.13z"
              />
              <path
                fill="currentColor"
                opacity="0.7"
                d="M12.17 21c2.65 0 4.88-.88 6.5-2.38l-3.18-2.48c-.88.59-2 .94-3.32.94-2.55 0-4.72-1.72-5.49-4.04H3.4v2.56A9.82 9.82 0 0 0 12.17 21z"
              />
              <path
                fill="currentColor"
                opacity="0.5"
                d="M6.68 13.04a5.88 5.88 0 0 1 0-3.78V6.7H3.4a9.83 9.83 0 0 0 0 8.9l3.28-2.56z"
              />
              <path
                fill="currentColor"
                opacity="0.85"
                d="M12.17 6.92c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.04 3.96 14.82 3 12.17 3A9.82 9.82 0 0 0 3.4 6.7l3.28 2.56c.77-2.32 2.94-4.04 5.49-4.04z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>
        </div>
      </div>
    </div>
  );
};
