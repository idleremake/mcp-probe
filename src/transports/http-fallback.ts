import { TransportError } from "../errors.js";
import type { TransportDiagnostics } from "../types.js";
import { StreamableHttpTransport } from "./http.js";
import { LegacySseTransport } from "./sse.js";
import type { HttpTransportOptions, Transport } from "./types.js";

/**
 * Tries Streamable HTTP first. On HTTP 404/405 (or a failed POST), falls back
 * to the legacy HTTP+SSE transport from MCP 2024-11-05.
 */
export class HttpFallbackTransport implements Transport {
  readonly kind = "http" as const;
  private inner: Transport | undefined;
  private connectMs = 0;

  constructor(private readonly options: HttpTransportOptions) {}

  async connect(): Promise<{ connectMs: number }> {
    const start = performance.now();
    this.connectMs = 0;
    return { connectMs: Math.round(performance.now() - start) };
  }

  async request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
    const transport = await this.ensure(method, params, timeoutMs);
    return transport.request(method, params, timeoutMs);
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (!this.inner) throw new TransportError("HTTP transport is not connected");
    return this.inner.notify(method, params);
  }

  async close(): Promise<void> {
    await this.inner?.close();
  }

  diagnostics(): TransportDiagnostics {
    return this.inner?.diagnostics() ?? { kind: "http", stdoutNoise: false };
  }

  setProtocolVersion(version: string): void {
    if (this.inner instanceof PrefetchedTransport) {
      this.inner.setProtocolVersion(version);
    }
  }

  private async ensure(method: string, params: unknown, timeoutMs?: number): Promise<Transport> {
    if (this.inner) return this.inner;
    if (method !== "initialize") {
      throw new TransportError("HTTP transport must initialize before other requests");
    }

    const streamable = new StreamableHttpTransport(this.options);
    try {
      const result = await streamable.request("initialize", params, timeoutMs);
      this.inner = new PrefetchedTransport(streamable, result);
      return this.inner;
    } catch (error) {
      await streamable.close().catch(() => undefined);
      if (!shouldFallback(error)) throw error;
    }

    const sse = new LegacySseTransport(this.options);
    const started = performance.now();
    await sse.connect();
    this.connectMs = Math.round(performance.now() - started);
    this.inner = sse;
    return sse;
  }
}

class PrefetchedTransport implements Transport {
  readonly kind = "http" as const;
  private used = false;

  constructor(
    private readonly inner: StreamableHttpTransport,
    private readonly initResult: unknown,
  ) {}

  async connect(): Promise<{ connectMs: number }> {
    return this.inner.connect();
  }

  async request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
    if (method === "initialize" && !this.used) {
      this.used = true;
      return this.initResult;
    }
    return this.inner.request(method, params, timeoutMs);
  }

  notify(method: string, params?: unknown): Promise<void> {
    return this.inner.notify(method, params);
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  diagnostics(): TransportDiagnostics {
    return this.inner.diagnostics();
  }

  setProtocolVersion(version: string): void {
    this.inner.setProtocolVersion(version);
  }
}

function shouldFallback(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("HTTP 404") ||
    message.includes("HTTP 405") ||
    message.includes("HTTP 400") ||
    message.includes("Failed to reach")
  );
}
