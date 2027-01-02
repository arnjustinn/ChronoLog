import { useState } from 'react';
import { Clock, ShieldCheck, FileSpreadsheet, CalendarRange, ArrowRight } from 'lucide-react';
import { signInWithGoogle, signInWithGooglePopup } from '../lib/firebase';

export function AuthGate({ onOpenAdminPortal }: { onOpenAdminPortal?: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSignIn = async (mode: 'direct' | 'firebase-popup') => {
    setLoading(true);
    setError(null);
    try {
      if (mode === 'direct') {
        await signInWithGoogle();
      } else {
        await signInWithGooglePopup();
      }
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : '';
      let msg = 'Unable to complete sign-in. Please allow popups and try again.';
      if (rawMsg.includes('popup-closed-by-user')) {
        msg = 'Sign-in window was closed before completion. Please try again.';
      } else if (rawMsg.includes('popup-blocked')) {
        msg = 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.';
      } else if (rawMsg.includes('network-request-failed')) {
        msg = 'Network error while contacting Google authentication. Check your connection or firewall and try again.';
      } else if (rawMsg) {
        msg = `Sign-in failed: ${rawMsg}`;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 grid lg:grid-cols-12">
      <div className="lg:col-span-7 flex flex-col justify-between p-8 sm:p-14 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight">ChronoLog</span>
        </div>

        <div className="max-w-xl my-12 space-y-6">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
            Personal Attendance &amp; Payroll Cutoff Tracking
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Monitor daily time logs, overnight shift pairings, qualifying overtime, undertime,
            and semi-monthly payroll cutoffs from one unified workspace backed by PostgreSQL.
          </p>

          <div className="pt-4 grid sm:grid-cols-3 gap-6 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Smart Shift Processor
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Parses Excel, CSV, raw timestamps, and CFS portal logs with overnight shift detection.
              </p>
            </div>
            <div className="space-y-1.5">
              <CalendarRange className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cutoff Engine
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Splits logs into 1st–15th and 16th–end cutoffs with Excel and PDF report exports.
              </p>
            </div>
            <div className="space-y-1.5">
              <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Isolated Credentials
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Your tracker account stays strictly separate from AES-256 encrypted CFS portal credentials.
              </p>
            </div>
          </div>
        </div>

      </div>

      <div className="lg:col-span-5 flex items-center justify-center p-8 sm:p-14">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Sign in to your workspace
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              All attendance records, schedules, and cutoff summaries are private to your personal account.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => runSignIn('direct')}
              disabled={loading}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => runSignIn('firebase-popup')}
              disabled={loading}
              className="w-full text-center text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer disabled:opacity-60"
            >
              Having trouble? Try standard Firebase popup sign-in
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            <p>
              Your CFS portal login (<span className="font-mono">r2groupcfs.ph</span>) is configured
              separately inside the CFS Integration page after signing in.
            </p>
            {onOpenAdminPortal && (
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="text-teal-700 dark:text-teal-400 hover:underline underline-offset-2 font-medium cursor-pointer"
              >
                Administrator sign-in (/admin)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
