import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Minus,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  evaluateInBrowserShadowRealm,
  runBrowserShadowRealmProbe,
  type SandboxEvalResult,
} from './lib/browserProbe';
import type { CheckStatus, ProbeCheck, RealmGlobalSurface, RuntimeProbeReport } from './types/shadowRealm';

const IS_BROWSER_ONLY = import.meta.env.VITE_BROWSER_ONLY === 'true';

const GLOBAL_KEYS: Array<{ key: keyof RealmGlobalSurface; label: string }> = [
  { key: 'hasWindow', label: 'window' },
  { key: 'hasDocument', label: 'document' },
  { key: 'hasBun', label: 'Bun' },
  { key: 'hasProcess', label: 'process' },
  { key: 'hasConsole', label: 'console' },
  { key: 'hasFetch', label: 'fetch' },
  { key: 'hasCrypto', label: 'crypto' },
  { key: 'hasSetTimeout', label: 'setTimeout' },
];

const SANDBOX_PRESETS: Array<{ label: string; code: string }> = [
  { label: 'Arithmetic', code: '1 + 2 * 20' },
  { label: 'Host Globals', code: 'typeof window + " / " + typeof globalThis' },
  { label: 'Wrapped Function', code: '(x) => x * x' },
  { label: 'Object Leak Guard', code: '({ secret: true })' },
];

function StatusIndicator({ status }: { status: CheckStatus }) {
  if (status === 'pass') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
        <span>Pass</span>
      </span>
    );
  }
  if (status === 'fail') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <X className="w-3.5 h-3.5 text-red-600 shrink-0" aria-hidden="true" />
        <span>Fail</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 whitespace-nowrap">
      <Minus className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
      <span>Skipped</span>
    </span>
  );
}

