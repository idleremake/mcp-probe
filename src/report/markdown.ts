import type { AuditReport, DiffReport, MultiAuditReport } from "../types.js";

export function renderAuditMarkdown(report: AuditReport | MultiAuditReport): string {
  if ("servers" in report) {
    const parts = [
      `# mcp-probe audit`,
      ``,
      `Config: \`${report.configPath}\`  `,
      `Grade: **${report.grade}** · ${report.summary.servers} servers · ${report.summary.errors} errors · ${report.summary.warnings} warnings`,
      ``,
    ];
    for (const server of report.servers) {
      parts.push(renderSingleMarkdown(server));
      parts.push("");
    }
    return `${parts.join("\n")}\n`;
  }
  return `${renderSingleMarkdown(report)}\n`;
}

function renderSingleMarkdown(report: AuditReport): string {
  const lines = [
    `## ${report.server.name ?? report.target.label}`,
    ``,
    `| Field | Value |`,
    `| --- | --- |`,
    `| Grade | ${report.grade} |`,
    `| Target | ${escapeMd(report.target.label)} |`,
    `| Protocol | ${report.server.protocolVersion ?? "unknown"} |`,
    `| Connect | ${report.timing.connectMs} ms |`,
    `| initialize | ${report.timing.initializeMs} ms |`,
    `| tools/list | ${report.timing.toolsListMs} ms |`,
    `| Tools | ${report.summary.tools} |`,
    `| Tokens | ${report.tokens.total} (${report.tokens.windows["128k"]}% of 128k, ${report.tokens.windows["200k"]}% of 200k) |`,
    `| Stdout noise | ${report.diagnostics.stdoutNoise ? "yes" : "no"} |`,
    ``,
    `### Heaviest tools`,
    ``,
  ];
  if (report.tokens.tools.length === 0) {
    lines.push(`_No tools advertised._`, ``);
  } else {
    lines.push(`| Tool | Tokens | Share |`, `| --- | ---: | ---: |`);
    for (const tool of report.tokens.tools.slice(0, 10)) {
      lines.push(`| ${escapeMd(tool.name)} | ${tool.tokens} | ${tool.percentOfServer}% |`);
    }
    lines.push(``);
  }
  lines.push(`### Lint issues`, ``);
  if (report.issues.length === 0) {
    lines.push(`No issues found.`, ``);
  } else {
    lines.push(`| Severity | Rule | Tool | Message |`, `| --- | --- | --- | --- |`);
    for (const issue of report.issues) {
      lines.push(
        `| ${issue.severity} | \`${issue.ruleId}\` | ${issue.tool ? escapeMd(issue.tool) : ""} | ${escapeMd(issue.message)} |`,
      );
    }
    lines.push(``);
  }
  return lines.join("\n");
}

export function renderDiffMarkdown(report: DiffReport): string {
  const lines = [
    `# mcp-probe diff`,
    ``,
    `Baseline: \`${escapeMd(report.baselineLabel)}\`  `,
    `Target: \`${escapeMd(report.targetLabel)}\`  `,
    `Tokens: ${report.tokenDelta.baseline} → ${report.tokenDelta.current} (${formatDelta(report.tokenDelta.delta)}, ${report.tokenDelta.percent}%)`,
    ``,
    `## Tools`,
    ``,
    `- Added: ${report.addedTools.length ? report.addedTools.map((name) => `\`${name}\``).join(", ") : "none"}`,
    `- Removed: ${report.removedTools.length ? report.removedTools.map((name) => `\`${name}\``).join(", ") : "none"}`,
    ``,
    `## Schema changes`,
    ``,
  ];
  if (report.schemaChanges.length === 0) {
    lines.push(`No schema changes.`);
  } else {
    lines.push(`| Breaking | Tool | Change |`, `| --- | --- | --- |`);
    for (const change of report.schemaChanges) {
      lines.push(`| ${change.breaking ? "yes" : "no"} | ${escapeMd(change.tool)} | ${escapeMd(change.detail)} |`);
    }
  }
  lines.push(``);
  return `${lines.join("\n")}\n`;
}

function escapeMd(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : `${delta}`;
}
