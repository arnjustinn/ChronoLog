import { useEffect, useState } from 'react';
import {
  ShieldCheck,
  PlugZap,
  Unplug,
  Download,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Lock,
} from 'lucide-react';
import { api, type CfsStatusData, type ImportHistoryItem } from '../lib/api';

interface CfsIntegrationViewProps {
  cfs: CfsStatusData;
  cfsEncryptionConfigured: boolean;
  onCfsUpdated: (cfs: CfsStatusData) => void;
  onGoToCfsProcessor: () => void;
}

export function CfsIntegrationView({
  cfs,
  cfsEncryptionConfigured,
  onCfsUpdated,
  onGoToCfsProcessor,
}: CfsIntegrationViewProps) {
  const [cfsUsername, setCfsUsername] = useState('');
  const [cfsPassword, setCfsPassword] = useState('');
  const [bioId, setBioId] = useState(cfs.bioId || '');

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [imports, setImports] = useState<ImportHistoryItem[]>([]);

  useEffect(() => {
    setBioId(cfs.bioId || '');
  }, [cfs.bioId]);

  const loadHistory = async () => {
    try {
      const res = await api.getImports();
      setImports(res.imports);
    } catch {
      // Ignore non-critical history error
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const handleSaveCredentials = async () => {
    setError(null);
    setNotice(null);
    if (!bioId.trim()) {
      setError('Bio ID is required.');
      return;
    }
    if (!cfs.connected && (!cfsUsername.trim() || !cfsPassword)) {
      setError('CFS Username, CFS Password, and Bio ID are required.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.saveCfsCredentials({
        cfsUsername: cfsUsername.trim(),
        cfsPassword,
        bioId: bioId.trim(),
      });
      onCfsUpdated(res.cfs);
      setCfsUsername('');
      setCfsPassword('');
      setNotice(
        'CFS credentials encrypted (AES-256-GCM) and saved on the server. Passwords are never returned to the browser.',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save CFS credentials.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestConnection = async () => {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const res = await api.testCfsConnection();
      onCfsUpdated(res.cfs);
      if (res.ok) {
        setNotice(res.message);
      } else {
        setError(res.message);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.disconnectCfs();
      onCfsUpdated(res.cfs);
      setBioId('');
      setCfsUsername('');
      setCfsPassword('');
      setConfirmDisconnect(false);
      setNotice('CFS account disconnected and encrypted credentials permanently removed.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect CFS account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            CFS Portal Integration
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Connect your separate <span className="font-mono">r2groupcfs.ph/attendance/inout</span>{' '}
            account to retrieve attendance Excel reports directly into the processor.
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToCfsProcessor}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium cursor-pointer whitespace-nowrap"
        >
          <span>Open Import from CFS</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-start gap-3 text-sm text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-start gap-3 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {!cfsEncryptionConfigured && (
        <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
          <strong>Encryption key notice:</strong> Set <span className="font-mono">CFS_ENCRYPTION_KEY</span>{' '}
          in your environment Secrets so stored CFS credentials remain decryptable across server restarts.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Credentials Form */}
        <section className="lg:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {cfs.connected ? 'Update CFS Account Credentials' : 'Connect CFS Account'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Stored separately from your ChronoLog account using server-side AES-256-GCM encryption.
              </p>
            </div>
            <Lock className="w-4 h-4 text-slate-400" />
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                CFS Username {cfs.connected && `(Saved: ${cfs.cfsUsernameHint})`}
              </span>
              <input
                type="text"
                value={cfsUsername}
                onChange={(e) => setCfsUsername(e.target.value)}
                autoComplete="off"
                placeholder={
                  cfs.connected ? 'Leave blank to keep existing CFS username' : 'Enter CFS username'
                }
                className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                CFS Password {cfs.connected && '(Encrypted on server · never displayed)'}
              </span>
              <input
                type="password"
                value={cfsPassword}
                onChange={(e) => setCfsPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={
                  cfs.connected ? 'Leave blank to keep existing password' : 'Enter CFS password'
                }
                className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Default Bio ID
              </span>
              <input
                type="text"
                value={bioId}
                onChange={(e) => setBioId(e.target.value)}
                placeholder="e.g., 1042"
                className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleSaveCredentials}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
            >
              {busy
                ? 'Saving...'
                : cfs.connected
                  ? 'Update Credentials'
                  : 'Save CFS Account'}
            </button>

            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing || !cfs.connected}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <PlugZap className="w-4 h-4" />
              <span>{testing ? 'Testing...' : 'Test Connection'}</span>
            </button>

            {cfs.connected && !confirmDisconnect && (
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
              >
                <Unplug className="w-4 h-4" />
                <span>Disconnect CFS Account</span>
              </button>
            )}

            {confirmDisconnect && (
              <div className="flex items-center gap-2 ml-auto">
                <span className="text-xs text-red-700 dark:text-red-400">Remove saved account?</span>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Connection Summary & Security Card */}
        <section className="lg:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Connection Status &amp; Safeguards
            </h3>
          </div>

          <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Portal Endpoint</dt>
              <dd className="font-mono text-xs text-slate-900 dark:text-slate-100">
                r2groupcfs.ph/attendance/inout
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Connection Status</dt>
              <dd
                className={`font-semibold text-xs capitalize ${
                  cfs.connectionStatus === 'connected'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : cfs.connectionStatus === 'failed'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                {cfs.connected ? cfs.connectionStatus : 'Disconnected'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Saved Bio ID</dt>
              <dd className="font-mono text-xs text-slate-900 dark:text-slate-100">
                {cfs.bioId || '—'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Last Successful Retrieval</dt>
              <dd className="font-mono text-xs text-slate-900 dark:text-slate-100">
                {cfs.lastRetrievalAt ? new Date(cfs.lastRetrievalAt).toLocaleString() : 'Never'}
              </dd>
            </div>
            <div className="py-2.5 flex items-start justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400 shrink-0">Last Retrieval Status</dt>
              <dd className="text-xs text-right text-slate-700 dark:text-slate-300">
                {cfs.lastRetrievalStatus || 'No retrieval attempted yet'}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-2 border-t border-slate-200 dark:border-slate-800">
            Retrieved CFS files are never auto-saved into attendance records. Every download opens in the Attendance Processor preview for review and confirmation first.
          </p>
        </section>
      </div>

      {/* Import & Retrieval History */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            CFS Retrieval &amp; File Import History
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Original downloaded and uploaded Excel workbooks are archived for audit reference.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-6">Date</th>
                <th className="py-3 px-4">Source</th>
                <th className="py-3 px-4">Bio ID / Range</th>
                <th className="py-3 px-4 text-right">Timestamps</th>
                <th className="py-3 px-4 text-right">Saved</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Reference File</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {imports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No CFS retrievals or file imports logged yet.
                  </td>
                </tr>
              ) : (
                imports.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-6 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-medium uppercase text-slate-800 dark:text-slate-200">
                      {item.source}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                      {item.bioId ? `Bio ${item.bioId}` : item.fileName || '—'}
                      {item.dateRangeStart && item.dateRangeEnd
                        ? ` · ${item.dateRangeStart} to ${item.dateRangeEnd}`
                        : ''}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {item.extractedTimestamps}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {item.savedRecords} / {item.processedRecords}
                    </td>
                    <td className="py-3 px-4 capitalize font-semibold text-slate-700 dark:text-slate-200">
                      {item.status}
                    </td>
                    <td className="py-3 px-6 text-right">
                      {item.hasFile ? (
                        <button
                          type="button"
                          onClick={() =>
                            api.downloadImportFile(item.id, item.fileName || `import_${item.id}.xlsx`)
                          }
                          className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-medium hover:underline cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
