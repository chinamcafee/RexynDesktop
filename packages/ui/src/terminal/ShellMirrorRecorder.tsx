import { useRef } from "react";
import { useRexynShellMirror } from "@/terminal/shellMirror.js";

/**
 * 常驻的镜像事件记录器：即使终端面板从未打开，也要把 Bridge 的 shell 事件
 * 追加到当前会话的 debugLog/shell-mirror.jsonl。展示由 Terminal 自己负责。
 */
export function ShellMirrorRecorder({ sessionId }: { sessionId?: string }) {
  const sessionRef = useRef<string>(sessionId || "unscoped");
  sessionRef.current = sessionId || "unscoped";
  useRexynShellMirror(true, (events) => {
    const api = (window as unknown as {
      zcode?: { appendRexynShellDebug?: (id: string, items: unknown[]) => Promise<void> };
    }).zcode;
    void api?.appendRexynShellDebug?.(sessionRef.current, events);
  });
  return null;
}
