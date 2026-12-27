import { TransportError } from "../errors.js";
import type { TargetDescriptor } from "../types.js";
import { HttpFallbackTransport } from "./http-fallback.js";
import { StdioTransport } from "./stdio.js";
import type { Transport } from "./types.js";

export type { Transport } from "./types.js";
export { StdioTransport } from "./stdio.js";
export { StreamableHttpTransport } from "./http.js";
export { LegacySseTransport } from "./sse.js";
export { HttpFallbackTransport } from "./http-fallback.js";

export async function openTransport(
  target: TargetDescriptor,
  timeoutMs: number,
): Promise<{ transport: Transport; connectMs: number }> {
  if (target.kind === "stdio") {
    if (!target.command) throw new TransportError("stdio target is missing a command");
    const transport = new StdioTransport({
      command: target.command,
      args: target.args ?? [],
      env: target.env,
      cwd: target.cwd,
      timeoutMs,
    });
    const { connectMs } = await transport.connect();
    return { transport, connectMs };
  }

  if (!target.url) throw new TransportError("HTTP target is missing a URL");
  const transport = new HttpFallbackTransport({
    url: target.url,
    headers: target.headers ?? {},
    timeoutMs,
  });
  const { connectMs } = await transport.connect();
  return { transport, connectMs };
}
