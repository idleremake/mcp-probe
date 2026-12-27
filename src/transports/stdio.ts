import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { TransportError } from "../errors.js";
import { encodeMessage, isJsonRpcMessage, isJsonRpcResponse, parseJsonRpcLine } from "../protocol/jsonrpc.js";
import type { TransportDiagnostics } from "../types.js";
import type { StdioTransportOptions, Transport } from "./types.js";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class StdioTransport implements Transport {
  readonly kind = "stdio" as const;
  private child: ChildProcessWithoutNullStreams | undefined;
  private nextId = 0;
  private pending = new Map<number | string, Pending>();
  private stdoutBuf = "";
  private stderrBuf = "";
  private noise: string[] = [];
  private closed = false;
  private exitError: Error | undefined;

  constructor(private readonly options: StdioTransportOptions) {}

  async connect(): Promise<{ connectMs: number }> {
    const start = performance.now();
    const env = { ...process.env, ...this.options.env };
    try {
      this.child = spawn(this.options.command, this.options.args, {
        stdio: ["pipe", "pipe", "pipe"],
        env,
        cwd: this.options.cwd,
      });
    } catch (error) {
      throw new TransportError(`Failed to spawn ${this.options.command}: ${(error as Error).message}`);
    }

    const child = this.child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr.on("data", (chunk: string) => {
      this.stderrBuf += chunk;
      if (this.stderrBuf.length > 16_384) this.stderrBuf = this.stderrBuf.slice(-16_384);
    });
    child.on("error", (error) => {
      this.exitError = new TransportError(`Server process error: ${error.message}`);
      this.failAll(this.exitError);
    });
    child.on("exit", (code, signal) => {
      this.closed = true;
      const detail = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
      this.exitError = new TransportError(`Server process exited (${detail})`);
      this.failAll(this.exitError);
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => resolve(), 20);
      child.once("spawn", () => {
        clearTimeout(timer);
        resolve();
      });
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(new TransportError(`Failed to spawn ${this.options.command}: ${error.message}`));
      });
    });

    if (this.exitError) throw this.exitError;
    return { connectMs: Math.round(performance.now() - start) };
  }

  async request(method: string, params?: unknown, timeoutMs = this.options.timeoutMs): Promise<unknown> {
    const child = this.requireChild();
    const id = ++this.nextId;
    const payload = { jsonrpc: "2.0" as const, id, method, params };
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new TransportError(`Timed out waiting for ${method} after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    child.stdin.write(encodeMessage(payload));
    return result;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    const child = this.requireChild();
    child.stdin.write(encodeMessage({ jsonrpc: "2.0", method, params }));
  }

  async close(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.closed = true;
    this.failAll(new TransportError("Transport closed"));
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    await waitForExit(child, 400);
    if (!child.killed && child.exitCode === null) {
      child.kill("SIGTERM");
      await waitForExit(child, 400);
    }
    if (!child.killed && child.exitCode === null) {
      child.kill("SIGKILL");
    }
  }

  diagnostics(): TransportDiagnostics {
    return {
      kind: "stdio",
      stdoutNoise: this.noise.length > 0,
      stdoutNoiseSample: this.noise.slice(0, 8),
      stderr: this.stderrBuf.trim() || undefined,
    };
  }

  private requireChild(): ChildProcessWithoutNullStreams {
    if (!this.child || this.closed) {
      throw this.exitError ?? new TransportError("stdio transport is not connected");
    }
    return this.child;
  }

  private onStdout(chunk: string): void {
    this.stdoutBuf += chunk;
    while (true) {
      const idx = this.stdoutBuf.indexOf("\n");
      if (idx === -1) break;
      const line = this.stdoutBuf.slice(0, idx).replace(/\r$/, "");
      this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
      this.consumeLine(line);
    }
  }

  private consumeLine(line: string): void {
    if (!line.trim()) return;
    const parsed = parseJsonRpcLine(line);
    if (!parsed.ok) {
      this.recordNoise(line);
      return;
    }
    const value = parsed.value;
    if (Array.isArray(value)) {
      for (const item of value) this.dispatchMessage(item, line);
      return;
    }
    this.dispatchMessage(value, line);
  }

  private dispatchMessage(value: unknown, raw: string): void {
    if (!isJsonRpcMessage(value)) {
      this.recordNoise(raw);
      return;
    }
    if (isJsonRpcResponse(value) && value.id !== null && value.id !== undefined) {
      const pending = this.pending.get(value.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(value.id);
      if (value.error) {
        pending.reject(
          new TransportError(`JSON-RPC error ${value.error.code}: ${value.error.message}`),
        );
      } else {
        pending.resolve(value.result);
      }
    }
  }

  private recordNoise(line: string): void {
    this.noise.push(line.slice(0, 240));
    if (this.noise.length > 32) this.noise.shift();
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

function waitForExit(child: ChildProcessWithoutNullStreams, ms: number): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
