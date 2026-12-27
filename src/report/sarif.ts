import { RULES } from "../lint/rules.js";
import { PACKAGE_VERSION, type AuditReport, type LintIssue, type MultiAuditReport, type Severity } from "../types.js";

export function renderSarif(report: AuditReport | MultiAuditReport): string {
  const reports = "servers" in report ? report.servers : [report];
  const results = reports.flatMap((item) => item.issues.map((issue) => toResult(item, issue)));
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "mcp-probe",
            version: PACKAGE_VERSION,
            informationUri: "https://github.com/idleremake/mcp-probe",
            rules: RULES.map((rule) => ({
              id: rule.id,
              name: rule.id.replace(/\//g, "."),
              shortDescription: { text: rule.title },
              help: { text: rule.hint },
              defaultConfiguration: { level: sarifLevel(rule.severity) },
            })),
          },
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}

function toResult(report: AuditReport, issue: LintIssue) {
  const uri = issue.tool
    ? `mcp://${encodeURIComponent(report.server.name ?? report.target.label)}/tools/${encodeURIComponent(issue.tool)}`
    : `mcp://${encodeURIComponent(report.server.name ?? report.target.label)}`;
  return {
    ruleId: issue.ruleId,
    level: sarifLevel(issue.severity),
    message: { text: issue.hint ? `${issue.message} ${issue.hint}` : issue.message },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri },
        },
        logicalLocations: issue.tool ? [{ name: issue.tool, kind: "function" }] : undefined,
      },
    ],
  };
}

function sarifLevel(severity: Severity): "error" | "warning" | "note" {
  if (severity === "error") return "error";
  if (severity === "warn") return "warning";
  return "note";
}
