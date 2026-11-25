import { useMemo, type ReactElement } from "react";
import { MessageSquarePlus, Plus } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { getVisibleTaskMetas, useZCodeSessionStore } from "@/store/zcodeSessionStore.js";
import { formatTime } from "./bridge.js";
import { Empty, Panel } from "./ui.js";

/**
 * Conversations of one deployment project.
 *
 * The sidebar no longer lists tasks: a session belongs to a project, so the
 * project is the only index. Switching project starts a new conversation instead
 * of rebinding the current one (two environments must never share context).
 */

const EMPTY = [] as const;

export function RexynSessionsPanel(props: {
  project: { id: string; name: string; workspace_path?: string };
  activeTaskId?: string;
  onOpenSession?: (workspacePath: string, taskId: string) => void;
  onCreateSession?: () => void;
}): ReactElement {
  const workspacePath = props.project.workspace_path ?? "";
  const cached = useZCodeSessionStore(
    useShallow((state) =>
      workspacePath ? (state.getWorkspaceState(workspacePath)?.taskListCache ?? EMPTY) : EMPTY,
    ),
  );
  const sessions = useMemo(
    () =>
      getVisibleTaskMetas({ taskListCache: [...cached] }).sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
      ),
    [cached],
  );

  return (
    <Panel
      title="会话"
      description={`${props.project.name} 的会话都留在这里；切换部署项目会另开新会话，不会把两个环境的事实混在一起。`}
      actions={
        props.onCreateSession ? (
          <Button size="sm" className="gap-1.5" onClick={props.onCreateSession}>
            <Plus className="size-3.5" aria-hidden="true" />
            新建会话
          </Button>
        ) : null
      }
    >
      {!workspacePath ? (
        <Empty>这个部署项目还没有工作区目录，先完成项目创建流程。</Empty>
      ) : sessions.length === 0 ? (
        <div className="py-10 text-center">
          <MessageSquarePlus className="mx-auto size-6 text-foreground-subtle" aria-hidden="true" />
          <p className="mt-2 text-xs text-foreground-subtle">
            还没有会话。新建一个，告诉 Vibe 你要做什么。
          </p>
          {props.onCreateSession ? (
            <Button size="sm" variant="outline" className="mt-3" onClick={props.onCreateSession}>
              新建会话
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {sessions.map((session) => {
            const active = session.taskId === props.activeTaskId;
            return (
              <li key={session.taskId}>
                <button
                  type="button"
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? "border-primary/40 bg-selected"
                      : "border-border bg-background hover:bg-selected"
                  }`}
                  onClick={() => props.onOpenSession?.(workspacePath, session.taskId)}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {session.title || "未命名会话"}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-foreground-subtle">
                      {formatTime(
                        session.updatedAt ? new Date(session.updatedAt).toISOString() : undefined,
                      )}
                    </span>
                  </span>
                  {active ? (
                    <Badge variant="outline" className="border-primary/40 text-primary">
                      当前
                    </Badge>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-[11px] leading-relaxed text-foreground-subtle">
        会话按工作区（也就是该项目的文件保险箱目录）归档；换项目不会再出现「无归属」的对话。
      </p>
    </Panel>
  );
}
