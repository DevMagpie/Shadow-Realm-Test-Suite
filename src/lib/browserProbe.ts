import type { ProbeCheck, RealmGlobalSurface, RuntimeProbeReport } from '../types/shadowRealm';

interface ShadowRealmLike {
  evaluate: (sourceText: string) => unknown;
  importValue: (specifier: string, exportName: string) => Promise<unknown>;
}

type ShadowRealmConstructor = new () => ShadowRealmLike;

function getShadowRealmCtor(): ShadowRealmConstructor | undefined {
  return (globalThis as unknown as { ShadowRealm?: ShadowRealmConstructor }).ShadowRealm;
}

function detectBrowserRuntime(): { name: string; version: string; engine: string; platform: string } {
  const ua = navigator.userAgent;
  let name = 'Browser';
  let version = 'Unknown';
  let engine = 'Unknown';

  if (/Edg\/([\d.]+)/.test(ua)) {
    name = 'Microsoft Edge';
    version = ua.match(/Edg\/([\d.]+)/)?.[1] ?? 'Unknown';
    engine = 'Blink / V8';
  } else if (/Chrome\/([\d.]+)/.test(ua) && !/Chromium/.test(ua)) {
    name = 'Google Chrome';
    version = ua.match(/Chrome\/([\d.]+)/)?.[1] ?? 'Unknown';
    engine = 'Blink / V8';
  } else if (/Firefox\/([\d.]+)/.test(ua)) {
    name = 'Mozilla Firefox';
    version = ua.match(/Firefox\/([\d.]+)/)?.[1] ?? 'Unknown';
    engine = 'Gecko / SpiderMonkey';
  } else if (/Version\/([\d.]+).*Safari/.test(ua)) {
    name = 'Safari';
    version = ua.match(/Version\/([\d.]+)/)?.[1] ?? 'Unknown';
    engine = 'WebKit / JavaScriptCore';
  } else if (/Safari\/([\d.]+)/.test(ua)) {
    name = 'Safari';
    version = ua.match(/Safari\/([\d.]+)/)?.[1] ?? 'Unknown';
    engine = 'WebKit / JavaScriptCore';
  }

  const navPlatform =
    (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    'Web';

  return { name, version, engine, platform: navPlatform };
}

export async function runBrowserShadowRealmProbe(): Promise<RuntimeProbeReport> {
  const startedAt = performance.now();
  const runtime = detectBrowserRuntime();
  const checks: ProbeCheck[] = [];

  const runSyncCheck = (
    id: string,
    label: string,
    expression: string,
    expected: string,
    fn: () => string
  ): boolean => {
    const t0 = performance.now();
    try {
      const detail = fn();
      checks.push({
        id,
        label,
        expression,
        expected,
        status: 'pass',
        detail,
        durationMs: Number((performance.now() - t0).toFixed(3)),
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      checks.push({
        id,
        label,
        expression,
        expected,
        status: 'fail',
        detail: message,
        durationMs: Number((performance.now() - t0).toFixed(3)),
      });
      return false;
    }
  };

  const skipCheck = (
    id: string,
    label: string,
    expression: string,
    expected: string,
    reason: string
  ) => {
    checks.push({
      id,
      label,
      expression,
      expected,
      status: 'skipped',
      detail: reason,
      durationMs: 0,
    });
  };

  const ShadowRealmCtor = getShadowRealmCtor();
  const hasConstructor = runSyncCheck(
    'constructor',
    'Global Constructor',
    "typeof ShadowRealm === 'function'",
    "'function'",
    () => {
      const t = typeof ShadowRealmCtor;
      if (t !== 'function') {
        throw new Error(`Expected function, received ${t}`);
      }
      return "typeof ShadowRealm === 'function'";
    }
  );

  let realm: ShadowRealmLike | null = null;
  let instantiated = false;
  if (hasConstructor && ShadowRealmCtor) {
    const t0 = performance.now();
    try {
      const instance = new ShadowRealmCtor();
      realm = instance;
      instantiated = true;
      checks.push({
        id: 'instantiate',
        label: 'Realm Instantiation',
        expression: 'new ShadowRealm()',
        expected: 'ShadowRealm instance',
        status: 'pass',
        detail: `Constructed ${Object.prototype.toString.call(instance)}`,
        durationMs: Number((performance.now() - t0).toFixed(3)),
      });
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      checks.push({
        id: 'instantiate',
        label: 'Realm Instantiation',
        expression: 'new ShadowRealm()',
        expected: 'ShadowRealm instance',
        status: 'fail',
        detail: message,
        durationMs: Number((performance.now() - t0).toFixed(3)),
      });
    }
  } else {
    skipCheck(
      'instantiate',
      'Realm Instantiation',
      'new ShadowRealm()',
      'ShadowRealm instance',
      'Skipped because ShadowRealm constructor is unavailable'
    );
  }

  if (instantiated && realm !== null) {
    const activeRealm: ShadowRealmLike = realm;

    runSyncCheck(
      'evaluate',
      'Synchronous Evaluate',
      "realm.evaluate('1 + 2')",
      '3',
      () => {
        const value = activeRealm.evaluate('1 + 2');
        if (value !== 3) {
          throw new Error(`Expected 3, received ${String(value)}`);
        }
        return `Returned primitive number: ${value}`;
      }
    );

    runSyncCheck(
      'wrapped-fn',
      'Callable Membrane',
      "realm.evaluate('(a, b) => a * b')(6, 7)",
      '42 (WrappedFunction)',
      () => {
        const fn = activeRealm.evaluate('(a, b) => a * b');
        if (typeof fn !== 'function') {
          throw new Error(`Expected wrapped function, received ${typeof fn}`);
        }
        const product = (fn as (a: number, b: number) => unknown)(6, 7);
        if (product !== 42) {
          throw new Error(`Expected 42, received ${String(product)}`);
        }
        return `WrappedFunction invoked across boundary: 6 * 7 = ${product}`;
      }
    );

    runSyncCheck(
      'boundary-guard',
      'Non-Primitive Guard',
      "realm.evaluate('({ leaked: true })')",
      'Throws TypeError',
      () => {
        try {
          activeRealm.evaluate('({ leaked: true })');
        } catch (err) {
          if (err instanceof Error && err.name === 'TypeError') {
            return `Blocked object return with ${err.name}: ${err.message}`;
          }
          throw err;
        }
        throw new Error('Object reference crossed boundary without TypeError');
      }
    );

    runSyncCheck(
      'global-isolation',
      'Global & Intrinsic Isolation',
      "realm.evaluate('globalThis.__sr = 1; Array.prototype.__sr = 1;')",
      'Host globals & prototypes untouched',
      () => {
        activeRealm.evaluate('globalThis.__sr_probe = 999; Array.prototype.__sr_pollute = true;');
        const hostGlobalPolluted = Object.prototype.hasOwnProperty.call(globalThis, '__sr_probe');
        const hostProtoPolluted = Object.prototype.hasOwnProperty.call(Array.prototype, '__sr_pollute');
        const realmVal = activeRealm.evaluate('globalThis.__sr_probe');
        if (hostGlobalPolluted || hostProtoPolluted) {
          throw new Error('Realm mutation leaked to host intrinsics');
        }
        return `Host clean (inner __sr_probe = ${String(realmVal)}, outer = undefined)`;
      }
    );

    const importT0 = performance.now();
    try {
      if (typeof activeRealm.importValue !== 'function') {
        throw new Error('realm.importValue is not a function');
      }
      const imported = await activeRealm.importValue(
        'data:text/javascript,export const probeToken = 99;',
        'probeToken'
      );
      if (imported !== 99) {
        throw new Error(`Expected 99, received ${String(imported)}`);
      }
      checks.push({
        id: 'import-value',
        label: 'Dynamic importValue',
        expression: "realm.importValue('data:text/javascript,...', 'probeToken')",
        expected: 'Resolves 99',
        status: 'pass',
        detail: `Resolved module export probeToken = ${imported}`,
        durationMs: Number((performance.now() - importT0).toFixed(3)),
      });
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      checks.push({
        id: 'import-value',
        label: 'Dynamic importValue',
        expression: "realm.importValue('data:text/javascript,...', 'probeToken')",
        expected: 'Resolves 99',
        status: 'fail',
        detail: message,
        durationMs: Number((performance.now() - importT0).toFixed(3)),
      });
    }
  } else {
    const reason = 'Skipped because ShadowRealm could not be instantiated';
    skipCheck('evaluate', 'Synchronous Evaluate', "realm.evaluate('1 + 2')", '3', reason);
    skipCheck(
      'wrapped-fn',
      'Callable Membrane',
      "realm.evaluate('(a, b) => a * b')(6, 7)",
      '42 (WrappedFunction)',
      reason
    );
    skipCheck(
      'boundary-guard',
      'Non-Primitive Guard',
      "realm.evaluate('({ leaked: true })')",
      'Throws TypeError',
      reason
    );
    skipCheck(
      'global-isolation',
      'Global & Intrinsic Isolation',
      "realm.evaluate('globalThis.__sr = 1; Array.prototype.__sr = 1;')",
      'Host globals & prototypes untouched',
      reason
    );
    skipCheck(
      'import-value',
      'Dynamic importValue',
      "realm.importValue('data:text/javascript,...', 'probeToken')",
      'Resolves 99',
      reason
    );
  }

  const allPreviousPassed = checks.length > 0 && checks.every((c) => c.status === 'pass');
  if (!allPreviousPassed) {
    skipCheck(
      'worker-thread',
      'Worker Thread',
      "new Worker(...): new ShadowRealm().evaluate('21 * 2')",
      '42 + WrappedFunction + importValue in Worker',
      'Skipped because previous ShadowRealm checks did not all pass'
    );
  } else {
    const workerT0 = performance.now();
    let worker: Worker | null = null;
    let workerUrl: string | null = null;
    try {
      if (typeof Worker !== 'function') {
        throw new Error('Global Worker constructor is unavailable');
      }
      const workerSource = [
        'self.onmessage = async () => {',
        '  try {',
        '    if (typeof ShadowRealm !== "function") {',
        '      throw new ReferenceError("ShadowRealm is not defined inside Worker");',
        '    }',
        '    const sr = new ShadowRealm();',
        '    const evalResult = sr.evaluate("21 * 2");',
        '    if (evalResult !== 42) throw new Error("Expected 42, received " + String(evalResult));',
        '    const fn = sr.evaluate("(x) => x + 1");',
        '    const fnResult = typeof fn === "function" ? fn(41) : null;',
        '    if (fnResult !== 42) throw new Error("Expected wrapped fn 42, received " + String(fnResult));',
        '    const importResult = await sr.importValue("data:text/javascript,export const workerToken = 7;", "workerToken");',
        '    if (importResult !== 7) throw new Error("Expected 7, received " + String(importResult));',
        '    self.postMessage({ ok: true, evalResult, fnResult, importResult });',
        '  } catch (err) {',
        '    const message = err instanceof Error ? err.name + ": " + err.message : String(err);',
        '    self.postMessage({ ok: false, error: message });',
        '  }',
        '};',
      ].join('\n');
      const blob = new Blob([workerSource], { type: 'application/javascript' });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      const activeWorker = worker;

      const workerOutcome = await new Promise<{
        ok: boolean;
        evalResult?: number;
        fnResult?: number;
        importResult?: number;
        error?: string;
      }>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error('Worker timed out after 3000 ms'));
        }, 3000);
        activeWorker.onmessage = (event: MessageEvent) => {
          window.clearTimeout(timer);
          resolve(event.data as {
            ok: boolean;
            evalResult?: number;
            fnResult?: number;
            importResult?: number;
            error?: string;
          });
        };
        activeWorker.onerror = (event: ErrorEvent) => {
          window.clearTimeout(timer);
          reject(new Error(event.message || 'Worker execution error'));
        };
        activeWorker.postMessage('run');
      });

      if (!workerOutcome.ok) {
        throw new Error(workerOutcome.error || 'Worker check failed');
      }

      checks.push({
        id: 'worker-thread',
        label: 'Worker Thread',
        expression: "new Worker(...): new ShadowRealm().evaluate('21 * 2')",
        expected: '42 + WrappedFunction + importValue in Worker',
        status: 'pass',
        detail: `Worker ShadowRealm passed (evaluate = ${workerOutcome.evalResult}, wrapped fn = ${workerOutcome.fnResult}, importValue = ${workerOutcome.importResult})`,
        durationMs: Number((performance.now() - workerT0).toFixed(3)),
      });
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      checks.push({
        id: 'worker-thread',
        label: 'Worker Thread',
        expression: "new Worker(...): new ShadowRealm().evaluate('21 * 2')",
        expected: '42 + WrappedFunction + importValue in Worker',
        status: 'fail',
        detail: message,
        durationMs: Number((performance.now() - workerT0).toFixed(3)),
      });
    } finally {
      if (worker) {
        worker.terminate();
      }
      if (workerUrl) {
        URL.revokeObjectURL(workerUrl);
      }
    }
  }

  let globalSurface: RealmGlobalSurface | null = null;
  if (instantiated && realm) {
    try {
      const surfaceJson = realm.evaluate(`JSON.stringify({
        hasBun: typeof Bun !== 'undefined',
        hasProcess: typeof process !== 'undefined',
        hasWindow: typeof window !== 'undefined',
        hasDocument: typeof document !== 'undefined',
        hasConsole: typeof console !== 'undefined',
        hasFetch: typeof fetch !== 'undefined',
        hasCrypto: typeof crypto !== 'undefined',
        hasSetTimeout: typeof setTimeout !== 'undefined'
      })`);
      globalSurface = JSON.parse(String(surfaceJson)) as RealmGlobalSurface;
    } catch {
      globalSurface = null;
    }
  }

  const passed = checks.filter((c) => c.status === 'pass').length;
  const total = checks.length;
  const supported = passed > 0 && checks.find((c) => c.id === 'evaluate')?.status === 'pass';
  const partial = supported && passed < total;

  return {
    target: 'browser',
    runtimeName: runtime.name,
    runtimeVersion: runtime.version,
    engine: runtime.engine,
    platform: runtime.platform,
    supported,
    partial,
    summary: supported
      ? `ShadowRealm API is enabled in ${runtime.name} ${runtime.version} (${passed}/${total} checks passed).`
      : `ShadowRealm API is not enabled in ${runtime.name} ${runtime.version}.`,
    totalDurationMs: Number((performance.now() - startedAt).toFixed(3)),
    probedAt: new Date().toISOString(),
    checks,
    globalSurface,
  };
}

export interface SandboxEvalResult {
  ok: boolean;
  output: string;
  valueType: string;
  durationMs: number;
}

export function evaluateInBrowserShadowRealm(expression: string): SandboxEvalResult {
  const t0 = performance.now();
  try {
    const ShadowRealmCtor = getShadowRealmCtor();
    if (typeof ShadowRealmCtor !== 'function') {
      throw new ReferenceError('ShadowRealm is not defined in this browser environment');
    }
    const realm = new ShadowRealmCtor();
    const result = realm.evaluate(expression);
    const valueType = result === null ? 'null' : typeof result;
    const formatted =
      typeof result === 'function'
        ? `[WrappedFunction ${result.name || 'anonymous'}]`
        : typeof result === 'string'
          ? JSON.stringify(result)
          : String(result);

    return {
      ok: true,
      output: formatted,
      valueType,
      durationMs: Number((performance.now() - t0).toFixed(3)),
    };
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      ok: false,
      output: message,
      valueType: 'error',
      durationMs: Number((performance.now() - t0).toFixed(3)),
    };
  }
}
