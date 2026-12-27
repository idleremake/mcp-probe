import type { AuditReport, CallReport, DiffReport, FuzzReport, MultiAuditReport } from "../types.js";

export function renderJson(value: AuditReport | MultiAuditReport | DiffReport | CallReport | FuzzReport): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
