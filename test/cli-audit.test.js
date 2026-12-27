import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fixture, runCli, startHttpFixture } from "./helpers.js";

test("audits a clean stdio server and prints a passing grade", async () => {
  const result = await runCli(["audit", "--json", "--", "node", fixture("clean-stdio.mjs")]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.server.name, "clean-fixture");
  assert.equal(report.summary.tools, 3);
  assert.equal(report.summary.resources, 1);
  assert.equal(report.summary.prompts, 1);
  assert.equal(report.diagnostics.stdoutNoise, false);
  assert.equal(report.grade, "A");
  assert.ok(report.tokens.total > 0);
  assert.ok(report.timing.initializeMs >= 0);
});

test("default command audits a quoted stdio command string", async () => {
  const result = await runCli(["--json", `node ${fixture("clean-stdio.mjs")}`]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.server.name, "clean-fixture");
});

test("detects buggy stdio issues including stdout noise and injection", async () => {
  const result = await runCli(["audit", "--json", "--fail-on", "error", "--", "node", fixture("buggy-stdio.mjs")]);
  assert.equal(result.code, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  const ruleIds = new Set(report.issues.map((issue) => issue.ruleId));
  for (const rule of [
    "protocol/stdout-noise",
    "schema/vague-description",
    "schema/missing-input-schema",
    "schema/invalid-required",
    "schema/missing-property-description",
    "schema/missing-property-type",
    "schema/root-combinator",
    "schema/unresolved-ref",
    "schema/deep-nesting",
    "schema/empty-enum",
    "schema/huge-enum",
    "schema/duplicate-tool-name",
    "schema/inconsistent-naming",
    "annotations/missing-destructive-hint",
    "security/prompt-injection",
    "schema/non-object-root",
    "tokens/tool-bloat",
  ]) {
    assert.ok(ruleIds.has(rule), `missing ${rule}`);
  }
  assert.equal(report.diagnostics.stdoutNoise, true);
  assert.match(report.diagnostics.stderr ?? "", /stderr/);
});

test("renders markdown and SARIF for a live audit", async () => {
  const markdown = await runCli(["audit", "--markdown", "--", "node", fixture("clean-stdio.mjs")]);
  assert.equal(markdown.code, 0, markdown.stderr);
  assert.match(markdown.stdout, /#|##/);
  assert.match(markdown.stdout, /Heaviest tools/);

  const sarif = await runCli(["audit", "--sarif", "--", "node", fixture("buggy-stdio.mjs")]);
  assert.equal(sarif.code, 1, sarif.stderr);
  const parsed = JSON.parse(sarif.stdout);
  assert.equal(parsed.version, "2.1.0");
  assert.equal(parsed.runs[0].tool.driver.name, "mcp-probe");
  assert.ok(parsed.runs[0].results.length > 0);
  assert.ok(parsed.runs[0].tool.driver.rules.length >= 15);
});

test("saves a baseline and enforces --max-tokens", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mcp-probe-"));
  const baseline = path.join(dir, "baseline.json");
  const saved = await runCli([
    "audit",
    "--json",
    "--save-baseline",
    baseline,
    "--",
    "node",
    fixture("clean-stdio.mjs"),
  ]);
  assert.equal(saved.code, 0, saved.stderr);
  const written = JSON.parse(await readFile(baseline, "utf8"));
  assert.equal(written.server.name, "clean-fixture");

  const budget = await runCli([
    "audit",
    "--json",
    "--max-tokens",
    "1",
    "--",
    "node",
    fixture("clean-stdio.mjs"),
  ]);
  assert.equal(budget.code, 1);
  const report = JSON.parse(budget.stdout);
  assert.equal(report.tokens.overBudget, true);
});

test("audits Cursor config servers by name and as a group", async () => {
  const one = await runCli(["audit", "--json", "--config", fixture("cursor-mcp.json"), "--server", "clean"]);
  assert.equal(one.code, 0, one.stderr);
  assert.equal(JSON.parse(one.stdout).server.name, "clean-fixture");

  const all = await runCli(["audit", "--json", "--config", fixture("cursor-mcp.json")]);
  assert.equal(all.code, 1, all.stderr);
  const report = JSON.parse(all.stdout);
  assert.equal(report.servers.length, 2);
});

test("audits Claude Desktop and VS Code config files", async () => {
  const claude = await runCli(["audit", "--json", "--config", fixture("claude_desktop_config.json")]);
  assert.equal(claude.code, 0, claude.stderr);
  assert.equal(JSON.parse(claude.stdout).server.name, "clean-fixture");

  const vscode = await runCli(["audit", "--json", "--config", fixture("vscode-mcp.json")]);
  assert.equal(vscode.code, 0, vscode.stderr);
  assert.equal(JSON.parse(vscode.stdout).server.name, "clean-fixture");
});

test("audits Streamable HTTP, SSE responses, and legacy SSE", async () => {
  const http = await startHttpFixture();
  try {
    const streamable = await runCli(["audit", "--json", http.url("/mcp")]);
    assert.equal(streamable.code, 0, streamable.stderr);
    assert.equal(JSON.parse(streamable.stdout).server.name, "http-fixture");
    assert.equal(JSON.parse(streamable.stdout).diagnostics.kind, "http");

    const sseResponse = await runCli(["audit", "--json", http.url("/mcp-sse")]);
    assert.equal(sseResponse.code, 0, sseResponse.stderr);
    assert.equal(JSON.parse(sseResponse.stdout).summary.tools, 1);

    const legacy = await runCli(["audit", "--json", http.url("/sse")]);
    assert.equal(legacy.code, 0, legacy.stderr + legacy.stdout);
    assert.equal(JSON.parse(legacy.stdout).server.name, "http-fixture");
    assert.equal(JSON.parse(legacy.stdout).diagnostics.kind, "sse");
  } finally {
    await http.close();
  }
});

test("returns exit code 2 for a missing command", async () => {
  const result = await runCli(["audit", "--", "mcp-probe-definitely-missing-binary"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /mcp-probe:/);
});
