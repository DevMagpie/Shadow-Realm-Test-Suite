export type CheckStatus = 'pass' | 'fail' | 'skipped';

export interface ProbeCheck {
  id: string;
  label: string;
  expression: string;
  expected: string;
  status: CheckStatus;
  detail: string;
  durationMs: number;
}

export interface RealmGlobalSurface {
  hasBun: boolean;
  hasProcess: boolean;
  hasWindow: boolean;
  hasDocument: boolean;
  hasConsole: boolean;
  hasFetch: boolean;
  hasCrypto: boolean;
  hasSetTimeout: boolean;
}

export interface RuntimeProbeReport {
  target: 'bun' | 'browser';
  runtimeName: string;
  runtimeVersion: string;
  engine: string;
  platform: string;
  supported: boolean;
  partial: boolean;
  summary: string;
  totalDurationMs: number;
  probedAt: string;
  checks: ProbeCheck[];
  globalSurface: RealmGlobalSurface | null;
  error?: string;
}
