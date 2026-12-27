import { McpClient } from "./protocol/client.js";
import { estimateJsonTokens } from "./tokens.js";
import { openTransport } from "./transports/index.js";
import type { CallReport, ProbeOptions, TargetDescriptor } from "./types.js";
import { UsageError } from "./errors.js";

export async function callTool(
  target: TargetDescriptor,
  toolName: string,
  args: Record<string, unknown>,
  options: ProbeOptions,
): Promise<CallReport> {
  if (!toolName) throw new UsageError("Missing tool name");
  const { transport } = await openTransport(target, options.timeoutMs);
  try {
    const client = new McpClient(transport, options.timeoutMs);
    await client.handshake();
    const start = performance.now();
    const result = await client.callTool(toolName, args);
    const latencyMs = Math.round(performance.now() - start);
    const isError = Boolean(result && typeof result === "object" && (result as { isError?: boolean }).isError);
    return {
      tool: toolName,
      latencyMs,
      responseTokens: estimateJsonTokens(result),
      isError,
      result,
    };
  } finally {
    await transport.close();
  }
}

export function parseToolArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new UsageError("--args must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`--args is not valid JSON: ${(error as Error).message}`);
  }
}
