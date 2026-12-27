export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function schemaDepth(schema: unknown, depth = 1, seen = new Set<unknown>()): number {
  if (!schema || typeof schema !== "object") return depth;
  if (seen.has(schema)) return depth;
  seen.add(schema);
  let max = depth;
  if (Array.isArray(schema)) {
    for (const item of schema) max = Math.max(max, schemaDepth(item, depth + 1, seen));
    return max;
  }
  const record = schema as Record<string, unknown>;
  for (const key of ["properties", "patternProperties", "$defs", "definitions"]) {
    const bucket = record[key];
    if (isRecord(bucket)) {
      for (const child of Object.values(bucket)) {
        max = Math.max(max, schemaDepth(child, depth + 1, seen));
      }
    }
  }
  for (const key of ["items", "additionalProperties", "not", "if", "then", "else", "contains"]) {
    if (record[key] !== undefined) max = Math.max(max, schemaDepth(record[key], depth + 1, seen));
  }
  for (const key of ["oneOf", "anyOf", "allOf", "prefixItems"]) {
    if (Array.isArray(record[key])) {
      for (const child of record[key] as unknown[]) {
        max = Math.max(max, schemaDepth(child, depth + 1, seen));
      }
    }
  }
  return max;
}

export function collectRefs(schema: unknown, refs: string[] = [], seen = new Set<unknown>()): string[] {
  if (!schema || typeof schema !== "object") return refs;
  if (seen.has(schema)) return refs;
  seen.add(schema);
  if (Array.isArray(schema)) {
    for (const item of schema) collectRefs(item, refs, seen);
    return refs;
  }
  const record = schema as Record<string, unknown>;
  if (typeof record.$ref === "string") refs.push(record.$ref);
  for (const value of Object.values(record)) collectRefs(value, refs, seen);
  return refs;
}

export function resolveLocalRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const part of parts) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function collectEnums(schema: unknown, found: unknown[][] = [], seen = new Set<unknown>()): unknown[][] {
  if (!schema || typeof schema !== "object") return found;
  if (seen.has(schema)) return found;
  seen.add(schema);
  if (Array.isArray(schema)) {
    for (const item of schema) collectEnums(item, found, seen);
    return found;
  }
  const record = schema as Record<string, unknown>;
  if (Array.isArray(record.enum)) found.push(record.enum);
  for (const value of Object.values(record)) collectEnums(value, found, seen);
  return found;
}

export function namingStyle(name: string): "snake" | "kebab" | "camel" | "pascal" | "other" {
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(name)) return "snake";
  if (/^[A-Za-z][A-Za-z0-9]*(-[A-Za-z0-9]+)+$/.test(name)) return "kebab";
  if (/^[a-z][a-zA-Z0-9]*$/.test(name) && /[A-Z]/.test(name)) return "camel";
  if (/^[A-Z][a-zA-Z0-9]*$/.test(name)) return "pascal";
  if (/^[a-z][a-z0-9]*$/.test(name)) return "other";
  return "other";
}

export function propertyEntries(schema: unknown): Array<[string, unknown]> {
  if (!isRecord(schema) || !isRecord(schema.properties)) return [];
  return Object.entries(schema.properties);
}

export function requiredKeys(schema: unknown): string[] {
  if (!isRecord(schema) || !Array.isArray(schema.required)) return [];
  return schema.required.filter((key): key is string => typeof key === "string");
}
