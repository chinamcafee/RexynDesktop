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
      drainConsoleOpens?: () => Promise<RexynConsoleOpenRequest[]>;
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
        entries: Array<{ at: string; kind: string; rowId?: string; text?: string }>;
        assets?: Array<{ name: string; mime: string; base64: string }>;
      }) => Promise<{ ok: boolean; reason?: string }>;
    };
  }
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
    let detail = response.body;
    try {
      const parsed = JSON.parse(response.body) as {
        error?: string;
        message?: string;
        reason?: string;
        next_step?: string;
      };
      // Every /api endpoint returns {code, reason, next_step}; show the operator
      // the actionable half instead of a bare code.
      detail = parsed.reason
        ? `${parsed.reason}${parsed.next_step ? `（下一步：${parsed.next_step}）` : ""}`
        : parsed.message || parsed.error || detail;
    } catch {
      // A proxy error or an HTML error page is not JSON; surface it verbatim.
    }
    throw new Error(response.error || detail || `Bridge 返回 ${response.status}`);
  }
  return JSON.parse(response.body) as T;
}

export function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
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
