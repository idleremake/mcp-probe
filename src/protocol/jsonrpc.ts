import type { JsonRpcMessage, JsonRpcResponse } from "../types.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isJsonRpcResponse(value: unknown): value is JsonRpcResponse {
  if (!isRecord(value)) return false;
  if (value.jsonrpc !== "2.0") return false;
  if (!("id" in value)) return false;
  return "result" in value || "error" in value;
}

export function isJsonRpcMessage(value: unknown): value is JsonRpcMessage {
  if (!isRecord(value)) return false;
  if (value.jsonrpc !== "2.0") return false;
  if (typeof value.method === "string") return true;
  return isJsonRpcResponse(value);
}

export function encodeMessage(message: unknown): string {
  return `${JSON.stringify(message)}\n`;
}

export function parseJsonRpcLine(line: string): { ok: true; value: unknown } | { ok: false; raw: string } {
  const trimmed = line.trim();
  if (!trimmed) return { ok: false, raw: line };
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false, raw: line };
  }
}

export function nextIdFactory(): () => number {
  let id = 0;
  return () => {
    id += 1;
    return id;
  };
}
