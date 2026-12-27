/**
 * cl100k-style token estimator. Uses the GPT-4 pretokenization regex, then
 * approximates BPE splits on longer pieces. Deterministic and dependency-free.
 */
const CL100K_PAT =
  /'s|'t|'re|'ve|'m|'ll|'d|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/giu;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const parts = text.match(CL100K_PAT);
  if (!parts) return Math.max(1, Math.ceil(text.length / 4));
  let tokens = 0;
  for (const part of parts) {
    if (part.length <= 3) {
      tokens += 1;
    } else if (/^\s+$/.test(part)) {
      tokens += 1;
    } else {
      tokens += Math.max(1, Math.ceil(part.length / 4));
    }
  }
  return tokens;
}

export function estimateJsonTokens(value: unknown): number {
  return estimateTokens(stableStringify(value));
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      out[key] = sortKeys(obj[key]);
    }
    return out;
  }
  return value;
}

export function toolFootprint(tool: {
  name: string;
  description?: string;
  inputSchema?: unknown;
}): number {
  return estimateJsonTokens({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? {},
  });
}

export function percentOfWindow(tokens: number, window: number): number {
  if (window <= 0) return 0;
  return Math.round((tokens / window) * 10000) / 100;
}
