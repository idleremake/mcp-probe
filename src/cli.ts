#!/usr/bin/env node
import { access } from "node:fs/promises";
import { HELP_TEXT, parseArgv } from "./args.js";
import { auditTarget } from "./audit.js";
import { callTool, parseToolArgs } from "./call.js";
import { coerceAuditReport, diffReports, loadBaseline } from "./diff.js";
import { ProbeError, UsageError } from "./errors.js";
import { fuzzTarget } from "./fuzz.js";
import { worstGrade } from "./grade.js";
import { auditFailed, formatAudit, formatCall, formatDiff, formatFuzz, saveBaseline } from "./output.js";
import { resolveTargets } from "./target.js";
import {
  PACKAGE_VERSION,
  type AuditReport,
  type MultiAuditReport,
  type ProbeOptions,
  type TargetDescriptor,
} from "./types.js";

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if (parsed.command === "help" || parsed.flags.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (parsed.command === "version" || parsed.flags.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  const options: ProbeOptions = {
    timeoutMs: parsed.flags.timeoutMs,
    headers: parsed.flags.headers,
    maxTokens: parsed.flags.maxTokens,
  };

  if (parsed.command === "audit") {
    const targets = await resolveTargets({
      target: parsed.positionals[0],
      dashArgs: parsed.dashArgs,
      configPath: parsed.flags.configPath,
      serverName: parsed.flags.serverName,
      headers: parsed.flags.headers,
    });
    const reports: AuditReport[] = [];
    for (const target of targets) {
      reports.push(await auditTarget(target, options));
    }
    const output = wrapReports(reports, parsed.flags.configPath ?? reports[0]?.target.configPath);
    if (parsed.flags.saveBaseline) await saveBaseline(parsed.flags.saveBaseline, output);
    process.stdout.write(formatAudit(output, parsed.flags.format));
    return auditFailed(output, parsed.flags.failOn) ? 1 : 0;
  }

  if (parsed.command === "diff") {
    const baselinePath = parsed.positionals[0];
    if (!baselinePath) throw new UsageError("diff requires <baseline.json> <target>");
    const baseline = await loadBaseline(baselinePath);
    const current = await loadDiffTarget(parsed.positionals.slice(1), parsed.dashArgs, parsed.flags, options);
    const report = diffReports(baseline, current);
    process.stdout.write(formatDiff(report, parsed.flags.format));
    if (parsed.flags.failOnBreaking && report.breaking) return 1;
    if (parsed.flags.maxTokenDelta !== undefined && report.tokenDelta.delta > parsed.flags.maxTokenDelta) return 1;
    return 0;
  }

  if (parsed.command === "call") {
    const { target, toolName } = await resolveCallTarget(parsed);
    const result = await callTool(target, toolName, parseToolArgs(parsed.flags.toolArgs), options);
    process.stdout.write(formatCall(result, parsed.flags.format));
    return result.isError ? 1 : 0;
  }

  if (parsed.command === "fuzz") {
    const targets = await resolveTargets({
      target: parsed.positionals[0],
      dashArgs: parsed.dashArgs,
      configPath: parsed.flags.configPath,
      serverName: parsed.flags.serverName,
      headers: parsed.flags.headers,
    });
    const target = targets[0];
    if (!target) throw new UsageError("fuzz requires a target");
    if (targets.length > 1) throw new UsageError("fuzz audits one server at a time; pass --server <name>");
    const report = await fuzzTarget(target, {
      ...options,
      toolName: parsed.flags.toolName,
      allowMutating: parsed.flags.allowMutating,
    });
    process.stdout.write(formatFuzz(report, parsed.flags.format));
    if (report.cases.length === 0) {
      process.stderr.write("No tools selected for fuzzing. Annotate read-only tools, pass --tool, or use --allow-mutating.\n");
      return 1;
    }
    return report.failed > 0 ? 1 : 0;
  }

  throw new UsageError(`Unknown command ${parsed.command}`);
}

function wrapReports(reports: AuditReport[], configPath?: string): AuditReport | MultiAuditReport {
  if (reports.length === 1 && reports[0] && !configPath) return reports[0];
  if (reports.length === 1 && reports[0] && configPath && reports[0].target.serverName) {
    return reports[0];
  }
  const servers = reports;
  const errors = servers.reduce((sum, item) => sum + item.summary.errors, 0);
  const warnings = servers.reduce((sum, item) => sum + item.summary.warnings, 0);
  const infos = servers.reduce((sum, item) => sum + item.summary.infos, 0);
  return {
    schemaVersion: 1,
    generator: { name: "mcp-probe", version: PACKAGE_VERSION },
    generatedAt: new Date().toISOString(),
    configPath: configPath ?? "",
    servers,
    grade: worstGrade(servers.map((item) => item.grade)),
    summary: { errors, warnings, infos, servers: servers.length },
  };
}

async function loadDiffTarget(
  positionals: string[],
  dashArgs: string[],
  flags: ReturnType<typeof parseArgv>["flags"],
  options: ProbeOptions,
): Promise<AuditReport> {
  const maybeFile = positionals[0];
  if (maybeFile && maybeFile.endsWith(".json") && dashArgs.length === 0 && !flags.configPath) {
    try {
      await access(maybeFile);
      const { readFile } = await import("node:fs/promises");
      const parsed = JSON.parse(await readFile(maybeFile, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && ("tools" in parsed || "servers" in parsed)) {
        return coerceAuditReport(parsed, maybeFile);
      }
    } catch {
      // Fall through and treat as a live config/command target.
    }
  }
  const targets = await resolveTargets({
    target: maybeFile,
    dashArgs,
    configPath: flags.configPath,
    serverName: flags.serverName,
    headers: flags.headers,
  });
  const target = targets[0];
  if (!target) throw new UsageError("diff requires a target server");
  return auditTarget(target, options);
}

async function resolveCallTarget(parsed: ReturnType<typeof parseArgv>): Promise<{
  target: TargetDescriptor;
  toolName: string;
}> {
  const toolFromFlag = parsed.flags.toolName;
  if (parsed.dashArgs.length > 0 || parsed.flags.configPath) {
    const toolName = toolFromFlag ?? parsed.positionals[0];
    if (!toolName) throw new UsageError("call requires a tool name");
    const targets = await resolveTargets({
      target: undefined,
      dashArgs: parsed.dashArgs,
      configPath: parsed.flags.configPath,
      serverName: parsed.flags.serverName,
      headers: parsed.flags.headers,
    });
    const target = targets[0];
    if (!target) throw new UsageError("call requires a target");
    return { target, toolName };
  }

  if (parsed.positionals.length >= 2) {
    const targetName = parsed.positionals[0] ?? "";
    const toolName = toolFromFlag ?? parsed.positionals[1] ?? "";
    const targets = await resolveTargets({
      target: targetName,
      dashArgs: [],
      configPath: parsed.flags.configPath,
      serverName: parsed.flags.serverName,
      headers: parsed.flags.headers,
    });
    const target = targets[0];
    if (!target) throw new UsageError("call requires a target");
    return { target, toolName };
  }

  throw new UsageError("Usage: mcp-probe call <target> <toolName> [--args '{...}']");
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const exitCode = error instanceof ProbeError ? error.exitCode : 2;
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`mcp-probe: ${message}\n`);
    process.exitCode = exitCode;
  });
