/**
 * RexynBridge 生命周期托管。
 *
 * 背景：Bridge 是本地长驻的 Go 服务，过去完全由用户在自己的终端里手动启动；
 * Bridge 二进制更新后必须由用户 Ctrl-C 再重跑，Desktop 只能报「连不上」。
 * 这里把启动、健康检查、崩溃重启、二进制更新后的滚动重启收进主进程，
 * 用户不再需要关心 Bridge 进程。
 *
 * 两条明确边界：
 * 1. 不自动编译。二进制由开发流程 / Agent 负责 `go build`；这里只负责拉起与重启。
 * 2. 显式设置 `REXYN_BRIDGE_URL` 时进入 external 模式，只连接不托管，
 *    避免与用户自己在终端跑的实例抢端口。
 */
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// 只向受管 Bridge 子进程单独传入，不写入渲染器或 Agent 的公共环境。
export function signAccessRequest(key: string, method: string, path: string, body = ""): string {
  const prefix = "v1." + Date.now() + "." + randomBytes(16).toString("hex");
  const hash = createHash("sha256").update(body).digest("hex");
  const mac = createHmac("sha256", key).update([prefix, method, path, hash].join("\n")).digest("hex");
  return prefix + "." + mac;
}

export type BridgeMode = "managed" | "external" | "disabled";

export interface BridgeSupervisorStatus {
  mode: BridgeMode;
  running: boolean;
  pid?: number;
  binary?: string;
  binaryMtimeMs?: number;
  dataDir?: string;
  origin: string;
  restarts: number;
  lastError?: string;
  lastCheckedAt?: number;
}

interface SupervisorOptions {
  env?: NodeJS.ProcessEnv;
  /** 应用内打包的 Bridge 目录（生产态）。 */
  resourcesDir?: string;
  /** 源码仓库根目录（开发态），用于定位 RexynControlPlane/rexyn-bridge。 */
  repoRoot?: string;
  log?: (message: string) => void;
}

const DEFAULT_PORT = 8787;
const HEALTH_PATH = "/api/status";
const HEALTH_TIMEOUT_MS = 1500;
const PROBE_INTERVAL_MS = 5000;
const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 60_000;

export function resolveBridgeDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env["REXYN_BRIDGE_DATA_DIR"]?.trim() || join(env["REXYN_HOME"]?.trim() || join(homedir(), ".RexynDesktop"), "bridge")
  );
}

function bridgePort(env: NodeJS.ProcessEnv) {
  const n = Number(env["REXYN_BRIDGE_PORT"]);
  return Number.isSafeInteger(n) && n >= 1024 && n <= 65535 ? n : DEFAULT_PORT;
}
export function resolveBridgeOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env["REXYN_BRIDGE_URL"]?.trim() || `http://127.0.0.1:${bridgePort(env)}`).replace(/\/+$/, "");
}

