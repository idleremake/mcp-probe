import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const cli = path.join(root, "dist", "cli.js");

export function fixture(name) {
  return path.join(root, "test", "fixtures", name);
}

export async function runCli(args, options = {}) {
  const child = spawn(process.execPath, [cli, ...args], {
    cwd: root,
    env: { ...process.env, NO_COLOR: "1", ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(child, "exit");
  return { code, stdout, stderr };
}

export async function startHttpFixture() {
  const child = spawn(process.execPath, [fixture("http-mock.mjs")], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("HTTP fixture failed to start")), 5000);
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      const line = buf.split("\n")[0];
      if (!line) return;
      try {
        const parsed = JSON.parse(line);
        clearTimeout(timer);
        resolve(parsed.port);
      } catch {
        // wait for a full line
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`HTTP fixture exited early (${code})`));
    });
  });
  return {
    port,
    url: (pathname) => `http://127.0.0.1:${port}${pathname}`,
    async close() {
      child.kill("SIGTERM");
      await once(child, "exit").catch(() => undefined);
    },
  };
}
