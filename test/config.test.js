import test from "node:test";
import assert from "node:assert/strict";
import { loadConfigFile, targetsFromConfig } from "../dist/config/load.js";
import { fixture } from "./helpers.js";

test("loads Cursor, Claude Desktop, and VS Code config formats", async () => {
  const cursor = await loadConfigFile(fixture("cursor-mcp.json"));
  const claude = await loadConfigFile(fixture("claude_desktop_config.json"));
  const vscode = await loadConfigFile(fixture("vscode-mcp.json"));
  assert.equal(cursor.format, "cursor");
  assert.equal(claude.format, "claude");
  assert.equal(vscode.format, "vscode");
  assert.deepEqual(Object.keys(cursor.servers).sort(), ["buggy", "clean"]);
  assert.equal(claude.servers.clean.command, "node");
  assert.equal(vscode.servers.clean.command, "node");
});

test("filters config servers by name", async () => {
  const cursor = await loadConfigFile(fixture("cursor-mcp.json"));
  const targets = targetsFromConfig(cursor, "clean", {});
  assert.equal(targets.length, 1);
  assert.equal(targets[0].serverName, "clean");
  assert.equal(targets[0].command, "node");
});
