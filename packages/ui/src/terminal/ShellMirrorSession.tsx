import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { mergeTerminalTheme } from "@/terminal/terminalTheme.js";
import type { MirrorCommand } from "@/terminal/shellMirror.js";

/**
 * 一台主机的只读镜像终端：把该主机上的多条命令按时间顺序追加进同一个 scrollback。
 * 输入被禁用（disableStdin）；接管必须显式点按钮换真 PTY，不在这里"假装输入"。
 */
export function ShellMirrorSession({ commands }: { commands: MirrorCommand[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const renderedRef = useRef<Map<string, { chunks: number; footer: boolean; header: boolean }>>(new Map());
  // 同一台主机只打一次“AI 只读镜像 + ssh 命令”：后续命令若再打一遍完整 ssh 行，
  // 11 条命令会变成 11 段重复噪声（2026-12-10 实测）。
  const lastHeaderHostRef = useRef<string>("");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const term = new XTerm({
      convertEol: true,
      disableStdin: true,
      cursorBlink: false,
      fontFamily: 'Menlo, Monaco, "SF Mono", monospace',
      fontSize: 12,
      scrollback: 8000,
      theme: mergeTerminalTheme(undefined),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    termRef.current = term;
    renderedRef.current = new Map();
    const observer = new ResizeObserver(() => {
      try { fit.fit(); } catch { /* 容器隐藏时忽略 */ }
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      term.dispose();
      termRef.current = null;
    };
  }, []);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    for (const command of commands) {
      const state = renderedRef.current.get(command.id) ?? { chunks: 0, footer: false, header: false };
      if (!state.header) {
        state.header = true;
        const headerHost = `${command.host}|${command.user}`;
        if (lastHeaderHostRef.current !== headerHost) {
          lastHeaderHostRef.current = headerHost;
          term.writeln(`\x1b[2m[AI 只读镜像]\x1b[0m ${command.user ? `${command.user}@` : ""}${command.host || "local"}`);
          term.writeln(`\x1b[36m$\x1b[0m ${command.command}`);
        }
      }
      const pending = command.chunks.slice(state.chunks);
      if (pending.length > 0) {
        term.write(pending.join(""));
        state.chunks = command.chunks.length;
      }
      if (command.exitCode !== undefined && !state.footer && state.chunks >= command.chunks.length) {
        state.footer = true;
        term.writeln(`\r\n\x1b[2m[命令结束 exit=${command.exitCode}]\x1b[0m`);
      }
      renderedRef.current.set(command.id, state);
    }
  }, [commands]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden px-2 py-1" />;
}