function VerdictCard({
  title,
  subtitle,
  report,
  loading,
  onRerun,
  rerunLabel,
  hint,
}: {
  title: string;
  subtitle: string;
  report: RuntimeProbeReport | null;
  loading: boolean;
  onRerun: () => void;
  rerunLabel: string;
  hint?: string;
}) {
  const passedCount = report ? report.checks.filter((c) => c.status === 'pass').length : 0;
  const totalCount = report ? report.checks.length : 0;

  return (
    <section className="flex flex-col justify-between bg-white border border-zinc-200 rounded-lg p-6">
      <div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-zinc-500">{title}</h2>
            <p className="mt-1 text-xs text-zinc-500 truncate">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onRerun}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{rerunLabel}</span>
          </button>
        </div>

        <div className="mt-5">
          {loading && !report ? (
            <div className="space-y-2.5" aria-busy="true">
              <div className="h-7 w-40 bg-zinc-100 rounded" />
              <div className="h-4 w-64 bg-zinc-100 rounded" />
            </div>
          ) : report ? (
            <>
              <div className="flex items-center gap-2.5">
                {report.supported ? (
                  <Check className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <X className="w-5 h-5 text-red-600 shrink-0" aria-hidden="true" />
                )}
                <span
                  className={`text-xl font-semibold tracking-tight ${
                    report.supported ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {report.supported
                    ? report.partial
                      ? 'Partially Supported'
                      : 'Supported'
                    : 'Unsupported'}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600">
                <span className="font-medium text-zinc-900">
                  {report.runtimeName} {report.runtimeVersion}
                </span>
                <span aria-hidden="true">·</span>
                <span>{report.engine}</span>
                <span aria-hidden="true">·</span>
                <span>{report.platform}</span>
              </div>

              <p className="mt-3 text-sm text-zinc-600 leading-relaxed">
                {report.error ? `${report.summary} (${report.error})` : report.summary}
              </p>

              {hint && !report.supported && (
                <p className="mt-3 text-xs text-zinc-500 leading-relaxed border-t border-zinc-100 pt-3">
                  {hint}
                </p>
              )}
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-5 pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500 font-mono tabular-nums">
        <span>
          {report ? `${passedCount} / ${totalCount} checks passed` : 'Waiting for probe'}
        </span>
        <span>{report ? `${report.totalDurationMs.toFixed(2)} ms` : '—'}</span>
      </div>
    </section>
  );
}

export default function App() {
  const [bunReport, setBunReport] = useState<RuntimeProbeReport | null>(null);
  const [browserReport, setBrowserReport] = useState<RuntimeProbeReport | null>(null);
  const [bunLoading, setBunLoading] = useState<boolean>(!IS_BROWSER_ONLY);
  const [browserLoading, setBrowserLoading] = useState<boolean>(true);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const [sandboxCode, setSandboxCode] = useState<string>(SANDBOX_PRESETS[0].code);
  const [sandboxResult, setSandboxResult] = useState<SandboxEvalResult | null>(null);

  const runBunProbe = useCallback(async () => {
    setBunLoading(true);
    try {
      const response = await fetch('/api/probe-bun', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as RuntimeProbeReport;
      setBunReport(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBunReport({
        target: 'bun',
        runtimeName: 'Bun',
        runtimeVersion: 'Unavailable',
        engine: 'JavaScriptCore',
        platform: 'Server Host',
        supported: false,
        partial: false,
        summary: 'Failed to reach the server-side Bun diagnostic endpoint.',
        totalDurationMs: 0,
        probedAt: new Date().toISOString(),
        checks: [],
        globalSurface: null,
        error: message,
      });
    } finally {
      setBunLoading(false);
    }
  }, []);

  const runBrowserProbe = useCallback(async () => {
    setBrowserLoading(true);
    try {
      const data = await runBrowserShadowRealmProbe();
      setBrowserReport(data);
    } finally {
      setBrowserLoading(false);
    }
  }, []);

  const runAllProbes = useCallback(() => {
    if (!IS_BROWSER_ONLY) {
      void runBunProbe();
    }
    void runBrowserProbe();
  }, [runBunProbe, runBrowserProbe]);

  useEffect(() => {
    runAllProbes();
  }, [runAllProbes]);

  const handleCopyReport = async () => {
    const payload = JSON.stringify(
      IS_BROWSER_ONLY
        ? {
            generatedAt: new Date().toISOString(),
            mode: 'browser-only',
            browser: browserReport,
          }
        : {
            generatedAt: new Date().toISOString(),
            bun: bunReport,
            browser: browserReport,
          },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleRunSandbox = (e: React.FormEvent) => {
    e.preventDefault();
    setSandboxResult(evaluateInBrowserShadowRealm(sandboxCode));
  };

  const checkDefinitions = (browserReport?.checks.length ? browserReport.checks : bunReport?.checks) ?? [];
  const bunCheckById = new Map<string, ProbeCheck>(
    (bunReport?.checks ?? []).map((c) => [c.id, c])
  );
  const browserCheckById = new Map<string, ProbeCheck>(
    (browserReport?.checks ?? []).map((c) => [c.id, c])
  );

  return (
    <div className="min-h-screen bg-[#fafafa] text-zinc-950">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-zinc-200">
        <div className="max-w-5xl mx-auto px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#overview"
            className="text-base font-semibold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
          >
            ShadowRealm Probe
          </a>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-zinc-600">
            <a
              href="#overview"
              className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
            >
              Overview
            </a>
            <a
              href="#checks"
              className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
            >
              Checks
            </a>
            <a
              href="#globals"
              className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
            >
              Globals
            </a>
            <a
              href="#sandbox"
              className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
            >
              Sandbox
            </a>
          </nav>

          <button
            type="button"
            onClick={runAllProbes}
            disabled={bunLoading || browserLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${bunLoading || browserLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Run All Checks</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        <section id="overview" className="scroll-mt-20">
          <div className="mb-5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 text-balance">
              TC39 ShadowRealm Compatibility Check
            </h1>
            <p className="mt-1.5 text-sm text-zinc-600 max-w-2xl">
              {IS_BROWSER_ONLY
                ? 'Live feature detection and membrane isolation tests executed directly inside the browser loading this page.'
                : "Live feature detection and membrane isolation tests executed on the server's Bun runtime and directly inside the browser loading this page."}
            </p>
          </div>

          <div
            className={
              IS_BROWSER_ONLY
                ? 'grid grid-cols-1 gap-6'
                : 'grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch'
            }
          >
            {!IS_BROWSER_ONLY && (
              <VerdictCard
                title="Server Runtime"
                subtitle="Executed via server /api/probe-bun subprocess"
                report={bunReport}
                loading={bunLoading}
                onRerun={() => void runBunProbe()}
                rerunLabel="Re-run Bun"
              />
            )}
            <VerdictCard
              title="Client Browser"
              subtitle="Executed locally in this browser tab"
              report={browserReport}
              loading={browserLoading}
              onRerun={() => void runBrowserProbe()}
              rerunLabel="Re-run Browser"
              hint="Browser note: Chrome requires --js-flags=&quot;--harmony-shadow-realm&quot;, Firefox uses about:config javascript.options.experimental.shadow_realms, and Safari Technical Preview includes experimental WebKit support."
            />
          </div>
        </section>

        <section id="checks" className="scroll-mt-20">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-950">Conformance Matrix</h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Click any check row to inspect evaluated expressions and captured runtime outputs.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyReport()}
              disabled={!bunReport && !browserReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied JSON' : 'Copy JSON Report'}</span>
            </button>
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                    <th className={`py-2.5 px-4 ${IS_BROWSER_ONLY ? 'w-[60%]' : 'w-[38%]'}`}>
                      Check
                    </th>
                    {!IS_BROWSER_ONLY && (
                      <>
                        <th className="py-2.5 px-4 w-[21%]">Bun (Server)</th>
                        <th className="py-2.5 px-4 w-[10%] text-right">Time</th>
                      </>
                    )}
                    <th className={`py-2.5 px-4 ${IS_BROWSER_ONLY ? 'w-[28%]' : 'w-[21%]'}`}>
                      Browser (Client)
                    </th>
                    <th
                      className={`py-2.5 px-4 ${IS_BROWSER_ONLY ? 'w-[12%]' : 'w-[10%]'} text-right`}
                    >
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-sm">
                  {checkDefinitions.length === 0 ? (
                    <tr>
                      <td
                        colSpan={IS_BROWSER_ONLY ? 3 : 5}
                        className="py-8 px-4 text-center text-xs text-zinc-500"
                      >
                        Running diagnostic checks...
                      </td>
                    </tr>
                  ) : (
                    checkDefinitions.map((def) => {
                      const bunCheck = bunCheckById.get(def.id);
                      const browserCheck = browserCheckById.get(def.id);
                      const isOpen = expandedRow === def.id;

                      return (
                        <FragmentRow
                          key={def.id}
                          def={def}
                          bunCheck={bunCheck}
                          browserCheck={browserCheck}
                          browserOnly={IS_BROWSER_ONLY}
                          isOpen={isOpen}
                          onToggle={() => setExpandedRow(isOpen ? null : def.id)}
                        />
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="globals" className="scroll-mt-20">
          <div className="mb-3">
            <h2 className="text-base font-semibold text-zinc-950">Realm Global Surface</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Host bindings visible inside a freshly instantiated ShadowRealm&apos;s globalThis.
            </p>
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                    <th className="py-2.5 px-4">Global Identifier</th>
                    {!IS_BROWSER_ONLY && <th className="py-2.5 px-4">Bun ShadowRealm</th>}
                    <th className="py-2.5 px-4">Browser ShadowRealm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-xs">
                  {GLOBAL_KEYS.map(({ key, label }) => {
                    const bunVal = bunReport?.globalSurface ? bunReport.globalSurface[key] : null;
                    const browserVal = browserReport?.globalSurface
                      ? browserReport.globalSurface[key]
                      : null;

                    return (
                      <tr key={key} className="h-10 hover:bg-zinc-50/60 transition-colors">
                        <td className="px-4 font-mono text-zinc-900">{label}</td>
                        {!IS_BROWSER_ONLY && (
                          <td className="px-4">
                            <GlobalPresenceText value={bunVal} />
                          </td>
                        )}
                        <td className="px-4">
                          <GlobalPresenceText value={browserVal} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="sandbox" className="scroll-mt-20">
          <div className="mb-3">
            <h2 className="text-base font-semibold text-zinc-950">Client Browser Sandbox</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Evaluate an expression directly inside{' '}
              <code className="font-mono text-zinc-700">new ShadowRealm().evaluate(...)</code> in
              this browser tab.
            </p>
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg p-5">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-xs text-zinc-500 mr-1">Presets:</span>
              {SANDBOX_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setSandboxCode(preset.code);
                    setSandboxResult(evaluateInBrowserShadowRealm(preset.code));
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-zinc-700 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleRunSandbox} className="flex flex-col sm:flex-row gap-3">
              <label htmlFor="sandbox-input" className="sr-only">
                JavaScript expression to evaluate in browser ShadowRealm
              </label>
              <input
                id="sandbox-input"
                type="text"
                value={sandboxCode}
                onChange={(e) => setSandboxCode(e.target.value)}
                spellCheck={false}
                className="flex-1 min-w-0 px-3.5 py-2 text-sm font-mono text-zinc-900 bg-zinc-50 border border-zinc-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-600"
                placeholder="1 + 2"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Evaluate in Browser Realm</span>
              </button>
            </form>

            {sandboxResult && (
              <div className="mt-4 pt-4 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 min-w-0">
                  {sandboxResult.ok ? (
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <X className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <span
                      className={`font-mono break-all ${
                        sandboxResult.ok ? 'text-zinc-900' : 'text-red-700'
                      }`}
                    >
                      {sandboxResult.output}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-zinc-500 font-mono tabular-nums shrink-0">
                  <span>type: {sandboxResult.valueType}</span>
                  <span aria-hidden="true">·</span>
                  <span>{sandboxResult.durationMs.toFixed(2)} ms</span>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function GlobalPresenceText({ value }: { value: boolean | null }) {
  if (value === null) {
    return <span className="text-zinc-400">Unavailable</span>;
  }
  return value ? (
    <span className="font-mono text-zinc-900">Exposed (defined)</span>
  ) : (
    <span className="font-mono text-zinc-500">Withheld (undefined)</span>
  );
}

function FragmentRow({
  def,
  bunCheck,
  browserCheck,
  browserOnly,
  isOpen,
  onToggle,
}: {
  def: ProbeCheck;
  bunCheck?: ProbeCheck;
  browserCheck?: ProbeCheck;
  browserOnly: boolean;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        onClick={onToggle}
        className="h-11 hover:bg-zinc-50/80 transition-colors cursor-pointer"
      >
        <td className="px-4 py-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            aria-expanded={isOpen}
            className="flex items-center gap-2 text-left font-medium text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
            )}
            <span>{def.label}</span>
          </button>
        </td>
        {!browserOnly && (
          <>
            <td className="px-4 py-2.5">
              {bunCheck ? (
                <StatusIndicator status={bunCheck.status} />
              ) : (
                <span className="text-xs text-zinc-400">Pending</span>
              )}
            </td>
            <td className="px-4 py-2.5 text-right text-xs font-mono tabular-nums text-zinc-500">
              {bunCheck ? `${bunCheck.durationMs.toFixed(2)} ms` : '—'}
            </td>
          </>
        )}
        <td className="px-4 py-2.5">
          {browserCheck ? (
            <StatusIndicator status={browserCheck.status} />
          ) : (
            <span className="text-xs text-zinc-400">Pending</span>
          )}
        </td>
        <td className="px-4 py-2.5 text-right text-xs font-mono tabular-nums text-zinc-500">
          {browserCheck ? `${browserCheck.durationMs.toFixed(2)} ms` : '—'}
        </td>
      </tr>
      {isOpen && (
        <tr className="bg-zinc-50/70">
          <td colSpan={browserOnly ? 3 : 5} className="px-4 py-3 text-xs">
            <div className="pl-5 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-600">
                <span>
                  Expression: <code className="font-mono text-zinc-900">{def.expression}</code>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Expected: <code className="font-mono text-zinc-900">{def.expected}</code>
                </span>
              </div>
              <div
                className={`grid grid-cols-1 ${browserOnly ? '' : 'md:grid-cols-2'} gap-3 pt-1`}
              >
                {!browserOnly && (
                  <div>
                    <span className="font-medium text-zinc-500">Bun output: </span>
                    <span className="font-mono text-zinc-800 break-words">
                      {bunCheck?.detail ?? 'Pending'}
                    </span>
                  </div>
                )}
                <div>
                  <span className="font-medium text-zinc-500">Browser output: </span>
                  <span className="font-mono text-zinc-800 break-words">
                    {browserCheck?.detail ?? 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
