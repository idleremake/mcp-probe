import readline from "node:readline";

export function startStdioServer(handler) {
  const rl = readline.createInterface({ input: process.stdin });
  const send = (message) => {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  };

  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (message.method && message.id === undefined) {
      await handler({ message, send, notify: true });
      return;
    }
    try {
      const result = await handler({ message, send, notify: false });
      if (message.id !== undefined && result !== undefined) {
        send({ jsonrpc: "2.0", id: message.id, result });
      }
    } catch (error) {
      if (message.id !== undefined) {
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: {
            code: error.code ?? -32000,
            message: error.message ?? String(error),
          },
        });
      }
    }
  });
}

export function rpcError(message, code = -32602) {
  const error = new Error(message);
  error.code = code;
  return error;
}
