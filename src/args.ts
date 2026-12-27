import { UsageError } from "./errors.js";
import type { FailOn, OutputFormat } from "./types.js";

export interface CliFlags {
  help: boolean;
  version: boolean;
  format: OutputFormat;
  configPath?: string;
  serverName?: string;
  headers: Record<string, string>;
  saveBaseline?: string;
  failOn: FailOn;
  maxTokens?: number;
  timeoutMs: number;
  maxTokenDelta?: number;
  failOnBreaking: boolean;
  toolArgs?: string;
  toolName?: string;
  allowMutating: boolean;
}

export interface ParsedCli {
  command: "audit" | "diff" | "call" | "fuzz" | "help" | "version";
  positionals: string[];
  dashArgs: string[];
  flags: CliFlags;
}

const COMMANDS = new Set(["audit", "diff", "call", "fuzz", "help"]);

export function parseArgv(argv: string[]): ParsedCli {
  const flags: CliFlags = {
    help: false,
    version: false,
    format: "terminal",
    headers: {},
    failOn: "error",
    timeoutMs: 15_000,
    failOnBreaking: false,
    allowMutating: false,
  };

  const dashIndex = argv.indexOf("--");
  const head = dashIndex === -1 ? argv : argv.slice(0, dashIndex);
  const dashArgs = dashIndex === -1 ? [] : argv.slice(dashIndex + 1);

  const tokens: string[] = [];
  for (let i = 0; i < head.length; i += 1) {
    const arg = head[i] ?? "";
    if (arg === "--help" || arg === "-h") flags.help = true;
    else if (arg === "--version" || arg === "-v") flags.version = true;
    else if (arg === "--json") flags.format = "json";
    else if (arg === "--markdown") flags.format = "markdown";
    else if (arg === "--sarif") flags.format = "sarif";
    else if (arg === "--fail-on-breaking") flags.failOnBreaking = true;
    else if (arg === "--allow-mutating") flags.allowMutating = true;
    else if (arg === "--config") flags.configPath = requiredValue(head, ++i, "--config");
    else if (arg.startsWith("--config=")) flags.configPath = arg.slice("--config=".length);
    else if (arg === "--server") flags.serverName = requiredValue(head, ++i, "--server");
    else if (arg.startsWith("--server=")) flags.serverName = arg.slice("--server=".length);
    else if (arg === "--header") parseHeader(requiredValue(head, ++i, "--header"), flags.headers);
    else if (arg.startsWith("--header=")) parseHeader(arg.slice("--header=".length), flags.headers);
    else if (arg === "--save-baseline") flags.saveBaseline = requiredValue(head, ++i, "--save-baseline");
    else if (arg.startsWith("--save-baseline=")) flags.saveBaseline = arg.slice("--save-baseline=".length);
    else if (arg === "--fail-on") flags.failOn = parseFailOn(requiredValue(head, ++i, "--fail-on"));
    else if (arg.startsWith("--fail-on=")) flags.failOn = parseFailOn(arg.slice("--fail-on=".length));
    else if (arg === "--max-tokens") flags.maxTokens = parseIntFlag(requiredValue(head, ++i, "--max-tokens"), "--max-tokens");
    else if (arg.startsWith("--max-tokens=")) flags.maxTokens = parseIntFlag(arg.slice("--max-tokens=".length), "--max-tokens");
    else if (arg === "--timeout") flags.timeoutMs = parseIntFlag(requiredValue(head, ++i, "--timeout"), "--timeout");
    else if (arg.startsWith("--timeout=")) flags.timeoutMs = parseIntFlag(arg.slice("--timeout=".length), "--timeout");
    else if (arg === "--max-token-delta") {
      flags.maxTokenDelta = parseIntFlag(requiredValue(head, ++i, "--max-token-delta"), "--max-token-delta");
    } else if (arg.startsWith("--max-token-delta=")) {
      flags.maxTokenDelta = parseIntFlag(arg.slice("--max-token-delta=".length), "--max-token-delta");
    } else if (arg === "--args") flags.toolArgs = requiredValue(head, ++i, "--args");
    else if (arg.startsWith("--args=")) flags.toolArgs = arg.slice("--args=".length);
    else if (arg === "--tool") flags.toolName = requiredValue(head, ++i, "--tool");
    else if (arg.startsWith("--tool=")) flags.toolName = arg.slice("--tool=".length);
    else if (arg.startsWith("-")) throw new UsageError(`Unknown flag ${arg}`);
    else tokens.push(arg);
  }

  if (flags.help) return { command: "help", positionals: tokens, dashArgs, flags };
  if (flags.version) return { command: "version", positionals: tokens, dashArgs, flags };

  let command: ParsedCli["command"] = "audit";
  let positionals = tokens;
  if (tokens[0] && COMMANDS.has(tokens[0])) {
    command = tokens[0] as ParsedCli["command"];
    positionals = tokens.slice(1);
  }

  return { command, positionals, dashArgs, flags };
}

function requiredValue(args: string[], index: number, flag: string): string {
  const value = args[index];
  if (!value) throw new UsageError(`${flag} requires a value`);
  return value;
}

function parseHeader(raw: string, into: Record<string, string>): void {
  const idx = raw.indexOf(":");
  if (idx <= 0) throw new UsageError(`Invalid --header ${JSON.stringify(raw)}. Expected "Name: value".`);
  into[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim();
}

function parseFailOn(value: string): FailOn {
  if (value === "error" || value === "warn") return value;
  throw new UsageError(`--fail-on must be "error" or "warn"`);
}

function parseIntFlag(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new UsageError(`${flag} must be a non-negative number`);
  return parsed;
}

export const HELP_TEXT = `mcp-probe — lint, audit, and probe MCP servers

Usage:
  mcp-probe [audit] [target] [options]
  mcp-probe audit -- <command> [args...]
  mcp-probe audit --config <path> [--server <name>]
  mcp-probe diff <baseline.json> <target>
  mcp-probe call <target> <toolName> [--args '{...}']
  mcp-probe fuzz <target> [--tool <name>] [--allow-mutating]

Targets:
  stdio     command string, or -- <command> [args...]
  http      https://... Streamable HTTP or legacy SSE
  config    --config path to Cursor, Claude Desktop, or VS Code MCP config

Options:
  --json / --markdown / --sarif   Output format
  --header "Name: value"          Extra HTTP header (repeatable)
  --max-tokens <n>                Fail if tool footprint exceeds n tokens
  --fail-on <error|warn>          Exit 1 on errors (default) or warnings
  --save-baseline <file>          Write the JSON audit report
  --timeout <ms>                  Request timeout (default 15000)
  --max-token-delta <n>           Diff: fail if token growth exceeds n
  --fail-on-breaking              Diff: fail on breaking schema changes
  --args <json>                   call: tool arguments
  --tool <name>                   fuzz: only this tool
  --allow-mutating                fuzz: include non-read-only tools
  --help, --version

Exit codes:
  0  pass
  1  lint, budget, diff, or fuzz failure
  2  usage, transport, or connection error
`;
