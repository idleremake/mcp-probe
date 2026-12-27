import test from "node:test";
import assert from "node:assert/strict";
import { estimateTokens, percentOfWindow, toolFootprint } from "../dist/tokens.js";

test("estimateTokens is deterministic and empty-safe", () => {
  assert.equal(estimateTokens(""), 0);
  const a = estimateTokens("Search product documentation and return matching titles.");
  const b = estimateTokens("Search product documentation and return matching titles.");
  assert.equal(a, b);
  assert.ok(a > 5);
});

test("toolFootprint counts name, description, and schema", () => {
  const small = toolFootprint({
    name: "echo",
    description: "Echo text.",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
  });
  const large = toolFootprint({
    name: "echo",
    description: "Echo text. ".repeat(50),
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
  });
  assert.ok(large > small);
});

test("percentOfWindow reports two-decimal occupancy", () => {
  assert.equal(percentOfWindow(1280, 128_000), 1);
  assert.equal(percentOfWindow(0, 200_000), 0);
});
