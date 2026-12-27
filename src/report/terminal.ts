import { color, gradeColor, severityColor } from "../util/color.js";
import type { AuditReport, CallReport, DiffReport, FuzzReport, LintIssue, MultiAuditReport } from "../types.js";

export function renderAuditTerminal(report: AuditReport | MultiAuditReport): string {
  if ("servers" in report) {
    const blocks = [
      `${color.bold("mcp-probe")}  ${color.dim("audit")}  ${report.configPath}`,
      `  ${color.dim("Grade")}   ${gradeColor(report.grade, report.grade)}   ${report.summary.servers} servers`,
      `  ${color.dim("Lint")}    ${report.summary.errors} errors · ${report.summary.warnings} warnings · ${report.summary.infos} info`,
      "",
    ];
    for (const server of report.servers) {
      blocks.push(renderSingle(server, true));
      blocks.push("");
    }
    return `${blocks.join("\n")}\n`;
  }
  return `${renderSingle(report, false)}\n`;
}

function renderSingle(report: AuditReport, nested: boolean): string {
  const indent = nested ? "  " : "";
  const title = nested
    ? `${indent}${color.bold(report.server.name ?? report.target.serverName ?? report.target.label)}`
    : `${color.bold("mcp-probe")}  ${color.dim("audit")}  ${report.target.label}`;
  const caps = Object.keys(report.server.capabilities ?? {}).join(", ") || "none";
  const lines = [
    title,
    "",
    `${indent}  ${color.dim("Grade")}     ${gradeColor(report.grade, color.bold(report.grade))}`,
    `${indent}  ${color.dim("Server")}    ${report.server.name ?? "unknown"} ${report.server.version ?? ""}`.trimEnd(),
    `${indent}  ${color.dim("Proto")}     ${report.server.protocolVersion ?? "unknown"}`,
    `${indent}  ${color.dim("Caps")}      ${caps}`,
    `${indent}  ${color.dim("Transport")} ${report.diagnostics.kind}${report.diagnostics.stdoutNoise ? color.red("  stdout noise") : ""}`,
    "",
    `${indent}  ${color.bold("Timing")}`,
    `${indent}    spawn/connect   ${padMs(report.timing.connectMs)}`,
    `${indent}    initialize      ${padMs(report.timing.initializeMs)}`,
    `${indent}    tools/list      ${padMs(report.timing.toolsListMs)}`,
  ];
  if (report.timing.resourcesListMs !== undefined) {
    lines.push(`${indent}    resources/list  ${padMs(report.timing.resourcesListMs)}`);
  }
  if (report.timing.promptsListMs !== undefined) {
    lines.push(`${indent}    prompts/list    ${padMs(report.timing.promptsListMs)}`);
  }

  lines.push("");
  lines.push(`${indent}  ${color.bold("Tokens")}  ${report.tokens.total.toLocaleString("en-US")}   ${color.dim(`${report.tokens.windows["128k"]}% of 128k · ${report.tokens.windows["200k"]}% of 200k`)}`);
  lines.push(`${indent}    ${tokenBar(report.tokens.total, report.tokens.budget)}`);
  if (report.tokens.budget !== undefined) {
    const status = report.tokens.overBudget ? color.red("over budget") : color.green("within budget");
    lines.push(`${indent}    budget ${report.tokens.budget} · ${status}`);
  }

  lines.push("");
  lines.push(`${indent}  ${color.bold("Heaviest tools")}`);
  if (report.tokens.tools.length === 0) {
    lines.push(`${indent}    ${color.dim("none")}`);
  } else {
    for (const tool of report.tokens.tools.slice(0, 8)) {
      lines.push(
        `${indent}    ${tool.name.padEnd(28).slice(0, 28)} ${String(tool.tokens).padStart(6)}  ${color.dim(`${tool.percentOfServer}%`)}`,
      );
    }
  }

  lines.push("");
  lines.push(
    `${indent}  ${color.bold("Lint")}  ${report.summary.errors} errors · ${report.summary.warnings} warnings · ${report.summary.infos} info`,
  );
  if (report.issues.length === 0) {
    lines.push(`${indent}    ${color.green("clean")}`);
  } else {
    for (const issue of groupIssues(report.issues)) {
      const tag = severityColor(issue.severity, issue.severity.toUpperCase().padEnd(5));
      const tool = issue.tool ? color.dim(` ${issue.tool}`) : "";
      lines.push(`${indent}    ${tag}  ${issue.ruleId}${tool}`);
      lines.push(`${indent}           ${issue.message}`);
      lines.push(`${indent}           ${color.dim(issue.hint)}`);
    }
  }
  return lines.join("\n");
}

