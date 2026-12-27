import { lintServer } from "./lint/rules.js";
import { McpClient, hasCapability } from "./protocol/client.js";
import { percentOfWindow, toolFootprint } from "./tokens.js";
import { openTransport } from "./transports/index.js";
import { gradeFromIssues, summarizeIssues } from "./grade.js";
import {
  PACKAGE_VERSION,
  type AuditReport,
  type McpTool,
  type ProbeOptions,
  type TargetDescriptor,
  type TokenReport,
} from "./types.js";

export async function auditTarget(target: TargetDescriptor, options: ProbeOptions): Promise<AuditReport> {
  const { transport, connectMs } = await openTransport(target, options.timeoutMs);
  try {
    const client = new McpClient(transport, options.timeoutMs);
    const { initialize, initializeMs } = await client.handshake();
    const listed = hasCapability(initialize.capabilities, "tools")
      ? await client.listTools()
      : { tools: [] as McpTool[], ms: 0 };

    const resources = hasCapability(initialize.capabilities, "resources")
      ? await client.listResources()
      : { resources: [], ms: undefined };
    const prompts = hasCapability(initialize.capabilities, "prompts")
      ? await client.listPrompts()
      : { prompts: [], ms: undefined };

    const tokens = buildTokenReport(listed.tools, options.maxTokens);
    const timing = {
      connectMs,
      initializeMs,
      toolsListMs: listed.ms,
      resourcesListMs: resources.ms,
      promptsListMs: prompts.ms,
    };
    const diagnostics = transport.diagnostics();
    const issues = lintServer({
      tools: listed.tools,
      timing,
      diagnostics,
      capabilitiesTools: hasCapability(initialize.capabilities, "tools"),
      maxTokens: options.maxTokens,
      serverTokens: tokens.total,
    });
    const summary = summarizeIssues(issues);

    return {
      schemaVersion: 1,
      generator: { name: "mcp-probe", version: PACKAGE_VERSION },
      generatedAt: new Date().toISOString(),
      target,
      server: {
        name: initialize.serverInfo?.name,
        version: initialize.serverInfo?.version,
        protocolVersion: initialize.protocolVersion,
        capabilities: initialize.capabilities,
        instructions: initialize.instructions,
      },
      timing,
      diagnostics,
      tools: listed.tools,
      resources: resources.resources,
      prompts: prompts.prompts,
      tokens,
      issues,
      grade: gradeFromIssues(issues),
      summary: {
        ...summary,
        tools: listed.tools.length,
        resources: resources.resources.length,
        prompts: prompts.prompts.length,
      },
    };
  } finally {
    await transport.close();
  }
}

export function buildTokenReport(tools: McpTool[], budget?: number): TokenReport {
  const perTool = tools.map((tool) => ({
    name: tool.name,
    tokens: toolFootprint(tool),
  }));
  const total = perTool.reduce((sum, item) => sum + item.tokens, 0);
  const ranked = [...perTool]
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
    .map((item) => ({
      ...item,
      percentOfServer: total === 0 ? 0 : Math.round((item.tokens / total) * 1000) / 10,
    }));
  return {
    total,
    tools: ranked,
    windows: {
      "128k": percentOfWindow(total, 128_000),
      "200k": percentOfWindow(total, 200_000),
    },
    budget,
    overBudget: budget !== undefined ? total > budget : false,
  };
}
