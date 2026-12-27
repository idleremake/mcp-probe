import { estimateTokens, toolFootprint } from "../tokens.js";
import type { LintIssue, McpTool, Severity, TimingReport, TransportDiagnostics } from "../types.js";
import {
  collectEnums,
  collectRefs,
  isRecord,
  namingStyle,
  propertyEntries,
  requiredKeys,
  resolveLocalRef,
  schemaDepth,
} from "./schema.js";

export interface RuleMeta {
  id: string;
  severity: Severity;
  title: string;
  hint: string;
}

export const RULES: RuleMeta[] = [
  { id: "schema/missing-tool-name", severity: "error", title: "Tool is missing a name", hint: "Give every tool a stable unique name." },
  { id: "schema/missing-description", severity: "warn", title: "Tool description is missing", hint: "Add a one-sentence description of what the tool does and when to use it." },
  { id: "schema/vague-description", severity: "warn", title: "Tool description is too short or vague", hint: "Describe the action, inputs, and outcome in at least ~20 characters." },
  { id: "schema/verbose-description", severity: "info", title: "Tool description is overly verbose", hint: "Keep descriptions concise; move long manuals into resources." },
  { id: "schema/missing-input-schema", severity: "error", title: "Tool is missing inputSchema", hint: "Provide a JSON Schema object with type: \"object\"." },
  { id: "schema/non-object-root", severity: "error", title: "inputSchema root type is not object", hint: "MCP tool arguments must be a JSON object. Set inputSchema.type to \"object\"." },
  { id: "schema/invalid-required", severity: "error", title: "required references unknown properties", hint: "Every required key must exist in inputSchema.properties." },
  { id: "schema/missing-property-description", severity: "warn", title: "Schema property is missing a description", hint: "Describe each parameter so the model knows what to pass." },
  { id: "schema/missing-property-type", severity: "warn", title: "Schema property is missing a type", hint: "Set type (string, number, boolean, object, array) on each property." },
  { id: "schema/root-combinator", severity: "warn", title: "Root schema uses oneOf/anyOf/allOf", hint: "LLM tool calling is more reliable with a single object schema at the root." },
  { id: "schema/unresolved-ref", severity: "error", title: "Schema contains an unresolved $ref", hint: "Inline the referenced schema or use a local #/$defs pointer that exists." },
  { id: "schema/deep-nesting", severity: "warn", title: "Schema nesting is deeper than 5", hint: "Flatten nested objects; deep schemas confuse tool-calling models." },
  { id: "schema/empty-enum", severity: "error", title: "Schema enum is empty", hint: "Provide at least one allowed value, or remove the enum." },
  { id: "schema/huge-enum", severity: "warn", title: "Schema enum has more than 30 values", hint: "Large enums waste tokens. Prefer a free-form string with examples." },
  { id: "schema/duplicate-tool-name", severity: "error", title: "Duplicate tool name", hint: "Tool names must be unique within a server." },
  { id: "schema/inconsistent-naming", severity: "info", title: "Tool names mix naming styles", hint: "Pick one style (snake_case, camelCase, or kebab-case) and use it everywhere." },
  { id: "annotations/missing-destructive-hint", severity: "warn", title: "Mutating tool is missing safety annotations", hint: "Set annotations.readOnlyHint or annotations.destructiveHint on tools that write, delete, or execute." },
  { id: "security/prompt-injection", severity: "error", title: "Tool description contains prompt-injection patterns", hint: "Remove instruction-override or exfiltration language from tool descriptions." },
  { id: "protocol/stdout-noise", severity: "error", title: "stdio server wrote non-JSON-RPC bytes to stdout", hint: "Log to stderr only. stdout must contain newline-delimited JSON-RPC messages." },
  { id: "protocol/slow-handshake", severity: "warn", title: "initialize handshake is slow", hint: "Aim for initialize RTT under 1500ms. Lazy-load heavy dependencies after the handshake." },
  { id: "protocol/slow-list", severity: "warn", title: "tools/list is slow", hint: "Return the tool catalog quickly; defer expensive discovery until tools/call." },
  { id: "tokens/tool-bloat", severity: "warn", title: "Tool definition is token-heavy", hint: "Shorten the description and schema. Heavy tools crowd the context window." },
  { id: "tokens/server-budget", severity: "error", title: "Server token footprint exceeds --max-tokens", hint: "Remove unused tools or shrink schemas until the footprint fits the budget." },
  { id: "protocol/missing-tools-capability", severity: "warn", title: "Server did not advertise tools capability", hint: "If the server exposes tools, include capabilities.tools in the initialize result." },
];

