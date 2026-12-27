const enabled = (): boolean => {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR === "0") return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(process.stdout.isTTY);
};

function wrap(code: string, text: string): string {
  if (!enabled()) return text;
  return `\u001b[${code}m${text}\u001b[0m`;
}

export const color = {
  enabled,
  bold: (text: string) => wrap("1", text),
  dim: (text: string) => wrap("2", text),
  red: (text: string) => wrap("31", text),
  green: (text: string) => wrap("32", text),
  yellow: (text: string) => wrap("33", text),
  blue: (text: string) => wrap("34", text),
  magenta: (text: string) => wrap("35", text),
  cyan: (text: string) => wrap("36", text),
  white: (text: string) => wrap("37", text),
  gray: (text: string) => wrap("90", text),
};

export function gradeColor(grade: string, text: string): string {
  if (grade === "A" || grade === "B") return color.green(text);
  if (grade === "C") return color.yellow(text);
  return color.red(text);
}

export function severityColor(severity: string, text: string): string {
  if (severity === "error") return color.red(text);
  if (severity === "warn") return color.yellow(text);
  return color.cyan(text);
}
