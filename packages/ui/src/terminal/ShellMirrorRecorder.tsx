import { useRef } from "react";
import { useRexynShellMirror } from "@/terminal/shellMirror.js";

/**
 * 常驻的镜像事件记录器：即使终端面板从未打开，也要把 Bridge 的 shell 事件
 * 追加到当前会话的 debugLog/shell-mirror.jsonl。展示由 Terminal 自己负责。
 */
export function ShellMirrorRecorder({ sessionId }: { sessionId?: string }) {
  const sessionRef = useRef<string | undefined>(sessionId);
  sessionRef.current = sessionId?.trim() || undefined;
  useRexynShellMirror(true, (events) => {
    // 没有会话 id 时不落盘：debugLog 只属于具体会话，禁止产生 unscoped 这类目录。
    const target = sessionRef.current;
    if (!target || target === "unscoped") return;
    const api = (window as unknown as {
      zcode?: { appendRexynShellDebug?: (id: string, items: unknown[]) => Promise<void> };
    }).zcode;
    void api?.appendRexynShellDebug?.(target, events);
  });
  return null;
}
