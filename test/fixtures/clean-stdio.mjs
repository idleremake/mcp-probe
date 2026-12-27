#!/usr/bin/env node
import { rpcError, startStdioServer } from "./mcp-stdio-lib.mjs";

const tools = [
  {
    name: "echo",
    description: "Return the provided text unchanged so callers can verify connectivity.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to echo back to the caller." },
      },
      required: ["text"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "add",
    description: "Add two numbers and return the numeric sum.",
    inputSchema: {
      type: "object",
      properties: {
        a: { type: "number", description: "Left-hand addend." },
        b: { type: "number", description: "Right-hand addend." },
      },
      required: ["a", "b"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_docs",
    description: "Search product documentation and return matching article titles.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Full-text search query." },
        limit: { type: "integer", description: "Maximum number of hits to return." },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
  },
];

startStdioServer(async ({ message }) => {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: message.params?.protocolVersion ?? "2025-03-26",
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: "clean-fixture", version: "1.0.0" },
      };
    case "notifications/initialized":
      return undefined;
    case "tools/list":
      return { tools };
    case "resources/list":
      return {
        resources: [{ uri: "docs://readme", name: "README", description: "Fixture documentation." }],
      };
    case "prompts/list":
      return {
        prompts: [{ name: "summarize", description: "Summarize a document for a teammate." }],
      };
    case "tools/call": {
      const name = message.params?.name;
      const args = message.params?.arguments ?? {};
      if (name === "echo") {
        if (typeof args.text !== "string") throw rpcError("text must be a string");
        return { content: [{ type: "text", text: args.text }] };
      }
      if (name === "add") {
        if (typeof args.a !== "number" || typeof args.b !== "number") {
          throw rpcError("a and b must be numbers");
        }
        return { content: [{ type: "text", text: String(args.a + args.b) }] };
      }
      if (name === "search_docs") {
        if (typeof args.query !== "string") throw rpcError("query must be a string");
        return { content: [{ type: "text", text: `results for ${args.query}` }] };
      }
      throw rpcError(`Unknown tool ${name}`, -32601);
    }
    default:
      throw rpcError(`Unknown method ${message.method}`, -32601);
  }
});
