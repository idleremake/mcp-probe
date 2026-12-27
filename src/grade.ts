import type { HealthGrade, LintIssue } from "./types.js";

export function summarizeIssues(issues: LintIssue[]): { errors: number; warnings: number; infos: number } {
  return {
    errors: issues.filter((issue) => issue.severity === "error").length,
    warnings: issues.filter((issue) => issue.severity === "warn").length,
    infos: issues.filter((issue) => issue.severity === "info").length,
  };
}

export function gradeFromIssues(issues: LintIssue[]): HealthGrade {
  const { errors, warnings, infos } = summarizeIssues(issues);
  const score = Math.max(0, 100 - errors * 18 - warnings * 5 - infos * 1);
  if (errors >= 3 || score < 50) return "F";
  if (errors > 0 || score < 65) return "D";
  if (score < 80) return "C";
  if (score < 92) return "B";
  return "A";
}

export function worstGrade(grades: HealthGrade[]): HealthGrade {
  const order: HealthGrade[] = ["A", "B", "C", "D", "F"];
  return grades.reduce((worst, grade) => (order.indexOf(grade) > order.indexOf(worst) ? grade : worst), "A");
}
