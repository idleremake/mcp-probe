import type { TransportDiagnostics, TransportKind } from "../types.js";

export interface Transport {
  readonly kind: TransportKind;
  connect(): Promise<{ connectMs: number }>;
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params?: unknown): Promise<void>;
  close(): Promise<void>;
  diagnostics(): TransportDiagnostics;
}

export interface StdioTransportOptions {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs: number;
}

export interface HttpTransportOptions {
  url: string;
  headers?: Record<string, string>;
  timeoutMs: number;
}
