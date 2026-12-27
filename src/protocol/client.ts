import { TransportError } from "../errors.js";
import { HttpFallbackTransport } from "../transports/http-fallback.js";
import { StreamableHttpTransport } from "../transports/http.js";
import type { Transport } from "../transports/types.js";
import {
  CLIENT_INFO,
  CLIENT_PROTOCOL_VERSION,
  type InitializeResult,
  type McpPrompt,
  type McpResource,
  type McpTool,
  type ServerCapabilities,
} from "../types.js";

export interface HandshakeResult {
  initialize: InitializeResult;
  initializeMs: number;
}

export class McpClient {
  constructor(
    private readonly transport: Transport,
    private readonly timeoutMs: number,
  ) {}

  async handshake(): Promise<HandshakeResult> {
    const start = performance.now();
    const raw = await this.transport.request(
      "initialize",
      {
        protocolVersion: CLIENT_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      },
      this.timeoutMs,
    );
    const initializeMs = Math.round(performance.now() - start);
    const initialize = parseInitialize(raw);
    if (this.transport instanceof StreamableHttpTransport) {
      this.transport.setProtocolVersion(initialize.protocolVersion);
    }
    if (this.transport instanceof HttpFallbackTransport) {
      this.transport.setProtocolVersion(initialize.protocolVersion);
    }
    await this.transport.notify("notifications/initialized");
    return { initialize, initializeMs };
  }

  async listTools(): Promise<{ tools: McpTool[]; ms: number }> {
    const start = performance.now();
    const tools = await this.paginate<McpTool>("tools/list", "tools");
    return { tools, ms: Math.round(performance.now() - start) };
  }

  async listResources(): Promise<{ resources: McpResource[]; ms: number }> {
    const start = performance.now();
    const resources = await this.paginate<McpResource>("resources/list", "resources");
    return { resources, ms: Math.round(performance.now() - start) };
  }

  async listPrompts(): Promise<{ prompts: McpPrompt[]; ms: number }> {
    const start = performance.now();
    const prompts = await this.paginate<McpPrompt>("prompts/list", "prompts");
    return { prompts, ms: Math.round(performance.now() - start) };
  }

  async callTool(name: string, args: Record<string, unknown> | undefined): Promise<unknown> {
    return this.transport.request("tools/call", { name, arguments: args ?? {} }, this.timeoutMs);
  }

  private async paginate<T>(method: string, key: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const params = cursor ? { cursor } : {};
      const result = await this.transport.request(method, params, this.timeoutMs);
      if (!result || typeof result !== "object") {
        throw new TransportError(`${method} returned a non-object result`);
      }
      const record = result as Record<string, unknown>;
      const batch = record[key];
      if (!Array.isArray(batch)) {
        throw new TransportError(`${method} result is missing a ${key} array`);
      }
      items.push(...(batch as T[]));
      const next = record.nextCursor;
      if (typeof next !== "string" || next.length === 0) break;
      cursor = next;
    }
    return items;
  }
}

function parseInitialize(raw: unknown): InitializeResult {
  if (!raw || typeof raw !== "object") {
    throw new TransportError("initialize returned a non-object result");
  }
  const record = raw as Record<string, unknown>;
  const protocolVersion = typeof record.protocolVersion === "string" ? record.protocolVersion : "";
  if (!protocolVersion) {
    throw new TransportError("initialize result is missing protocolVersion");
  }
  const capabilities =
    record.capabilities && typeof record.capabilities === "object"
      ? (record.capabilities as ServerCapabilities)
      : {};
  const serverInfo =
    record.serverInfo && typeof record.serverInfo === "object"
      ? (record.serverInfo as { name?: string; version?: string })
      : undefined;
  return {
    protocolVersion,
    capabilities,
    serverInfo,
    instructions: typeof record.instructions === "string" ? record.instructions : undefined,
  };
}

export function hasCapability(capabilities: ServerCapabilities | undefined, key: string): boolean {
  if (!capabilities) return false;
  return capabilities[key] !== undefined && capabilities[key] !== null;
}
