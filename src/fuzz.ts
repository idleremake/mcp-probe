import { TransportError } from "./errors.js";
import { isRecord, propertyEntries, requiredKeys } from "./lint/schema.js";
import { McpClient, hasCapability } from "./protocol/client.js";
import { openTransport } from "./transports/index.js";
import type { FuzzCaseResult, FuzzReport, McpTool, ProbeOptions, TargetDescriptor } from "./types.js";

export interface FuzzOptions extends ProbeOptions {
  toolName?: string;
  allowMutating: boolean;
}

export async function fuzzTarget(target: TargetDescriptor, options: FuzzOptions): Promise<FuzzReport> {
  const { transport } = await openTransport(target, options.timeoutMs);
  const cases: FuzzCaseResult[] = [];
  try {
    const client = new McpClient(transport, options.timeoutMs);
    const { initialize } = await client.handshake();
    const tools = hasCapability(initialize.capabilities, "tools") ? (await client.listTools()).tools : [];
    const selected = selectTools(tools, options);
    for (const tool of selected) {
      for (const fuzzCase of buildCases(tool)) {
        cases.push(await runCase(client, transport, tool.name, fuzzCase, options.timeoutMs));
      }
    }
  } finally {
    await transport.close();
  }
  return {
    target: target.label,
    cases,
    passed: cases.filter((item) => item.ok).length,
    failed: cases.filter((item) => !item.ok).length,
  };
}

function selectTools(tools: McpTool[], options: FuzzOptions): McpTool[] {
  if (options.toolName) {
    const match = tools.filter((tool) => tool.name === options.toolName);
    return match;
  }
  if (options.allowMutating) return tools;
  return tools.filter((tool) => tool.annotations?.readOnlyHint === true);
}

interface BuiltCase {
  name: string;
  args: Record<string, unknown>;
}

function buildCases(tool: McpTool): BuiltCase[] {
  const cases: BuiltCase[] = [
    { name: "empty-object", args: {} },
    { name: "oversized-string", args: oversizedArgs(tool) },
    { name: "wrong-types", args: wrongTypeArgs(tool) },
  ];
  const required = requiredKeys(tool.inputSchema);
  if (required.length > 0) {
    cases.push({ name: "missing-required", args: omitRequired(tool) });
  }
  return cases;
}

async function runCase(
  client: McpClient,
  transport: { diagnostics: () => { kind: string }; close: () => Promise<void> },
  toolName: string,
  fuzzCase: BuiltCase,
  timeoutMs: number,
): Promise<FuzzCaseResult> {
  const start = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      client.callTool(toolName, fuzzCase.args),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new TransportError(`Timed out waiting for tools/call ${toolName} after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
    const latencyMs = Math.round(performance.now() - start);
    if (result && typeof result === "object") {
      return {
        tool: toolName,
        caseName: fuzzCase.name,
        ok: true,
        latencyMs,
        detail: (result as { isError?: boolean }).isError ? "returned MCP isError result" : "returned a structured result",
      };
    }
    return {
      tool: toolName,
      caseName: fuzzCase.name,
      ok: false,
      latencyMs,
      detail: "tool call returned a non-object result",
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - start);
    const message = error instanceof Error ? error.message : String(error);
    const cleanRpc = error instanceof TransportError && /JSON-RPC error/.test(message);
    const hung = /Timed out/.test(message);
    const crashed = /exited|EPIPE|closed/i.test(message);
    return {
      tool: toolName,
      caseName: fuzzCase.name,
      ok: cleanRpc && !hung && !crashed,
      latencyMs,
      detail: hung ? `hung: ${message}` : crashed ? `crashed: ${message}` : message,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function oversizedArgs(tool: McpTool): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  const props = propertyEntries(tool.inputSchema);
  if (props.length === 0) {
    args.payload = "x".repeat(32_768);
    return args;
  }
  for (const [key, schema] of props) {
    const type = isRecord(schema) ? schema.type : undefined;
    args[key] = type === "string" || type === undefined ? "x".repeat(32_768) : sampleValue(type);
  }
  return args;
}

function wrongTypeArgs(tool: McpTool): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [key, schema] of propertyEntries(tool.inputSchema)) {
    const type = isRecord(schema) ? schema.type : "string";
    args[key] = wrongValue(type);
  }
  if (Object.keys(args).length === 0) args.unexpected = 12345;
  return args;
}

function omitRequired(tool: McpTool): Record<string, unknown> {
  const required = new Set(requiredKeys(tool.inputSchema));
  const args: Record<string, unknown> = {};
  for (const [key, schema] of propertyEntries(tool.inputSchema)) {
    if (required.has(key)) continue;
    args[key] = sampleValue(isRecord(schema) ? schema.type : "string");
  }
  return args;
}

function sampleValue(type: unknown): unknown {
  if (type === "number" || type === "integer") return 1;
  if (type === "boolean") return true;
  if (type === "array") return [];
  if (type === "object") return {};
  return "ok";
}

function wrongValue(type: unknown): unknown {
  if (type === "string") return 12345;
  if (type === "number" || type === "integer") return "not-a-number";
  if (type === "boolean") return "yes";
  if (type === "array") return "not-an-array";
  if (type === "object") return "not-an-object";
  return { nope: true };
}
