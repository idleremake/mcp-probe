import { writeFile } from "node:fs/promises";
import { renderJson } from "./report/json.js";
import { renderAuditMarkdown, renderDiffMarkdown } from "./report/markdown.js";
import { renderSarif } from "./report/sarif.js";
import {
  renderAuditTerminal,
  renderCallTerminal,
  renderDiffTerminal,
  renderFuzzTerminal,
} from "./report/terminal.js";
import type { AuditReport, CallReport, DiffReport, FuzzReport, MultiAuditReport, OutputFormat } from "./types.js";

export function formatAudit(report: AuditReport | MultiAuditReport, format: OutputFormat): string {
  if (format === "json") return renderJson(report);
  if (format === "markdown") return renderAuditMarkdown(report);
  if (format === "sarif") return renderSarif(report);
  return renderAuditTerminal(report);
}

export function formatDiff(report: DiffReport, format: OutputFormat): string {
  if (format === "json") return renderJson(report);
  if (format === "markdown") return renderDiffMarkdown(report);
  if (format === "sarif") {
    return renderJson(report);
  }
  return renderDiffTerminal(report);
}

export function formatCall(report: CallReport, format: OutputFormat): string {
  if (format === "json" || format === "sarif") return renderJson(report);
  if (format === "markdown") {
    return `# tools/call ${report.tool}\n\n- latency: ${report.latencyMs} ms\n- tokens: ${report.responseTokens}\n- error: ${report.isError}\n\n\`\`\`json\n${JSON.stringify(report.result, null, 2)}\n\`\`\`\n`;
  }
  return renderCallTerminal(report);
}

export function formatFuzz(report: FuzzReport, format: OutputFormat): string {
  if (format === "json" || format === "sarif") return renderJson(report);
  if (format === "markdown") {
    const rows = report.cases.map((item) => `| ${item.ok ? "pass" : "fail"} | ${item.tool} | ${item.caseName} | ${item.detail} |`);
    return `# fuzz ${report.target}\n\n${report.passed} passed, ${report.failed} failed\n\n| Result | Tool | Case | Detail |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n`;
  }
  return renderFuzzTerminal(report);
}

export async function saveBaseline(filePath: string, report: AuditReport | MultiAuditReport): Promise<void> {
  await writeFile(filePath, renderJson(report), "utf8");
}

export function auditFailed(
  report: AuditReport | MultiAuditReport,
  failOn: "error" | "warn",
): boolean {
  const issues = "servers" in report ? report.servers.flatMap((server) => server.issues) : report.issues;
  const overBudget = "servers" in report
    ? report.servers.some((server) => server.tokens.overBudget)
    : report.tokens.overBudget;
  if (overBudget) return true;
  if (failOn === "warn") return issues.some((issue) => issue.severity === "error" || issue.severity === "warn");
  return issues.some((issue) => issue.severity === "error");
}
