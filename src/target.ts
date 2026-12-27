import { access } from "node:fs/promises";
import { UsageError } from "./errors.js";
import { loadConfigFile, looksLikeConfigFile, targetsFromConfig } from "./config/load.js";
import type { TargetDescriptor } from "./types.js";

export interface TargetInput {
  target?: string;
  dashArgs: string[];
  configPath?: string;
  serverName?: string;
  headers: Record<string, string>;
}

export async function resolveTargets(input: TargetInput): Promise<TargetDescriptor[]> {
  if (input.configPath) {
    const config = await loadConfigFile(input.configPath);
    return targetsFromConfig(config, input.serverName, input.headers);
  }

  if (input.dashArgs.length > 0) {
    const [command, ...args] = input.dashArgs;
    if (!command) throw new UsageError("Missing command after --");
    return [
      {
        kind: "stdio",
        label: [command, ...args].join(" "),
        command,
        args,
        headers: input.headers,
      },
    ];
  }

  if (!input.target) {
    throw new UsageError("Missing target. Pass a URL, command, or --config <path>.");
  }

  const target = input.target.trim();
  if (/^https?:\/\//i.test(target)) {
    return [
      {
        kind: "http",
        label: target,
        url: target,
        headers: input.headers,
      },
    ];
  }

  if (await looksLikeConfigFile(target)) {
    const config = await loadConfigFile(target);
    return targetsFromConfig(config, input.serverName, input.headers);
  }

  if (await fileExists(target) && target.endsWith(".json")) {
    throw new UsageError(`${target} does not look like an MCP config file`);
  }

  const parts = splitCommand(target);
  const command = parts[0];
  if (!command) throw new UsageError("Empty command target");
  return [
    {
      kind: "stdio",
      label: target,
      command,
      args: parts.slice(1),
      headers: input.headers,
    },
  ];
}

export function splitCommand(input: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? "";
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        out.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (quote) throw new UsageError("Unterminated quote in command string");
  if (current) out.push(current);
  return out;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}