export function renderDiffTerminal(report: DiffReport): string {
  const delta = report.tokenDelta.delta;
  const deltaText = `${delta > 0 ? "+" : ""}${delta} tokens (${report.tokenDelta.percent}%)`;
  const lines = [
    `${color.bold("mcp-probe")}  ${color.dim("diff")}`,
    `  baseline  ${report.baselineLabel}`,
    `  target    ${report.targetLabel}`,
    `  tokens    ${report.tokenDelta.baseline} → ${report.tokenDelta.current}  ${delta === 0 ? color.dim(deltaText) : delta > 0 ? color.yellow(deltaText) : color.green(deltaText)}`,
    "",
    `  ${color.bold("Added")}    ${report.addedTools.join(", ") || color.dim("none")}`,
    `  ${color.bold("Removed")}  ${report.removedTools.join(", ") || color.dim("none")}`,
    "",
    `  ${color.bold("Schema changes")}`,
  ];
  if (report.schemaChanges.length === 0) {
    lines.push(`    ${color.dim("none")}`);
  } else {
    for (const change of report.schemaChanges) {
      const mark = change.breaking ? color.red("BREAKING") : color.dim("change  ");
      lines.push(`    ${mark}  ${change.tool}  ${change.detail}`);
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export function renderCallTerminal(report: CallReport): string {
  const status = report.isError ? color.red("error") : color.green("ok");
  return [
    `${color.bold("mcp-probe")}  ${color.dim("call")}  ${report.tool}`,
    `  status    ${status}`,
    `  latency   ${report.latencyMs} ms`,
    `  tokens    ${report.responseTokens}`,
    "",
    JSON.stringify(report.result, null, 2),
    "",
  ].join("\n");
}

export function renderFuzzTerminal(report: FuzzReport): string {
  const lines = [
    `${color.bold("mcp-probe")}  ${color.dim("fuzz")}  ${report.target}`,
    `  ${report.passed} passed · ${report.failed} failed`,
    "",
  ];
  for (const item of report.cases) {
    const mark = item.ok ? color.green("PASS") : color.red("FAIL");
    lines.push(`  ${mark}  ${item.tool}  ${item.caseName}  ${color.dim(`${item.latencyMs} ms`)}`);
    if (!item.ok) lines.push(`         ${item.detail}`);
  }
  lines.push("");
  return lines.join("\n");
}

function padMs(ms: number): string {
  return `${String(ms).padStart(5)} ms`;
}

function tokenBar(total: number, budget?: number): string {
  const width = 20;
  const denom = budget && budget > 0 ? budget : 128_000;
  const filled = Math.max(0, Math.min(width, Math.round((total / denom) * width)));
  const bar = `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
  if (budget && total > budget) return color.red(bar);
  if (total / denom > 0.8) return color.yellow(bar);
  return color.cyan(bar);
}

function groupIssues(issues: LintIssue[]): LintIssue[] {
  const order = { error: 0, warn: 1, info: 2 };
  return [...issues].sort((a, b) => order[a.severity] - order[b.severity] || a.ruleId.localeCompare(b.ruleId));
}
