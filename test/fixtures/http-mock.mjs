#!/usr/bin/env node
import http from "node:http";
import { randomUUID } from "node:crypto";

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
    annotations: { readOnlyHint: true },
  },
];

const sessions = new Map();
const sseClients = new Set();

function handleRpc(message) {
  if (!message || typeof message !== "object") {
    return { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
  }
  if (message.method && message.id === undefined) return null;
  const id = message.id ?? null;
  try {
    const result = dispatch(message);
    return { jsonrpc: "2.0", id, result };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: error.code ?? -32000, message: error.message ?? String(error) },
    };
  }
}

function dispatch(message) {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: message.params?.protocolVersion ?? "2025-03-26",
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: "http-fixture", version: "1.0.0" },
      };
    case "tools/list":
      return { tools };
    case "resources/list":
      return { resources: [{ uri: "docs://http", name: "HTTP docs" }] };
    case "prompts/list":
      return { prompts: [{ name: "http_prompt", description: "Prompt from the HTTP fixture." }] };
    case "tools/call": {
      const name = message.params?.name;
      const args = message.params?.arguments ?? {};
      if (name !== "echo") {
        const error = new Error(`Unknown tool ${name}`);
        error.code = -32601;
        throw error;
      }
      if (typeof args.text !== "string") {
        const error = new Error("text must be a string");
        error.code = -32602;
        throw error;
      }
      return { content: [{ type: "text", text: args.text }] };
    }
    default: {
      const error = new Error(`Unknown method ${message.method}`);
      error.code = -32601;
      throw error;
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");

  if (req.method === "POST" && url.pathname === "/mcp") {
    const raw = await readBody(req);
    const message = JSON.parse(raw);
    if (message.method && message.id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    const sessionId = req.headers["mcp-session-id"] || randomUUID();
    sessions.set(sessionId, true);
    sendJson(res, 200, handleRpc(message), { "mcp-session-id": sessionId });
    return;
  }

  if (req.method === "POST" && url.pathname === "/mcp-sse") {
    const raw = await readBody(req);
    const message = JSON.parse(raw);
    if (message.method && message.id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    const sessionId = req.headers["mcp-session-id"] || randomUUID();
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      "mcp-session-id": sessionId,
    });
    res.write(`event: message\ndata: ${JSON.stringify(handleRpc(message))}\n\n`);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/sse") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(`event: endpoint\ndata: /messages\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (req.method === "POST" && url.pathname === "/messages") {
    const raw = await readBody(req);
    const message = JSON.parse(raw);
    const reply = handleRpc(message);
    if (reply) {
      for (const client of sseClients) {
        client.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
      }
    }
    res.writeHead(202);
    res.end();
    return;
  }

  if (req.method === "DELETE" && (url.pathname === "/mcp" || url.pathname === "/mcp-sse")) {
    res.writeHead(200);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  res.writeHead(404);
  res.end("not found");
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  process.stdout.write(`${JSON.stringify({ port: address.port })}\n`);
});
