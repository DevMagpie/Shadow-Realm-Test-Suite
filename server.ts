import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import type { RuntimeProbeReport } from './src/types/shadowRealm.ts';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const BUN_PROBE_SCRIPT = `
const startedAt = performance.now();
const checks = [];

function runSyncCheck(id, label, expression, expected, fn) {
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
    const message = err instanceof Error ? err.name + ': ' + err.message : String(err);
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
}

function skipCheck(id, label, expression, expected, reason) {
  checks.push({
    id,
    label,
    expression,
    expected,
    status: 'skipped',
    detail: reason,
    durationMs: 0,
  });
}

const hasConstructor = runSyncCheck(
  'constructor',
  'Global Constructor',
  "typeof ShadowRealm === 'function'",
  "'function'",
  () => {
    const t = typeof ShadowRealm;
    if (t !== 'function') {
      throw new Error('Expected function, received ' + t);
    }
    return "typeof ShadowRealm === 'function'";
  }
);

let realm = null;
const instantiated = hasConstructor
  ? runSyncCheck(
      'instantiate',
      'Realm Instantiation',
      'new ShadowRealm()',
      'ShadowRealm instance',
      () => {
        realm = new ShadowRealm();
        return 'Constructed ' + Object.prototype.toString.call(realm);
      }
    )
  : (skipCheck('instantiate', 'Realm Instantiation', 'new ShadowRealm()', 'ShadowRealm instance', 'Skipped because ShadowRealm constructor is unavailable'), false);

if (instantiated && realm) {
  runSyncCheck(
    'evaluate',
    'Synchronous Evaluate',
    "realm.evaluate('1 + 2')",
    '3',
    () => {
      const value = realm.evaluate('1 + 2');
      if (value !== 3) {
        throw new Error('Expected 3, received ' + String(value));
      }
      return 'Returned primitive number: ' + value;
    }
  );

  runSyncCheck(
    'wrapped-fn',
    'Callable Membrane',
    "realm.evaluate('(a, b) => a * b')(6, 7)",
    '42 (WrappedFunction)',
    () => {
      const fn = realm.evaluate('(a, b) => a * b');
      if (typeof fn !== 'function') {
        throw new Error('Expected wrapped function, received ' + typeof fn);
      }
      const product = fn(6, 7);
      if (product !== 42) {
        throw new Error('Expected 42, received ' + String(product));
      }
      return 'WrappedFunction invoked across boundary: 6 * 7 = ' + product;
    }
  );

  runSyncCheck(
    'boundary-guard',
    'Non-Primitive Guard',
    "realm.evaluate('({ leaked: true })')",
    'Throws TypeError',
    () => {
      try {
        realm.evaluate('({ leaked: true })');
      } catch (err) {
        if (err && err.name === 'TypeError') {
          return 'Blocked object return with ' + err.name + ': ' + err.message;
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
      realm.evaluate('globalThis.__sr_probe = 999; Array.prototype.__sr_pollute = true;');
      const hostGlobalPolluted = Object.prototype.hasOwnProperty.call(globalThis, '__sr_probe');
      const hostProtoPolluted = Object.prototype.hasOwnProperty.call(Array.prototype, '__sr_pollute');
      const realmVal = realm.evaluate('globalThis.__sr_probe');
      if (hostGlobalPolluted || hostProtoPolluted) {
        throw new Error('Realm mutation leaked to host intrinsics');
      }
      return 'Host clean (inner __sr_probe = ' + realmVal + ', outer = undefined)';
    }
  );

  const importT0 = performance.now();
  try {
    if (typeof realm.importValue !== 'function') {
      throw new Error('realm.importValue is not a function');
    }
    const imported = await realm.importValue('data:text/javascript,export const probeToken = 99;', 'probeToken');
    if (imported !== 99) {
      throw new Error('Expected 99, received ' + String(imported));
    }
    checks.push({
      id: 'import-value',
      label: 'Dynamic importValue',
      expression: "realm.importValue('data:text/javascript,...', 'probeToken')",
      expected: 'Resolves 99',
      status: 'pass',
      detail: 'Resolved module export probeToken = ' + imported,
      durationMs: Number((performance.now() - importT0).toFixed(3)),
    });
  } catch (err) {
    const message = err instanceof Error ? err.name + ': ' + err.message : String(err);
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
  skipCheck('wrapped-fn', 'Callable Membrane', "realm.evaluate('(a, b) => a * b')(6, 7)", '42 (WrappedFunction)', reason);
  skipCheck('boundary-guard', 'Non-Primitive Guard', "realm.evaluate('({ leaked: true })')", 'Throws TypeError', reason);
  skipCheck('global-isolation', 'Global & Intrinsic Isolation', "realm.evaluate('globalThis.__sr = 1; Array.prototype.__sr = 1;')", 'Host globals & prototypes untouched', reason);
  skipCheck('import-value', 'Dynamic importValue', "realm.importValue('data:text/javascript,...', 'probeToken')", 'Resolves 99', reason);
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
  let worker = null;
  let workerUrl = null;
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
    ].join('\\n');
    const blob = new Blob([workerSource], { type: 'application/javascript' });
    workerUrl = URL.createObjectURL(blob);
    worker = new Worker(workerUrl);

    const workerOutcome = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Worker timed out after 3000 ms'));
      }, 3000);
      worker.onmessage = (event) => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        reject(new Error(event && event.message ? event.message : 'Worker execution error'));
      };
      worker.postMessage('run');
    });

    if (!workerOutcome || !workerOutcome.ok) {
      throw new Error(workerOutcome && workerOutcome.error ? workerOutcome.error : 'Worker check failed');
    }

    checks.push({
      id: 'worker-thread',
      label: 'Worker Thread',
      expression: "new Worker(...): new ShadowRealm().evaluate('21 * 2')",
      expected: '42 + WrappedFunction + importValue in Worker',
      status: 'pass',
      detail:
        'Worker ShadowRealm passed (evaluate = ' +
        workerOutcome.evalResult +
        ', wrapped fn = ' +
        workerOutcome.fnResult +
        ', importValue = ' +
        workerOutcome.importResult +
        ')',
      durationMs: Number((performance.now() - workerT0).toFixed(3)),
    });
  } catch (err) {
    const message = err instanceof Error ? err.name + ': ' + err.message : String(err);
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

let globalSurface = null;
if (instantiated && realm) {
  try {
    const surfaceJson = realm.evaluate(\`JSON.stringify({
      hasBun: typeof Bun !== 'undefined',
      hasProcess: typeof process !== 'undefined',
      hasWindow: typeof window !== 'undefined',
      hasDocument: typeof document !== 'undefined',
      hasConsole: typeof console !== 'undefined',
      hasFetch: typeof fetch !== 'undefined',
      hasCrypto: typeof crypto !== 'undefined',
      hasSetTimeout: typeof setTimeout !== 'undefined'
    })\`);
    globalSurface = JSON.parse(surfaceJson);
  } catch {
    globalSurface = null;
  }
}

const passed = checks.filter((c) => c.status === 'pass').length;
const total = checks.length;
const supported = passed > 0 && checks.find((c) => c.id === 'evaluate')?.status === 'pass';
const partial = supported && passed < total;

const report = {
  target: 'bun',
  runtimeName: 'Bun',
  runtimeVersion: Bun.version,
  engine: 'JavaScriptCore',
  platform: process.platform + ' ' + process.arch,
  supported,
  partial,
  summary: supported
    ? 'ShadowRealm API is enabled and operational in Bun ' + Bun.version + ' (' + passed + '/' + total + ' checks passed).'
    : 'ShadowRealm API is not available in Bun ' + Bun.version + '.',
  totalDurationMs: Number((performance.now() - startedAt).toFixed(3)),
  probedAt: new Date().toISOString(),
  checks,
  globalSurface,
};

console.log(JSON.stringify(report));
`;

function resolveBunExecutable(): string {
  const candidates = [
    process.env.BUN_BIN,
    '/usr/local/bin/bun',
    path.join(process.env.HOME || '', '.bun/bin/bun'),
    'bun',
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (candidate === 'bun' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'bun';
}

async function probeBunShadowRealm(): Promise<RuntimeProbeReport> {
  const bunBin = resolveBunExecutable();
  try {
    const { stdout } = await execFileAsync(bunBin, ['-e', BUN_PROBE_SCRIPT], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as RuntimeProbeReport;
    return parsed;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      target: 'bun',
      runtimeName: 'Bun',
      runtimeVersion: 'Unavailable',
      engine: 'JavaScriptCore',
      platform: `${process.platform} ${process.arch}`,
      supported: false,
      partial: false,
      summary: 'Could not execute Bun runtime on the server host.',
      totalDurationMs: 0,
      probedAt: new Date().toISOString(),
      checks: [],
      globalSurface: null,
      error: message,
    };
  }
}

async function startServer() {
  const app = express();

  app.get('/api/probe-bun', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const report = await probeBunShadowRealm();
    res.json(report);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShadowRealm Probe listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
