export type Severity = "error" | "warn" | "info";
export type HealthGrade = "A" | "B" | "C" | "D" | "F";
export type OutputFormat = "terminal" | "json" | "markdown" | "sarif";
export type FailOn = "error" | "warn";
export type TransportKind = "stdio" | "http" | "sse";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: JsonRpcError;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: ToolAnnotations;
}

export interface McpResource {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface McpPrompt {
  name: string;
  description?: string;
  arguments?: unknown;
}

export interface ServerCapabilities {
  tools?: unknown;
  resources?: unknown;
  prompts?: unknown;
  logging?: unknown;
  completions?: unknown;
  experimental?: unknown;
  [key: string]: unknown;
}

export interface InitializeResult {
  protocolVersion: string;
  capabilities: ServerCapabilities;
  serverInfo?: { name?: string; version?: string };
  instructions?: string;
}

export interface LintIssue {
  ruleId: string;
  severity: Severity;
  message: string;
  hint: string;
  tool?: string;
  path?: string;
}

export interface ToolTokenCost {
  name: string;
  tokens: number;
  percentOfServer: number;
}

export interface TokenReport {
  total: number;
  tools: ToolTokenCost[];
  windows: {
    "128k": number;
    "200k": number;
  };
  budget?: number;
  overBudget: boolean;
}

export interface TimingReport {
  connectMs: number;
  initializeMs: number;
  toolsListMs: number;
  resourcesListMs?: number;
  promptsListMs?: number;
}

export interface TransportDiagnostics {
  kind: TransportKind;
  stdoutNoise: boolean;
  stdoutNoiseSample?: string[];
  stderr?: string;
}

export interface TargetDescriptor {
  kind: "stdio" | "http" | "config";
  label: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  cwd?: string;
  configPath?: string;
  serverName?: string;
}

export interface AuditReport {
  schemaVersion: 1;
  generator: { name: "mcp-probe"; version: string };
  generatedAt: string;
  target: TargetDescriptor;
  server: {
    name?: string;
    version?: string;
    protocolVersion?: string;
    capabilities?: ServerCapabilities;
    instructions?: string;
  };
  timing: TimingReport;
  diagnostics: TransportDiagnostics;
  tools: McpTool[];
  resources: McpResource[];
  prompts: McpPrompt[];
  tokens: TokenReport;
  issues: LintIssue[];
  grade: HealthGrade;
  summary: {
    errors: number;
    warnings: number;
    infos: number;
    tools: number;
    resources: number;
    prompts: number;
  };
}

export interface MultiAuditReport {
  schemaVersion: 1;
  generator: { name: "mcp-probe"; version: string };
  generatedAt: string;
  configPath: string;
  servers: AuditReport[];
  grade: HealthGrade;
  summary: {
    errors: number;
    warnings: number;
    infos: number;
    servers: number;
  };
}

export interface SchemaChange {
  tool: string;
  kind:
    | "required-added"
    | "property-removed"
    | "type-changed"
    | "required-removed"
    | "property-added";
  breaking: boolean;
  detail: string;
}

export interface DiffReport {
  schemaVersion: 1;
  generator: { name: "mcp-probe"; version: string };
  generatedAt: string;
  baselineLabel: string;
  targetLabel: string;
  addedTools: string[];
  removedTools: string[];
  schemaChanges: SchemaChange[];
  tokenDelta: {
    baseline: number;
    current: number;
    delta: number;
    percent: number;
  };
  breaking: boolean;
}

export interface CallReport {
  tool: string;
  latencyMs: number;
  responseTokens: number;
  isError: boolean;
  result: unknown;
}

export interface FuzzCaseResult {
  tool: string;
  caseName: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
}

export interface FuzzReport {
  target: string;
  cases: FuzzCaseResult[];
  passed: number;
  failed: number;
}

export interface ProbeOptions {
  timeoutMs: number;
  headers: Record<string, string>;
  maxTokens?: number;
}

export const CLIENT_INFO = { name: "mcp-probe", version: "0.1.0" } as const;
export const CLIENT_PROTOCOL_VERSION = "2025-03-26";
export const PACKAGE_VERSION = "0.1.0";
