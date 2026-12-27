import { readFile } from "node:fs/promises";
import { UsageError } from "./errors.js";
import { isRecord, propertyEntries, requiredKeys } from "./lint/schema.js";
import type { AuditReport, DiffReport, McpTool, SchemaChange } from "./types.js";
import { PACKAGE_VERSION } from "./types.js";

export async function loadBaseline(filePath: string): Promise<AuditReport> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    throw new UsageError(`Unable to read baseline ${filePath}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new UsageError(`Baseline ${filePath} is not valid JSON: ${(error as Error).message}`);
  }
  return coerceAuditReport(parsed, filePath);
}

export function coerceAuditReport(value: unknown, label: string): AuditReport {
  if (!isRecord(value)) throw new UsageError(`${label} is not an mcp-probe JSON report`);
  if (Array.isArray(value.servers) && value.servers.length === 1) {
    return coerceAuditReport(value.servers[0], label);
  }
  if (!Array.isArray(value.tools) || !isRecord(value.tokens)) {
    throw new UsageError(`${label} is missing tools/tokens from an audit report`);
  }
  return value as unknown as AuditReport;
}

export function diffReports(baseline: AuditReport, current: AuditReport): DiffReport {
  const before = indexTools(baseline.tools);
  const after = indexTools(current.tools);
  const addedTools = [...after.keys()].filter((name) => !before.has(name)).sort();
  const removedTools = [...before.keys()].filter((name) => !after.has(name)).sort();
  const schemaChanges: SchemaChange[] = [];

  for (const [name, next] of after) {
    const prev = before.get(name);
    if (!prev) continue;
    schemaChanges.push(...diffToolSchema(name, prev, next));
  }

  const baselineTokens = baseline.tokens?.total ?? 0;
  const currentTokens = current.tokens?.total ?? 0;
  const delta = currentTokens - baselineTokens;
  const percent = baselineTokens === 0 ? (currentTokens === 0 ? 0 : 100) : Math.round((delta / baselineTokens) * 1000) / 10;

  return {
    schemaVersion: 1,
    generator: { name: "mcp-probe", version: PACKAGE_VERSION },
    generatedAt: new Date().toISOString(),
    baselineLabel: baseline.server?.name ?? baseline.target?.label ?? "baseline",
    targetLabel: current.server?.name ?? current.target?.label ?? "target",
    addedTools,
    removedTools,
    schemaChanges,
    tokenDelta: {
      baseline: baselineTokens,
      current: currentTokens,
      delta,
      percent,
    },
    breaking: removedTools.length > 0 || schemaChanges.some((change) => change.breaking),
  };
}

function indexTools(tools: McpTool[]): Map<string, McpTool> {
  const map = new Map<string, McpTool>();
  for (const tool of tools) {
    if (tool?.name) map.set(tool.name, tool);
  }
  return map;
}

function diffToolSchema(name: string, prev: McpTool, next: McpTool): SchemaChange[] {
  const changes: SchemaChange[] = [];
  const prevProps = new Map(propertyEntries(prev.inputSchema));
  const nextProps = new Map(propertyEntries(next.inputSchema));
  const prevRequired = new Set(requiredKeys(prev.inputSchema));
  const nextRequired = new Set(requiredKeys(next.inputSchema));

  for (const key of nextRequired) {
    if (!prevRequired.has(key)) {
      changes.push({
        tool: name,
        kind: "required-added",
        breaking: true,
        detail: `new required parameter "${key}"`,
      });
    }
  }
  for (const key of prevRequired) {
    if (!nextRequired.has(key)) {
      changes.push({
        tool: name,
        kind: "required-removed",
        breaking: false,
        detail: `required parameter "${key}" is now optional`,
      });
    }
  }
  for (const key of prevProps.keys()) {
    if (!nextProps.has(key)) {
      changes.push({
        tool: name,
        kind: "property-removed",
        breaking: true,
        detail: `removed property "${key}"`,
      });
    }
  }
  for (const [key, nextSchema] of nextProps) {
    if (!prevProps.has(key)) {
      changes.push({
        tool: name,
        kind: "property-added",
        breaking: nextRequired.has(key),
        detail: nextRequired.has(key) ? `added required property "${key}"` : `added optional property "${key}"`,
      });
      continue;
    }
    const prevType = schemaType(prevProps.get(key));
    const nextType = schemaType(nextSchema);
    if (prevType && nextType && prevType !== nextType) {
      changes.push({
        tool: name,
        kind: "type-changed",
        breaking: true,
        detail: `property "${key}" type changed from ${prevType} to ${nextType}`,
      });
    }
  }
  return changes;
}

function schemaType(schema: unknown): string | undefined {
  if (!isRecord(schema)) return undefined;
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type)) return schema.type.map(String).join("|");
  return undefined;
}
