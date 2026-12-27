import { TransportError } from "../errors.js";
import { isJsonRpcResponse } from "../protocol/jsonrpc.js";
import type { TransportDiagnostics } from "../types.js";
import { iterateSse } from "../util/sse.js";
import type { HttpTransportOptions, Transport } from "./types.js";

export class StreamableHttpTransport implements Transport {
  readonly kind = "http" as const;
  private nextId = 0;
  private sessionId: string | undefined;
  private protocolVersion: string | undefined;
  private closed = false;

  constructor(private readonly options: HttpTransportOptions) {}

  setProtocolVersion(version: string): void {
    this.protocolVersion = version;
  }

  async connect(): Promise<{ connectMs: number }> {
    const start = performance.now();
    return { connectMs: Math.round(performance.now() - start) };
  }

  async request(method: string, params?: unknown, timeoutMs = this.options.timeoutMs): Promise<unknown> {
    const id = ++this.nextId;
    const response = await this.post({ jsonrpc: "2.0", id, method, params }, timeoutMs);
    const session = response.headers.get("mcp-session-id");
    if (session) this.sessionId = session;

    if (response.status === 202) {
      throw new TransportError(`${method} returned 202 Accepted without a JSON-RPC response`);
    }
    if (!response.ok) {
      const body = await safeText(response);
      throw new TransportError(
        `HTTP ${response.status} from ${this.options.url}${body ? `: ${truncate(body)}` : ""}`,
      );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      return readSseResponse(response, id, timeoutMs);
    }
    const payload = await response.json().catch(() => {
      throw new TransportError(`Invalid JSON response for ${method}`);
    });
    return unwrapRpc(payload, id, method);
  }

  async notify(method: string, params?: unknown): Promise<void> {
    const response = await this.post({ jsonrpc: "2.0", method, params }, this.options.timeoutMs);
    if (!(response.status === 202 || response.ok)) {
      const body = await safeText(response);
      throw new TransportError(
        `HTTP ${response.status} sending ${method}${body ? `: ${truncate(body)}` : ""}`,
      );
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (!this.sessionId) return;
    try {
      await fetch(this.options.url, {
        method: "DELETE",
        headers: this.buildHeaders(),
      });
    } catch {
      // Session teardown is best-effort.
    }
  }

  diagnostics(): TransportDiagnostics {
    return { kind: "http", stdoutNoise: false };
  }

  private async post(body: unknown, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(this.options.url, {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as Error).name === "AbortError") {
        throw new TransportError(`Timed out contacting ${this.options.url} after ${timeoutMs}ms`);
      }
      throw new TransportError(`Failed to reach ${this.options.url}: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...this.options.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) headers["mcp-protocol-version"] = this.protocolVersion;
    return headers;
  }
}

export async function probeStreamableHttp(url: string, headers: Record<string, string>, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "mcp-probe", version: "0.1.0" },
        },
      }),
      signal: controller.signal,
    });
    if (response.status === 404 || response.status === 405) return false;
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && (contentType.includes("json") || contentType.includes("text/event-stream"))) {
      return true;
    }
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function readSseResponse(response: Response, id: number, timeoutMs: number): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  for await (const event of iterateSse(response.body)) {
    if (Date.now() > deadline) {
      throw new TransportError(`Timed out reading SSE response after ${timeoutMs}ms`);
    }
    if (!event.data) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(event.data) as unknown;
    } catch {
      continue;
    }
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (isJsonRpcResponse(item) && item.id === id) return unwrapRpc(item, id, "request");
      }
    } else if (isJsonRpcResponse(parsed) && parsed.id === id) {
      return unwrapRpc(parsed, id, "request");
    }
  }
  throw new TransportError("SSE stream ended before a JSON-RPC response arrived");
}

function unwrapRpc(payload: unknown, id: number, method: string): unknown {
  if (Array.isArray(payload)) {
    const match = payload.find((item) => isJsonRpcResponse(item) && item.id === id);
    if (!match) throw new TransportError(`No JSON-RPC response for ${method}`);
    return unwrapRpc(match, id, method);
  }
  if (!isJsonRpcResponse(payload)) {
    throw new TransportError(`Unexpected payload for ${method}`);
  }
  if (payload.error) {
    throw new TransportError(`JSON-RPC error ${payload.error.code}: ${payload.error.message}`);
  }
  return payload.result;
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function truncate(text: string): string {
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}
