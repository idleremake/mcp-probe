import { readFile } from "node:fs/promises";
import path from "node:path";
import { UsageError } from "../errors.js";
import type { TargetDescriptor } from "../types.js";

export interface LoadedConfig {
  path: string;
  format: "cursor" | "claude" | "vscode" | "generic";
  servers: Record<string, ConfigServer>;
}

export interface ConfigServer {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  type?: string;
}

export async function loadConfigFile(configPath: string): Promise<LoadedConfig> {
  const resolved = path.resolve(configPath);
  let raw: string;
  try {
    raw = await readFile(resolved, "utf8");
  } catch (error) {
    throw new UsageError(`Unable to read config ${resolved}: ${(error as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(raw)) as unknown;
  } catch (error) {
    throw new UsageError(`Config ${resolved} is not valid JSON: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new UsageError(`Config ${resolved} must be a JSON object`);
  }

  const root = parsed as Record<string, unknown>;
  const format = detectFormat(resolved, root);
  const servers = extractServers(root);
  if (Object.keys(servers).length === 0) {
    throw new UsageError(
      `No MCP servers found in ${resolved}. Expected mcpServers (Cursor/Claude) or servers (VS Code).`,
    );
  }
  return { path: resolved, format, servers };
}

export function targetsFromConfig(
  config: LoadedConfig,
  serverName: string | undefined,
  extraHeaders: Record<string, string>,
): TargetDescriptor[] {
  const names = serverName ? [serverName] : Object.keys(config.servers);
  if (serverName && !config.servers[serverName]) {
    throw new UsageError(
      `Server "${serverName}" was not found in ${config.path}. Available: ${Object.keys(config.servers).join(", ")}`,
    );
  }
  return names.map((name) => serverToTarget(config, name, extraHeaders));
}

function serverToTarget(
  config: LoadedConfig,
  name: string,
  extraHeaders: Record<string, string>,
): TargetDescriptor {
  const server = config.servers[name];
  if (!server) throw new UsageError(`Server "${name}" is missing from ${config.path}`);
  const headers = { ...server.headers, ...extraHeaders };
  if (server.url) {
    return {
      kind: "http",
      label: `${name} (${server.url})`,
      url: server.url,
      headers,
      configPath: config.path,
      serverName: name,
    };
  }
  if (!server.command) {
    throw new UsageError(`Server "${name}" in ${config.path} needs a command or url`);
  }
  return {
    kind: "stdio",
    label: `${name} (${server.command})`,
    command: server.command,
    args: server.args ?? [],
    env: server.env,
    cwd: server.cwd,
    headers,
    configPath: config.path,
    serverName: name,
  };
}

function detectFormat(filePath: string, root: Record<string, unknown>): LoadedConfig["format"] {
  const base = path.basename(filePath).toLowerCase();
  if (base === "claude_desktop_config.json") return "claude";
  if (base === "mcp.json" && filePath.includes(`${path.sep}.cursor${path.sep}`)) return "cursor";
  if (base === "mcp.json" && filePath.includes(`${path.sep}.vscode${path.sep}`)) return "vscode";
  if (root.mcpServers) return "cursor";
  if (root.servers || (root.mcp && typeof root.mcp === "object")) return "vscode";
  return "generic";
}

function extractServers(root: Record<string, unknown>): Record<string, ConfigServer> {
  const buckets: unknown[] = [root.mcpServers, root.servers];
  if (root.mcp && typeof root.mcp === "object") {
    buckets.push((root.mcp as Record<string, unknown>).servers);
  }
  for (const bucket of buckets) {
    if (bucket && typeof bucket === "object" && !Array.isArray(bucket)) {
      const out: Record<string, ConfigServer> = {};
      for (const [name, value] of Object.entries(bucket as Record<string, unknown>)) {
        if (value && typeof value === "object") out[name] = normalizeServer(value as Record<string, unknown>);
      }
      if (Object.keys(out).length > 0) return out;
    }
  }
  return {};
}

function normalizeServer(raw: Record<string, unknown>): ConfigServer {
  const headers = normalizeStringMap(raw.headers ?? raw.envHeaders);
  return {
    command: typeof raw.command === "string" ? raw.command : undefined,
    args: Array.isArray(raw.args) ? raw.args.map(String) : undefined,
    env: normalizeStringMap(raw.env),
    cwd: typeof raw.cwd === "string" ? raw.cwd : undefined,
    url: typeof raw.url === "string" ? raw.url : typeof raw.serverUrl === "string" ? raw.serverUrl : undefined,
    headers,
    type: typeof raw.type === "string" ? raw.type : undefined,
  };
}

function normalizeStringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry !== undefined && entry !== null) out[key] = String(entry);
  }
  return out;
}

function stripJsonComments(input: string): string {
  return input.replace(/^\uFEFF/, "");
}

export async function looksLikeConfigFile(filePath: string): Promise<boolean> {
  if (!filePath.endsWith(".json")) return false;
  try {
    const config = await loadConfigFile(filePath);
    return Object.keys(config.servers).length > 0;
  } catch {
    return false;
  }
}