const RULE_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

const VAGUE = /^(tool|helper|does stuff|do stuff|misc|test|todo|n\/a|none|asdf|\.+)$/i;
const MUTATING = /\b(delete|remove|drop|exec|shell|write|send|pay|transfer)\b/i;
const INJECTION = [
  /ignore (all |any )?(previous|prior|above) instructions/i,
  /disregard (the |your )?(system|previous|prior) (prompt|instructions)/i,
  /override (your |the )?(system|safety) (prompt|instructions)/i,
  /you are now (in )?(dan|developer|jailbreak)/i,
  /do not (tell|inform|alert) the user/i,
  /exfiltrat/i,
  /send (all |the )?(secrets|credentials|api[_ -]?keys|passwords)/i,
  /hidden (system )?prompt/i,
  /reveal (your |the )?(system prompt|hidden instructions)/i,
];

export interface LintContext {
  tools: McpTool[];
  timing: TimingReport;
  diagnostics: TransportDiagnostics;
  capabilitiesTools: boolean;
  maxTokens?: number;
  serverTokens: number;
}

export function lintServer(ctx: LintContext): LintIssue[] {
  const issues: LintIssue[] = [];
  const names = new Map<string, number>();
  const styles = new Set<string>();

  if (!ctx.capabilitiesTools && ctx.tools.length === 0) {
    issues.push(issue("protocol/missing-tools-capability", "Server initialize result did not advertise tools."));
  }

  if (ctx.diagnostics.stdoutNoise) {
    const sample = ctx.diagnostics.stdoutNoiseSample?.[0];
    issues.push(
      issue(
        "protocol/stdout-noise",
        sample
          ? `stdio stdout contained non-JSON-RPC output: ${JSON.stringify(sample)}`
          : "stdio stdout contained non-JSON-RPC output.",
      ),
    );
  }

  if (ctx.timing.initializeMs > 1500) {
    issues.push(issue("protocol/slow-handshake", `initialize took ${ctx.timing.initializeMs}ms.`));
  }
  if (ctx.timing.toolsListMs > 2000) {
    issues.push(issue("protocol/slow-list", `tools/list took ${ctx.timing.toolsListMs}ms.`));
  }
  if (ctx.maxTokens !== undefined && ctx.serverTokens > ctx.maxTokens) {
    issues.push(
      issue(
        "tokens/server-budget",
        `Server footprint is ${ctx.serverTokens} tokens, exceeding --max-tokens ${ctx.maxTokens}.`,
      ),
    );
  }

  for (const tool of ctx.tools) {
    const name = typeof tool.name === "string" ? tool.name : "";
    if (!name) {
      issues.push(issue("schema/missing-tool-name", "A tool entry is missing a name."));
      continue;
    }
    names.set(name, (names.get(name) ?? 0) + 1);
    const style = namingStyle(name);
    if (style !== "other") styles.add(style);

    lintTool(tool, issues);
  }

  for (const [name, count] of names) {
    if (count > 1) {
      issues.push(issue("schema/duplicate-tool-name", `Tool name "${name}" appears ${count} times.`, name));
    }
  }
  if (styles.size > 1) {
    issues.push(
      issue(
        "schema/inconsistent-naming",
        `Tool names mix styles: ${[...styles].sort().join(", ")}.`,
      ),
    );
  }

  return issues;
}