export function resolveBridgeBinary(
  options: Pick<SupervisorOptions, "env" | "resourcesDir" | "repoRoot"> = {},
): string | null {
  const env = options.env ?? process.env;
  const binary = process.platform === "win32" ? "rexyn-bridge.exe" : "rexyn-bridge";
  // 在受管安装中选中外部 Bridge 会连带改变云工具信任根并泄露桌面签名能力。
  // 开发态由调用方显式提供 repoRoot，保留源码工作树的独立覆盖。
  if (options.resourcesDir && !options.repoRoot) {
    const embedded = join(options.resourcesDir, binary);
    try {
      return lstatSync(embedded).isFile() ? embedded : null;
    } catch {
      return null;
    }
  }
  const explicit = env["REXYN_BRIDGE_BIN"]?.trim();
  if (explicit) return existsSync(explicit) ? explicit : null;
  const candidates = [
    options.repoRoot ? join(options.repoRoot, "RexynControlPlane", binary) : null,
    // submodule 布局：RexynDesktop 是 RexynOpsProjects 的子模块，ControlPlane 与它同级。
    options.repoRoot ? join(options.repoRoot, "..", "RexynControlPlane", binary) : null,
    options.resourcesDir ? join(options.resourcesDir, binary) : null,
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function readBridgeToken(dataDir: string): string | null {
  const path = join(dataDir, "bridge.token");
  try {
    if (!existsSync(path)) return null;
    const token = readFileSync(path, "utf8").trim();
    return token.length >= 32 ? token : null;
  } catch {
    return null;
  }
}

export class RexynBridgeSupervisor {
  private readonly env: NodeJS.ProcessEnv;
  private readonly log: (message: string) => void;
  private readonly dataDir: string;
  private readonly origin: string;
  private child: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private restartTimes: number[] = [];
  private binary: string | null = null;
  private binaryMtimeMs: number | undefined;
  private lastError: string | undefined;
  private lastCheckedAt: number | undefined;
  private disposed = false;
  private powerEpoch = 0;
  private paused = false;
  private restarting = false;
  private desktopKey = "";
  private owner: ChildProcess | null = null;
  private readonly mode: BridgeMode;

  constructor(private readonly options: SupervisorOptions = {}) {
    this.env = options.env ?? process.env;
    this.log = options.log ?? ((message) => console.log(`[rexyn-bridge] ${message}`));
    this.dataDir = resolveBridgeDataDir(this.env);
    this.origin = resolveBridgeOrigin(this.env);
    this.mode = this.env["REXYN_BRIDGE_URL"]?.trim() ? "external" : "managed";
  }

  status(): BridgeSupervisorStatus {
    return {
      mode: this.mode,
      running: Boolean(this.child && this.child.exitCode === null),
      ...(this.child?.pid ? { pid: this.child.pid } : {}),
      ...(this.binary ? { binary: this.binary } : {}),
      ...(this.binaryMtimeMs ? { binaryMtimeMs: this.binaryMtimeMs } : {}),
      dataDir: this.dataDir,
      origin: this.origin,
      restarts: this.restartTimes.length,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(this.lastCheckedAt ? { lastCheckedAt: this.lastCheckedAt } : {}),
    };
  }

  async start(): Promise<BridgeSupervisorStatus> {
    if (this.mode !== "managed") {
      this.log(`external mode: 只连接 ${this.origin}，不托管进程`);
      return this.status();
    }
    if (await this.healthy()) {
      this.log(`检测到已有 Bridge 在 ${this.origin} 响应，接管为外部实例`);
      return this.status();
    }
    this.spawnBridge("initial");
    this.timer = setInterval(() => void this.tick(), PROBE_INTERVAL_MS);
    this.timer.unref?.();
    return this.status();
  }

  /** 供 IPC / Agent 调用：强制重启，用于二进制更新后立即生效。 */
  async restart(reason = "manual"): Promise<BridgeSupervisorStatus> {
    if (this.mode !== "managed" || this.disposed || this.restarting) return this.status();
    this.log(`restart: ${reason}`);
    // 必须先等旧进程真正退出再拉起，否则新进程会撞 address already in use。
    this.restarting = true;
    try {
      await this.killChildAndWait();
      this.refreshBinary();
      if (!this.disposed) this.spawnBridge(reason);
      return this.status();
    } finally {
      this.restarting = false;
    }
  }

  sign(method: string, path: string, body?: string): string | null {
    if (
      this.disposed ||
      !this.child ||
      this.child !== this.owner ||
      this.child.exitCode !== null ||
      this.child.signalCode !== null ||
      !this.desktopKey
    )
      return null;
    return signAccessRequest(this.desktopKey, method, path, body);
  }

  async power(action: "suspend" | "resume"): Promise<boolean> {
    const epoch = ++this.powerEpoch;
    this.paused = true;
    const path = "/api/v2/access/power";
    const token = readBridgeToken(this.dataDir);
    const body = JSON.stringify({ requestId: randomUUID(), epoch, action });
    const proof = this.sign("POST", path, body);
    try {
      if (!proof || !token) return false;
      const response = await fetch(this.origin + path, {
        method: "POST",
        redirect: "error",
        headers: { "X-Rexyn-Local-Token": token, "X-Rexyn-Access": proof, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(2500),
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    } finally {
      if (action === "resume" && this.powerEpoch === epoch) this.paused = false;
    }
  }

  async shutdown(): Promise<void> {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.killChildAndWait();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.killChild();
  }

  private async tick(): Promise<void> {
    if (this.disposed || this.paused || this.restarting || this.mode !== "managed") return;
    this.lastCheckedAt = Date.now();
    if (this.child) {
      const token = readBridgeToken(this.dataDir);
      const proof = this.sign("GET", "/api/v2/access/capabilities");
      if (token && proof)
        void fetch(this.origin + "/api/v2/access/capabilities", {
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: { "X-Rexyn-Local-Token": token, "X-Rexyn-Access": proof },
        })
          .then((res) => res.body?.cancel())
          .catch(() => undefined);
    }
    // 二进制可能在应用启动之后才构建出来：一旦出现就解除熔断并立即拉起。
    if (!this.binary) {
      this.refreshBinary();
      if (this.binary) {
        this.restartTimes = [];
        this.lastError = undefined;
        this.spawnBridge("binary-appeared");
        return;
      }
    }
    if (this.child && this.child.exitCode !== null) {
      this.log(`子进程退出 code=${this.child.exitCode}，准备重启`);
      this.child = null;
      this.scheduleRestart("child-exited");
      return;
    }
    if (!this.child) {
      this.scheduleRestart("not-running");
      return;
    }
    const nextMtime = this.currentBinaryMtime();
    if (nextMtime && this.binaryMtimeMs && nextMtime > this.binaryMtimeMs) {
      this.log("检测到 Bridge 二进制已更新，滚动重启");
      await this.restart("binary-updated");
      return;
    }
    if (!(await this.healthy())) {
      this.log("健康检查失败，重启");
      await this.restart("unhealthy");
    }
  }

  private scheduleRestart(reason: string): void {
    const now = Date.now();
    this.restartTimes = this.restartTimes.filter((time) => now - time < RESTART_WINDOW_MS);
    if (this.restartTimes.length >= MAX_RESTARTS) {
      const message = `Bridge 连续重启超过 ${MAX_RESTARTS} 次（${reason}），暂停自动重启`;
      // 只在首次进入熔断时打日志，避免每 5 秒刷屏。
      if (this.lastError !== message) {
        this.lastError = message;
        this.log(message);
      }
      return;
    }
    this.restartTimes.push(now);
    this.refreshBinary();
    this.spawnBridge(reason);
  }

  private refreshBinary(): void {
    const previous = this.binary;
    this.binary = resolveBridgeBinary(this.options);
    this.binaryMtimeMs = this.currentBinaryMtime() ?? undefined;
    if (!this.binary && previous !== this.binary) {
      this.lastError = this.options.repoRoot
        ? "开发环境未找到 rexyn-bridge，请检查本机编译结果"
        : "安装包中的受管 Bridge 缺失，请重新安装经核验的完整应用";
      this.log(this.lastError);
    }
  }

  private currentBinaryMtime(): number | null {
    if (!this.binary) return null;
    try {
      return statSync(this.binary).mtimeMs;
    } catch {
      return null;
    }
  }

  private spawnBridge(reason: string): void {
    if (this.disposed || this.child) return;
    this.desktopKey = randomBytes(32).toString("hex");
    this.refreshBinary();
    const binary = this.binary;
    if (!binary) return;
    try {
      mkdirSync(this.dataDir, { recursive: true });
    } catch {
      // data-dir 建不出来时仍然尝试启动，由 Bridge 自己报错。
    }
    const logFd = this.openLogFd();
    this.log(`spawn(${reason}) ${binary} -addr 127.0.0.1:${bridgePort(this.env)}`);
    const child = spawn(binary, ["-addr", `127.0.0.1:${bridgePort(this.env)}`, "-data-dir", this.dataDir], {
      cwd: join(binary, ".."),
      env: { ...this.env, REXYN_BRIDGE_DATA_DIR: this.dataDir, REXYN_ACCESS_DESKTOP_KEY: this.desktopKey },
      stdio: logFd === null ? "ignore" : ["ignore", logFd, logFd],
    });
    if (logFd !== null) closeSync(logFd);
    this.owner = child;
    child.once("error", (error) => {
      if (this.owner !== child) return;
      this.lastError = error.message;
      this.log(`启动失败: ${error.message}`);
      this.child = null;
    });
    child.once("exit", (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (!this.disposed && this.mode === "managed") {
        this.log(`exit code=${code}`);
        this.scheduleRestart("exit");
      }
    });
    this.child = child;
    this.lastError = undefined;
  }

  private openLogFd(): number | null {
    try {
      const logPath = join(this.dataDir, "bridge.log");
      return openSync(logPath, "a");
    } catch {
      return null;
    }
  }

  private killChild(): void {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    // 主动停止不再触发 scheduleRestart；否则退出事件会被当成崩溃再拉起一次。
    child.removeAllListeners("exit");
    try {
      child.kill("SIGTERM");
    } catch {
      // 进程可能已经消失。
    }
  }

  /** SIGTERM → 最多等 3s → SIGKILL → 再等 1s，确保端口已释放。 */
  private async killChildAndWait(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    // 原实现注册等待后又移除了监听，正常退出也会耗尽超时。
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
    const graceful = await this.waitFor(exited, 3000);
    if (!graceful && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        return;
      }
      await this.waitFor(exited, 1000);
    }
  }

  private waitFor(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      void promise.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private async healthy(): Promise<boolean> {
    const token = readBridgeToken(this.dataDir);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.origin}${HEALTH_PATH}`, {
        headers: token ? { "X-Rexyn-Local-Token": token } : {},
        signal: controller.signal,
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }
}
