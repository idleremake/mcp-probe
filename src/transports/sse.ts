import { TransportError } from "../errors.js";
import { isJsonRpcResponse } from "../protocol/jsonrpc.js";
import type { TransportDiagnostics } from "../types.js";
import { iterateSse } from "../util/sse.js";
import type { HttpTransportOptions, Transport } from "./types.js";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class LegacySseTransport implements Transport {
  readonly kind = "sse" as const;
  private nextId = 0;
  private pending = new Map<number | string, Pending>();
  private endpoint: string | undefined;
  private abort: AbortController | undefined;
  private readerTask: Promise<void> | undefined;
  private closed = false;

  constructor(private readonly options: HttpTransportOptions) {}

  async connect(): Promise<{ connectMs: number }> {
    const start = performance.now();
    this.abort = new AbortController();
    const response = await fetch(this.options.url, {
      method: "GET",
      headers: {
        accept: "text/event-stream",
        ...this.options.headers,
      },
      signal: this.abort.signal,
    }).catch((error: Error) => {
      throw new TransportError(`Failed to open SSE stream at ${this.options.url}: ${error.message}`);
    });

    if (!response.ok) {
      throw new TransportError(`SSE GET ${this.options.url} returned HTTP ${response.status}`);
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream")) {
      throw new TransportError(`SSE GET ${this.options.url} did not return text/event-stream`);
    }

    const endpointReady = deferred<string>();
    this.readerTask = this.readLoop(response, endpointReady);
    const timeout = setTimeout(() => {
      endpointReady.reject(new TransportError(`Timed out waiting for SSE endpoint event from ${this.options.url}`));
    }, this.options.timeoutMs);
    try {
      this.endpoint = await endpointReady.promise;
    } finally {
      clearTimeout(timeout);
    }
    return { connectMs: Math.round(performance.now() - start) };
  }

  async request(method: string, params?: unknown, timeoutMs = this.options.timeoutMs): Promise<unknown> {
    const id = ++this.nextId;
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new TransportError(`Timed out waiting for ${method} after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    await this.post({ jsonrpc: "2.0", id, method, params });
    return result;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.post({ jsonrpc: "2.0", method, params });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.abort?.abort();
    this.failAll(new TransportError("Transport closed"));
    await this.readerTask?.catch(() => undefined);
  }

  diagnostics(): TransportDiagnostics {
    return { kind: "sse", stdoutNoise: false };
  }

  private async readLoop(
    response: Response,
    endpointReady: Deferred<string>,
  ): Promise<void> {
    try {
      for await (const event of iterateSse(response.body, this.abort?.signal)) {
        if (event.event === "endpoint") {
          const resolved = resolveEndpoint(this.options.url, event.data.trim());
          this.endpoint = resolved;
          endpointReady.resolve(resolved);
          continue;
        }
        if (!event.data) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data) as unknown;
        } catch {
          continue;
        }
        const messages = Array.isArray(parsed) ? parsed : [parsed];
        for (const message of messages) {
          if (!isJsonRpcResponse(message) || message.id === null || message.id === undefined) continue;
          const pending = this.pending.get(message.id);
          if (!pending) continue;
          clearTimeout(pending.timer);
          this.pending.delete(message.id);
          if (message.error) {
            pending.reject(new TransportError(`JSON-RPC error ${message.error.code}: ${message.error.message}`));
          } else {
            pending.resolve(message.result);
          }
        }
      }
      if (!this.endpoint) {
        endpointReady.reject(new TransportError("SSE stream closed before an endpoint event"));
      }
    } catch (error) {
      if (!this.closed) {
        endpointReady.reject(error instanceof Error ? error : new TransportError(String(error)));
        this.failAll(error instanceof Error ? error : new TransportError(String(error)));
      }
    }
  }

  private async post(body: unknown): Promise<void> {
    if (!this.endpoint) throw new TransportError("SSE transport is missing a POST endpoint");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...this.options.headers,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!(response.ok || response.status === 202)) {
        throw new TransportError(`SSE POST ${this.endpoint} returned HTTP ${response.status}`);
      }
    } catch (error) {
      if (error instanceof TransportError) throw error;
      throw new TransportError(`Failed to POST to SSE endpoint: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

function resolveEndpoint(base: string, endpoint: string): string {
  try {
    return new URL(endpoint, base).toString();
  } catch {
    return endpoint;
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
