import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fixture, runCli } from "./helpers.js";

test("diff reports added tools, breaking schema changes, and token delta", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mcp-probe-diff-"));
  const baselinePath = path.join(dir, "baseline.json");
  const currentPath = path.join(dir, "current.json");

  const baseline = {
    schemaVersion: 1,
    generator: { name: "mcp-probe", version: "0.1.0" },
    generatedAt: new Date().toISOString(),
    target: { kind: "stdio", label: "baseline" },
    server: { name: "demo" },
    timing: { connectMs: 1, initializeMs: 1, toolsListMs: 1 },
    diagnostics: { kind: "stdio", stdoutNoise: false },
    tools: [
      {
        name: "echo",
        description: "Echo text back to the caller for connectivity checks.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string", description: "Text to echo." } },
          required: ["text"],
        },
      },
      {
        name: "legacy",
        description: "A tool that will disappear in the current snapshot.",
        inputSchema: { type: "object", properties: {} },
      },
    ],
    resources: [],
    prompts: [],
    tokens: { total: 40, tools: [], windows: { "128k": 0, "200k": 0 }, overBudget: false },
    issues: [],
    grade: "A",
    summary: { errors: 0, warnings: 0, infos: 0, tools: 2, resources: 0, prompts: 0 },
  };

  const current = structuredClone(baseline);
  current.tools = [
    {
      name: "echo",
      description: "Echo text back to the caller for connectivity checks.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "number", description: "Now a number." },
          locale: { type: "string", description: "Locale code." },
        },
        required: ["text", "locale"],
      },
    },
    {
      name: "search",
      description: "Search the corpus and return matching document titles.",
      inputSchema: { type: "object", properties: {} },
    },
  ];
  current.tokens.total = 55;

  await writeFile(baselinePath, JSON.stringify(baseline, null, 2));
  await writeFile(currentPath, JSON.stringify(current, null, 2));

  const result = await runCli(["diff", "--json", "--fail-on-breaking", "--max-token-delta", "5", baselinePath, currentPath]);
  assert.equal(result.code, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.addedTools, ["search"]);
  assert.deepEqual(report.removedTools, ["legacy"]);
  assert.equal(report.tokenDelta.delta, 15);
  assert.equal(report.breaking, true);
  const kinds = new Set(report.schemaChanges.map((change) => change.kind));
  assert.ok(kinds.has("type-changed"));
  assert.ok(kinds.has("required-added"));
});

test("call invokes a tool and reports latency plus tokens", async () => {
  const result = await runCli([
    "call",
    "--json",
    "--args",
    '{"text":"hello-probe"}',
    "echo",
    "--",
    "node",
    fixture("clean-stdio.mjs"),
  ]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.tool, "echo");
  assert.ok(report.latencyMs >= 0);
  assert.ok(report.responseTokens > 0);
  assert.equal(report.result.content[0].text, "hello-probe");
});

test("fuzz checks read-only tools and reports clean protocol errors", async () => {
  const result = await runCli(["fuzz", "--json", "--", "node", fixture("clean-stdio.mjs")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.ok(report.cases.length >= 3);
  assert.equal(report.failed, 0);
});

test("help and version succeed", async () => {
  const help = await runCli(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /mcp-probe/);
  const version = await runCli(["--version"]);
  assert.equal(version.code, 0);
  assert.match(version.stdout, /0\.1\.0/);
});