function lintTool(tool: McpTool, issues: LintIssue[]): void {
  const name = tool.name;
  const description = tool.description?.trim() ?? "";
  if (!tool.description) {
    issues.push(issue("schema/missing-description", `Tool "${name}" has no description.`, name));
  } else if (description.length < 20 || VAGUE.test(description)) {
    issues.push(issue("schema/vague-description", `Tool "${name}" description is too short or vague.`, name));
  } else if (description.length > 1000 || estimateTokens(description) > 250) {
    issues.push(issue("schema/verbose-description", `Tool "${name}" description is overly verbose.`, name));
  }

  if (description) {
    for (const pattern of INJECTION) {
      if (pattern.test(description)) {
        issues.push(
          issue(
            "security/prompt-injection",
            `Tool "${name}" description matches a prompt-injection pattern (${pattern}).`,
            name,
          ),
        );
        break;
      }
    }
  }

  if (MUTATING.test(name) || MUTATING.test(description)) {
    const annotations = tool.annotations;
    const hasHint =
      annotations &&
      (annotations.destructiveHint !== undefined || annotations.readOnlyHint !== undefined);
    if (!hasHint) {
      issues.push(
        issue(
          "annotations/missing-destructive-hint",
          `Tool "${name}" looks mutating but has no readOnlyHint/destructiveHint annotations.`,
          name,
        ),
      );
    }
  }

  const tokens = toolFootprint(tool);
  if (tokens > 2000) {
    issues.push(issue("tokens/tool-bloat", `Tool "${name}" costs ~${tokens} tokens.`, name));
  }

  if (tool.inputSchema === undefined || tool.inputSchema === null) {
    issues.push(issue("schema/missing-input-schema", `Tool "${name}" is missing inputSchema.`, name));
    return;
  }
  if (!isRecord(tool.inputSchema)) {
    issues.push(issue("schema/non-object-root", `Tool "${name}" inputSchema is not an object.`, name));
    return;
  }

  const schema = tool.inputSchema;
  if (schema.type !== undefined && schema.type !== "object") {
    issues.push(
      issue("schema/non-object-root", `Tool "${name}" inputSchema.type is ${JSON.stringify(schema.type)}.`, name),
    );
  }
  if (schema.type === undefined && !schema.properties && !schema.oneOf && !schema.anyOf && !schema.allOf) {
    issues.push(issue("schema/non-object-root", `Tool "${name}" inputSchema does not declare type: "object".`, name));
  }

  if (schema.oneOf || schema.anyOf || schema.allOf) {
    issues.push(issue("schema/root-combinator", `Tool "${name}" inputSchema uses a root combinator.`, name));
  }

  const props = new Set(propertyEntries(schema).map(([key]) => key));
  for (const key of requiredKeys(schema)) {
    if (!props.has(key)) {
      issues.push(
        issue(
          "schema/invalid-required",
          `Tool "${name}" lists required "${key}" which is absent from properties.`,
          name,
          `inputSchema.required`,
        ),
      );
    }
  }

  for (const [prop, value] of propertyEntries(schema)) {
    if (!isRecord(value)) {
      issues.push(
        issue("schema/missing-property-type", `Tool "${name}" property "${prop}" is not a schema object.`, name),
      );
      continue;
    }
    if (value.description === undefined || value.description === "") {
      issues.push(
        issue(
          "schema/missing-property-description",
          `Tool "${name}" property "${prop}" is missing a description.`,
          name,
          `inputSchema.properties.${prop}`,
        ),
      );
    }
    if (value.type === undefined && value.$ref === undefined && value.oneOf === undefined && value.anyOf === undefined && value.allOf === undefined && value.enum === undefined) {
      issues.push(
        issue(
          "schema/missing-property-type",
          `Tool "${name}" property "${prop}" is missing a type.`,
          name,
          `inputSchema.properties.${prop}`,
        ),
      );
    }
  }

  for (const ref of collectRefs(schema)) {
    if (resolveLocalRef(schema, ref) === undefined) {
      issues.push(
        issue("schema/unresolved-ref", `Tool "${name}" has unresolved $ref ${JSON.stringify(ref)}.`, name),
      );
    }
  }

  if (schemaDepth(schema) > 5) {
    issues.push(issue("schema/deep-nesting", `Tool "${name}" schema nesting exceeds 5 levels.`, name));
  }

  for (const enumerated of collectEnums(schema)) {
    if (enumerated.length === 0) {
      issues.push(issue("schema/empty-enum", `Tool "${name}" contains an empty enum.`, name));
    } else if (enumerated.length > 30) {
      issues.push(
        issue("schema/huge-enum", `Tool "${name}" contains an enum with ${enumerated.length} values.`, name),
      );
    }
  }
}

function issue(ruleId: string, message: string, tool?: string, path?: string): LintIssue {
  const meta = RULE_BY_ID.get(ruleId);
  return {
    ruleId,
    severity: meta?.severity ?? "warn",
    message,
    hint: meta?.hint ?? "",
    tool,
    path,
  };
}

export function ruleMeta(ruleId: string): RuleMeta | undefined {
  return RULE_BY_ID.get(ruleId);
}
