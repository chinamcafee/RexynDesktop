import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

type Pending = {
  resolve: (value: CallToolResult) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
};

export class CuaDriverError extends Error {
  code: string;
  constructor(message: string, code = "CUA_DRIVER_ERROR") {
    super(message);
    this.name = "CuaDriverError";
    this.code = code;
  }
}

export class CuaDriverClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private ready = false;
  private readonly command: string;
  private readonly env: Record<string, string | undefined>;

  constructor(options: { command: string; env: Record<string, string | undefined> }) {
    this.command = options.command;
    this.env = options.env;
  }

  async start(): Promise<void> {
    if (this.ready) return;
    if (this.proc) return;
    this.proc = spawn(this.command, ["mcp"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: this.env as NodeJS.ProcessEnv,
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.proc.stderr.on("data", () => {});
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new CuaDriverError("cua-driver did not start", "CUA_DRIVER_TIMEOUT")), 10_000);
      this.proc!.once("spawn", () => { clearTimeout(timer); resolve(); });
      this.proc!.once("error", (error) => { clearTimeout(timer); reject(new CuaDriverError(error.message, "CUA_DRIVER_NOT_FOUND")); });
    });
    await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "RexynOps", version: "0.1.0" },
    });
    this.notify("notifications/initialized", {});
    this.ready = true;
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = 30_000, signal?: AbortSignal): Promise<CallToolResult> {
    if (!this.proc) return Promise.reject(new CuaDriverError("cua-driver is not started", "CUA_DRIVER_NOT_STARTED"));
    if (signal?.aborted) return Promise.reject(new CuaDriverError("cua-driver request aborted", "CUA_ABORTED"));
    const id = this.nextId++;
    return new Promise<CallToolResult>((resolve, reject) => {
      const finish = (fn: () => void) => {
        signal?.removeEventListener("abort", onAbort);
        fn();
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.notify("notifications/cancelled", { requestId: id, reason: "timeout" });
        reject(new CuaDriverError(`cua-driver request timed out: ${method}`, "CUA_TIMEOUT"));
      }, timeoutMs);
      const onAbort = () => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        clearTimeout(timer);
        this.notify("notifications/cancelled", { requestId: id, reason: "aborted" });
        reject(new CuaDriverError("cua-driver request aborted", "CUA_ABORTED"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve: (value) => finish(() => resolve(value)), reject: (reason) => finish(() => reject(reason)), timer });
      this.proc!.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult> {
    await this.start();
    return this.request("tools/call", { name, arguments: args }, 30_000, signal);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      if (line.length > 8 << 20) continue;
      let message: { id?: number; result?: CallToolResult; error?: { message?: string } };
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.id == null || !this.pending.has(message.id)) continue;
      const pending = this.pending.get(message.id)!;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new CuaDriverError(message.error.message ?? "cua-driver error", "CUA_DRIVER_ERROR"));
      else if (message.result) pending.resolve(message.result);
      else pending.reject(new CuaDriverError("cua-driver returned no result", "CUA_DRIVER_EMPTY_RESULT"));
    }
  }

  async close(): Promise<void> {
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    this.ready = false;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new CuaDriverError("cua-driver closed", "CUA_DRIVER_CLOSED"));
    }
    this.pending.clear();
    proc.kill();
  }
}
