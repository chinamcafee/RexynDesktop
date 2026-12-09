import { useEffect, useRef, useState } from "react";
type ShellEventsApi = { getRexynShellEvents?: (since: number) => Promise<{ seq: number; events: unknown[] }> };

/** Bridge 侧镜像出来的一条命令（只读终端 tab 的数据源）。 */
export interface MirrorCommand {
  id: string;
  host: string;
  user: string;
  command: string;
  chunks: string[];
  exitCode?: number;
  startedAt: string;
}

interface RawEvent {
  seq: number;
  command_id: string;
  kind: "start" | "data" | "exit";
  host?: string;
  user?: string;
  command?: string;
  chunk?: string;
  exit_code?: number;
  at?: string;
}

/**
 * 轮询 Bridge 的 shell 事件增量。
 *
 * 为什么用轮询而不是 SSE：事件从 Bridge → main → renderer 已经隔了一次 IPC，
 * 600ms 的批量拉取足够"实时"，却不用在渲染层维护长连接与重连。
 */
export function useRexynShellMirror(
  enabled: boolean,
  onEvents?: (events: RawEvent[]) => void,
): MirrorCommand[] {
  const [commands, setCommands] = useState<MirrorCommand[]>([]);
  const sinceRef = useRef(0);
  const disposedRef = useRef(false);
  const onEventsRef = useRef(onEvents);
  onEventsRef.current = onEvents;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    disposedRef.current = false;
    const api = (window as unknown as { zcode?: ShellEventsApi }).zcode?.getRexynShellEvents;
    if (!api) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const batch = await api(sinceRef.current);
        if (!disposedRef.current && batch) {
          sinceRef.current = batch.seq;
          const events = (batch.events ?? []) as RawEvent[];
          if (events.length > 0) {
            setCommands((current) => mergeEvents(current, events));
            onEventsRef.current?.(events);
          }
        }
      } catch {
        // Bridge 未起或 token 尚未就绪：下一轮再试
      }
      if (!disposedRef.current) {
        timer = setTimeout(tick, 600);
      }
    };
    void tick();
    return () => {
      disposedRef.current = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled]);

  return commands;
}

function mergeEvents(current: MirrorCommand[], events: RawEvent[]): MirrorCommand[] {
  const next = current.slice();
  const index = new Map(next.map((item, position) => [item.id, position]));
  for (const event of events) {
    if (!event.command_id) continue;
    const position = index.get(event.command_id);
    if (event.kind === "start") {
      const command: MirrorCommand = {
        id: event.command_id,
        host: event.host ?? "",
        user: event.user ?? "",
        command: event.command ?? "",
        chunks: [],
        startedAt: event.at ?? new Date().toISOString(),
      };
      if (position === undefined) {
        index.set(command.id, next.length);
        next.push(command);
      } else {
        next[position] = command;
      }
      continue;
    }
    if (position === undefined) continue;
    const base = next[position];
    if (!base) continue;
    const target = { ...base };
    if (event.kind === "data" && event.chunk) {
      target.chunks = [...(target.chunks ?? []), event.chunk].slice(-400);
    }
    if (event.kind === "exit") {
      target.exitCode = event.exit_code ?? 0;
    }
    next[position] = target;
  }
  // 保留最近 24 条命令；tab 数由主机数决定，不设上限，右栏可滚动。
  return next.slice(-24);
}
