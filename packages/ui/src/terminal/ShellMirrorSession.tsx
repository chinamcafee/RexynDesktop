import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { mergeTerminalTheme } from "@/terminal/terminalTheme.js";
import type { MirrorCommand } from "@/terminal/shellMirror.js";

/**
 * 只读镜像终端：AI 执行的命令在这里实时回放。
 * 输入被禁用（disableStdin），接管必须显式点按钮换一个真 PTY，而不是在这个缓冲里"假装输入"。
 */
export function ShellMirrorSession({ command }: { command: MirrorCommand }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const writtenRef = useRef(0);
  const footerRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const term = new XTerm({
      convertEol: true,
      disableStdin: true,
      cursorBlink: false,
      fontFamily: 'Menlo, Monaco, "SF Mono", monospace',
      fontSize: 12,
      scrollback: 5000,
      theme: mergeTerminalTheme(undefined),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    termRef.current = term;
    writtenRef.current = 0;
    footerRef.current = false;
    term.writeln(`\x1b[2m[AI 只读镜像]\x1b[0m ${command.user ? `${command.user}@` : ""}${command.host || "local"}`);
    term.writeln(`\x1b[36m$\x1b[0m ${command.command}`);
    const observer = new ResizeObserver(() => {
      try { fit.fit(); } catch { /* 容器隐藏时忽略 */ }
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      term.dispose();
      termRef.current = null;
    };
  }, [command.host, command.user]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const pending = command.chunks.slice(writtenRef.current);
    if (pending.length > 0) {
      term.write(pending.join(""));
      writtenRef.current = command.chunks.length;
    }
    if (command.exitCode !== undefined && !footerRef.current && writtenRef.current >= command.chunks.length) {
      footerRef.current = true;
      term.writeln(`\r\n\x1b[2m[命令结束 exit=${command.exitCode}]\x1b[0m`);
    }
  }, [command.chunks, command.exitCode]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden px-2 py-1" />;
}
