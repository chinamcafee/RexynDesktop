/**
 * Bridge access for the RexynOps panels inside the main window.
 *
 * The preload exposes one allowlisted request channel (`/api/*`, `/v1/*`,
 * `/local/*`), guarded by the loopback token the main process discovered. The
 * panels therefore talk to the Bridge exactly like the rest of the RexynOps
 * page — no server token, no direct network access.
 */

export interface RexynBridgeRequest {
  path: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
}

export interface RexynBridgeResponse {
  status: number;
  body: string;
  error?: string;
}

/** 主进程要求打开的控制台页面；标签页由渲染层开进右侧浏览器面板。 */
export interface RexynConsoleOpenRequest {
  tab_id?: string;
  session_id?: string;
  expires_at?: string;
  task_id: string;
  vendor_id: string;
  url: string;
  title: string;
}

declare global {
  interface Window {
    rexyn?: {
      request(input: RexynBridgeRequest): Promise<RexynBridgeResponse>;
      /** Menu → "RexynOps 运维" switches the main window to this view. */
      onOpenOps?: (callback: () => void) => () => void;
      onConsoleOpen?: (callback: (payload: RexynConsoleOpenRequest) => void) => () => void;
      /** 渲染层挂载后补取启动期间错过的打开请求。 */
      drainConsoleOpens?: (localSession?: string) => Promise<RexynConsoleOpenRequest[]>;
      /** 预打包技能：被用户移除的条目。 */
      getPrepackagedSkillsStatus?: () => Promise<{ installed: string[]; removed: string[] }>;
      /** 预打包技能：恢复被移除的条目。 */
      restorePrepackagedSkills?: () => Promise<{ removed: string[] }>;
      /** 凭据保险箱：在系统文件管理器中定位导出目录。 */
      revealPath?: (target: string) => Promise<{ ok: boolean; error?: string }>;
      /** 日志调试模式：把渲染层排好版的会话记录交给主进程落盘。 */
      debugLogAppend?: (payload: {
        sessionId: string;
        markdown: string;
        entries: Array<{ at: string; kind: string; rowId?: string; text?: string; source?:string; createdAt?:number;seq?:number;startedAt?:number; endedAt?:number;assets?:Array<{name:string;mime:string;base64:string}> }>;
        assets?: Array<{ name: string; mime: string; base64: string }>;
      }) => Promise<{ ok: boolean; reason?: string }>;
    };
  }
}

/** 只保留调用者需要核对的检查项，不把整个响应或 details 放进错误消息。 */
export class BridgeRequestError extends Error {
  readonly readiness: unknown;
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, readiness?: unknown, code = "") {
    super(message);
    this.status = status;
    this.code = code;
    this.readiness = readiness;
  }
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function bridgeText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || text === "[object Object]" || /^<(!doctype|html|body|head)\b/i.test(text)) return "";
  // 老版本的 SSH 错误可能拼接了本机密钥路径或完整 stderr。
  if (
    /-----BEGIN .*PRIVATE KEY|\b(?:bearer\s+\S+|AKID\w{12,}|AKIA\w{12,}|LTAI\w{12,})|(?:secret[_-]?(?:id|key)|password|token)\s*["']?\s*[:=]|\/(?:Users|home|root|private)\/|[A-Z]:\\Users\\/i.test(
      text,
    )
  ) {
    return "错误详情含敏感信息，已隐藏";
  }
  return text.slice(0, 512);
}

// 旧接口有顶层 reason，也有 {error:{reason,next_step},readiness}。
// 原实现把后者直接交给 Error，导致界面出现 [object Object] 并丢失检查项。
function failureMessage(value: unknown): string {
  const top = fields(value);
  const nested = fields(top["error"]);
  const reason = [
    nested["reason"],
    nested["message"],
    top["reason"],
    top["message"],
    top["error"],
    value,
    nested["code"],
    top["code"],
  ]
    .map(bridgeText)
    .find(Boolean);
  const next = [nested["next_step"], nested["nextStep"], top["next_step"], top["nextStep"]]
    .map(bridgeText)
    .find(Boolean);
  return [reason, next].filter(Boolean).join(" · ");
}

export async function bridge<T>(
  path: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET",
  body?: unknown,
): Promise<T> {
  if (!window.rexyn) {
    throw new Error("当前窗口未连接 RexynBridge preload");
  }
  const response = await window.rexyn.request({ path, method, body });
  if (response.status < 200 || response.status >= 300) {
    let payload: unknown;
    try {
      payload = JSON.parse(response.body);
    } catch {
      if (!/^\s*(?:<|\{|\[)/.test(response.body)) payload = response.body;
    }
    const detail = failureMessage(payload) || failureMessage(response.error);
    throw new BridgeRequestError(
      detail || `Bridge 请求失败（${response.status}）`,
      response.status,
      fields(payload)["readiness"],
      bridgeText(fields(fields(payload)["error"])["code"]) || bridgeText(fields(payload)["code"]),
    );
  }
  try {
    return JSON.parse(response.body) as T;
  } catch {
    throw new BridgeRequestError("Bridge 回包格式异常，请刷新后重试", response.status);
  }
}

export function errorText(cause: unknown): string {
  return failureMessage(cause) || "未取得有效响应，请检查 Bridge 连接后重试";
}

/**
 * 会话被永久删除后，把它的凭据范围转入「未归属」。
 *
 * 需求来自「删了会话，私钥还在吗」：凭据按 workspace 归属，会话删除后工作区
 * 可能被清理，但保险箱里的唯一副本必须留下。转成未归属后仍可归入项目或按保留期
 * 清理（决策 D2）。只在该工作区已经没有其它会话时调用。
 *
 * 归档是尽力而为：项目工作区不是 session origin，旧版 Bridge 也没有这个端点，
 * 失败不应影响已经成功的会话删除。
 */
export async function archiveVaultSessionOrigin(workspacePath: string): Promise<void> {
  const path = workspacePath?.trim();
  if (!path) return;
  try {
    await bridge("/local/vault/archive", "POST", {
      origin: `workspace:${path}`,
      actor: "desktop",
      reason: "session_deleted",
    });
  } catch {
    // Best effort by design; see the doc comment above.
  }
}

export function formatBytes(value: number): string {
  if (!value) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}

export function formatTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}
