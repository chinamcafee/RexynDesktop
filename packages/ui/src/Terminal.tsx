import { Bot, Lock, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IServiceAccessor } from "@zcode/services";
import { TID_TERMINAL, TID_TERMINAL_CLOSE_BUTTON } from "@zcode/shared/test-ids";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useIsOfficeMode } from "@/hooks/useInterfaceMode.js";
import { logger } from "@/logger.js";
import { Button } from "@/components/ui/button.js";
import { Tabs, TabsContent, TabsList } from "@/components/ui/tabs.js";
import { getPathLeaf } from "@/lib/path.js";
import { TerminalTabTrigger } from "@/terminal/TerminalTabTrigger.js";
import { TerminalSession } from "@/terminal/TerminalSession.js";
import { ShellMirrorSession } from "@/terminal/ShellMirrorSession.js";
import { useRexynShellMirror, type MirrorCommand } from "@/terminal/shellMirror.js";
import {
  closeTerminalSession,
  createTerminalSession,
  createWorkspaceTerminalState,
  ensureWorkspaceTerminalState,
  exitTerminalSession,
  formatTerminalTabTitle,
  getNextTerminalSessionIndex,
  getTerminalSessionCloseAction,
  type TerminalPanelState,
  type TerminalSessionDescriptor,
} from "@/terminal/terminalPanelState.js";

export function Terminal({
  services,
  cwd,
  workspaceIdentity,
  openWorkspaceKeys,
  isVisible,
  isPanelResizing = false,
  isWindowsDesktop = false,
  onClose,
  onOpenBrowserUrl,
}: {
  services: IServiceAccessor;
  cwd?: string;
  workspaceIdentity?: string;
  openWorkspaceKeys?: string[];
  isVisible: boolean;
  isPanelResizing?: boolean;
  isWindowsDesktop?: boolean;
  onClose: () => void;
  onOpenBrowserUrl: (url: string) => void;
}) {
  const { intl } = useZCodeIntl();
  const isOfficeMode = useIsOfficeMode();
  const workspaceKey = workspaceIdentity?.trim() || cwd || "__default__";
  const [panelState, setPanelState] = useState<TerminalPanelState>(() => {
    const { session, workspace } = createWorkspaceTerminalState({
      workspaceKey,
      services,
      cwd,
    });
    return {
      sessions: {
        [session.id]: session,
      },
      workspaces: {
        [workspaceKey]: workspace,
      },
    };
  });
  const closePanelAfterSessionRemovalWorkspaceRef = useRef<string | null>(null);
  // AI 命令镜像：只读 tab，数据来自 Bridge，不 spawn PTY。
  const mirrorCommands = useRexynShellMirror(isVisible);
  // 同一台主机的多条命令聚成一个只读 tab：同时操作 3 台机器就是 3 个 tab，
  // 而不是一串命令各占一个 tab。
  const mirrorHosts = useMemo(() => {
    const groups = new Map<string, { key: string; host: string; user: string; commands: MirrorCommand[]; running: boolean }>();
    for (const command of mirrorCommands) {
      const key = command.host || "local";
      const group = groups.get(key) ?? {
        key,
        host: command.host || "local",
        user: command.user,
        commands: [],
        running: false,
      };
      group.commands.push(command);
      if (command.exitCode === undefined) group.running = true;
      groups.set(key, group);
    }
    return Array.from(groups.values());
  }, [mirrorCommands]);
  const [activeMirrorKey, setActiveMirrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (!isVisible) {
      return;
    }

    // 业务逻辑：终端会话按 workspace identity 隔离保存，切换 workspace 时只切换可见 tab，
    // 不卸载旧 workspace 的 xterm/PTY，避免长时间运行的命令因为 React 生命周期变化被杀掉。
    // PTY exit 会删除最后一个 session；面板下次重新打开时也通过这里懒创建新终端。
    setPanelState((current) =>
      ensureWorkspaceTerminalState(current, {
        workspaceKey,
        services,
        cwd,
      }),
    );
  }, [cwd, isVisible, services, workspaceKey]);

  useEffect(() => {
    const removedWorkspaceKey = closePanelAfterSessionRemovalWorkspaceRef.current;
    if (!removedWorkspaceKey) {
      return;
    }

    closePanelAfterSessionRemovalWorkspaceRef.current = null;
    if (removedWorkspaceKey === workspaceKey) {
      onClose();
    }
  }, [onClose, panelState, workspaceKey]);

  useEffect(() => {
    if (!openWorkspaceKeys) {
      return;
    }

    // 终端现在会跨 workspace 切换保活，但 workspace tab 被真正关闭后，
    // 对应的隐藏终端不能继续占着 PTY 进程；这里按仍打开的 workspace key 做回收。
    const retainedWorkspaceKeys = new Set(openWorkspaceKeys);
    retainedWorkspaceKeys.add(workspaceKey);
    setPanelState((current) => {
      const removedWorkspaceKeys = Object.keys(current.workspaces).filter(
        (key) => !retainedWorkspaceKeys.has(key),
      );
      if (removedWorkspaceKeys.length === 0) {
        return current;
      }

      const nextWorkspaces = { ...current.workspaces };
      const nextSessions = { ...current.sessions };
      for (const removedWorkspaceKey of removedWorkspaceKeys) {
        const workspace = nextWorkspaces[removedWorkspaceKey];
        delete nextWorkspaces[removedWorkspaceKey];
        for (const sessionId of workspace?.sessionIds ?? []) {
          delete nextSessions[sessionId];
        }
      }

      return {
        sessions: nextSessions,
        workspaces: nextWorkspaces,
      };
    });
  }, [openWorkspaceKeys, workspaceKey]);

  const handleShellLabelChange = useCallback((sessionId: string, shellLabel: string | null) => {
    setPanelState((current) => {
      const session = current.sessions[sessionId];
      if (!session || session.shellLabel === shellLabel) {
        return current;
      }

      return {
        ...current,
        sessions: {
          ...current.sessions,
          [sessionId]: {
            ...session,
            shellLabel,
          },
        },
      };
    });
  }, []);

  const handleCreateSession = useCallback(() => {
    setPanelState((current) => {
      const ensured = ensureWorkspaceTerminalState(current, {
        workspaceKey,
        services,
        cwd,
      });
      const workspace = ensured.workspaces[workspaceKey];
      if (!workspace) {
        return ensured;
      }

      const session = createTerminalSession({
        workspaceKey,
        services,
        cwd,
        index: getNextTerminalSessionIndex(ensured, workspaceKey),
      });
      logger.info("[Terminal] create terminal tab", {
        cwd,
        terminalTabId: session.id,
        workspaceKey,
      });

      return {
        sessions: {
          ...ensured.sessions,
          [session.id]: session,
        },
        workspaces: {
          ...ensured.workspaces,
          [workspaceKey]: {
            sessionIds: [...workspace.sessionIds, session.id],
            activeSessionId: session.id,
          },
        },
      };
    });
  }, [cwd, services, workspaceKey]);
  // 接管：镜像 tab 只读，接管必须换一个真终端；SSH 目标顺便复制到剪贴板，
  // 用户在新终端里粘贴即得到同一台机器的会话（不会假装"接管了原进程"）。
  const handleMirrorTakeover = useCallback(
    (command: MirrorCommand) => {
      const ssh = command.host ? `ssh ${command.user ? `${command.user}@` : ""}${command.host}` : "";
      if (ssh) {
        void navigator.clipboard?.writeText(ssh).catch(() => undefined);
      }
      handleCreateSession();
      setActiveMirrorKey(null);
      logger.info("[Terminal] mirror takeover", { host: command.host, command: command.command });
    },
    [handleCreateSession],
  );



  const handleCloseSession = useCallback((sessionId: string) => {
    setPanelState((current) => {
      const session = current.sessions[sessionId];
      const closeAction = getTerminalSessionCloseAction(current, sessionId);
      const next = closeTerminalSession(current, sessionId);
      if (!session || closeAction === "none" || next === current) {
        return current;
      }

      // Bug 原因：单 tab 的关闭按钮过去只收起保活面板，没有删除 descriptor，
      // TerminalSession 因此不会卸载，Windows PTY 也不会执行 dispose。
      // 先删除唯一状态源中的 session，提交后再收起面板，让 TerminalSession 继续统一负责资源回收。
      if (closeAction === "close-panel") {
        closePanelAfterSessionRemovalWorkspaceRef.current = session.workspaceKey;
      }
      logger.info("[Terminal] close terminal tab", {
        action: closeAction,
        terminalTabId: sessionId,
        workspaceKey: session.workspaceKey,
      });
      return next;
    });
  }, []);

  const handleSessionExit = useCallback(
    (sessionId: string, exitCode: number) => {
      setPanelState((current) => {
        const exitedWorkspaceKey = current.sessions[sessionId]?.workspaceKey;
        const result = exitTerminalSession(current, sessionId, workspaceKey);
        if (result.action === "none") {
          return current;
        }

        // 不能只在 xterm 中写“进程已退出”、让 descriptor 留在 tab registry。
        // PTY exit 是 session 生命周期终点，必须同步删除 tab；只有当前 workspace 的最后一个 tab 才关闭面板。
        logger.info("[Terminal] auto close exited terminal tab", {
          action: result.action,
          exitCode,
          terminalTabId: sessionId,
          workspaceKey: exitedWorkspaceKey,
        });
        if (result.action === "close-panel") {
          closePanelAfterSessionRemovalWorkspaceRef.current = exitedWorkspaceKey ?? null;
        }
        return result.state;
      });
    },
    [workspaceKey],
  );

  const handleActivateSession = useCallback((sessionId: string) => {
    setPanelState((current) => {
      const session = current.sessions[sessionId];
      if (!session) {
        return current;
      }

      const workspace = current.workspaces[session.workspaceKey];
      if (!workspace || workspace.activeSessionId === sessionId) {
        return current;
      }

      return {
        ...current,
        workspaces: {
          ...current.workspaces,
          [session.workspaceKey]: {
            ...workspace,
            activeSessionId: sessionId,
          },
        },
      };
    });
  }, []);

  const workspace = panelState.workspaces[workspaceKey];
  const currentSessions =
    workspace?.sessionIds
      .map((sessionId) => panelState.sessions[sessionId])
      .filter((session): session is TerminalSessionDescriptor => Boolean(session)) ?? [];
  const activeSession =
    currentSessions.find((session) => session.id === workspace?.activeSessionId) ??
    currentSessions[0] ??
    null;
  const allSessions = Object.values(panelState.sessions);

  // 关闭面板只收起 UI，不 dispose tab；tab 上的关闭按钮始终删除对应 session。
  // PTY 仍由 TerminalSession 统一持有，并在组件卸载时释放。
  return (
    <section
      data-testid={TID_TERMINAL}
      className="flex h-full min-h-0 flex-col gap-2 overflow-hidden bg-background p-3 pb-2"
    >
      <Tabs
        value={activeMirrorKey ? `mirror:${activeMirrorKey}` : (activeSession?.id ?? "")}
        onValueChange={(value) => {
          if (value.startsWith("mirror:")) {
            setActiveMirrorKey(value.slice(7));
            return;
          }
          setActiveMirrorKey(null);
          handleActivateSession(value);
        }}
        className="h-full min-h-0 gap-2"
      >
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <div className="truncate text-ui-base font-medium text-foreground">
              {intl.formatMessage({ id: "terminal.title" })}
            </div>
            {activeMirrorKey ? (
              <div className="flex shrink-0 items-center gap-1 text-ui-base text-foreground-subtle">
                <Lock className="h-3.5 w-3.5" />
                {intl.formatMessage({ id: "terminal.mirror.readonly" })}
              </div>
            ) : null}
            {!activeMirrorKey && activeSession?.shellLabel ? (
              <div className="shrink-0 text-ui-base text-foreground-subtle">
                {activeSession.shellLabel}
              </div>
            ) : null}
          </div>

          <div className="min-w-0 flex-1 overflow-x-auto !scrollbar-hide">
            <TabsList className="flex !h-7 w-max justify-start gap-1 rounded-none bg-transparent p-0">
              {mirrorHosts.length > 0 ? (
                <div className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-1">
                  <span className="flex shrink-0 items-center gap-1 px-1 text-ui-sm text-foreground-subtle">
                    <Bot className="h-3.5 w-3.5" />
                    <span>AI</span>
                    <Lock className="h-3 w-3" />
                  </span>
                  {mirrorHosts.map((group) => (
                    <button
                      key={`mirror:${group.key}`}
                      type="button"
                      onClick={() => setActiveMirrorKey(group.key)}
                      className={`flex h-5 max-w-[160px] items-center gap-1.5 rounded-sm px-1.5 text-ui-sm ${
                        activeMirrorKey === group.key
                          ? "bg-background text-foreground shadow-sm"
                          : "text-foreground-subtle hover:text-foreground"
                      }`}
                      title={group.commands.at(-1)?.command ?? group.host}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          group.running ? "animate-pulse bg-amber-500" : "bg-emerald-500"
                        }`}
                      />
                      <span className="truncate">{group.host}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {mirrorHosts.length > 0 ? (
                <div className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
              ) : null}
              {currentSessions.map((session) => {
                const projectName =
                  getPathLeaf(session.cwd ?? "") || intl.formatMessage({ id: "terminal.title" });
                const title = formatTerminalTabTitle(projectName, session.index);
                return (
                  <TerminalTabTrigger
                    key={session.id}
                    session={session}
                    title={title}
                    closeLabel={intl.formatMessage({ id: "terminal.closeTab" }, { title })}
                    isActive={session.id === activeSession?.id}
                    onClose={handleCloseSession}
                  />
                );
              })}
            </TabsList>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isOfficeMode && (
              <Button
                type="button"
                size="icon-md"
                variant="ghost"
                onClick={handleCreateSession}
                title={intl.formatMessage({ id: "terminal.new" })}
                aria-label={intl.formatMessage({ id: "terminal.new" })}
              >
                <Plus className="h-4 w-4" />
              </Button>
            )}
            <Button
              type="button"
              size="icon-md"
              variant="ghost"
              onClick={onClose}
              data-testid={TID_TERMINAL_CLOSE_BUTTON}
              title={intl.formatMessage({ id: "terminal.close" })}
              aria-label={intl.formatMessage({ id: "terminal.close" })}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {mirrorHosts.map((group) => {
            const latest = group.commands.at(-1);
            return (
              <TabsContent
                key={`mirror:${group.key}`}
                value={`mirror:${group.key}`}
                forceMount
                className="h-full min-h-0 flex-1 data-[state=inactive]:hidden"
              >
                <div className="flex h-full min-h-0 flex-col">
                  <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-2 py-1 text-ui-sm text-foreground-subtle">
                    <Lock className="h-3.5 w-3.5" />
                    <span>{intl.formatMessage({ id: "terminal.mirror.readonly" })}</span>
                    <span className="truncate font-mono">
                      {group.user ? `${group.user}@` : ""}
                      {group.host}
                    </span>
                    <span className="text-foreground-subtle">· {group.commands.length} 条命令</span>
                    <div className="ml-auto flex items-center gap-2">
                      {group.running ? (
                        <span className="text-amber-500">{intl.formatMessage({ id: "terminal.mirror.running" })}</span>
                      ) : (
                        <>
                          <span>exit={latest?.exitCode ?? 0}</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => latest && handleMirrorTakeover(latest)}
                          >
                            {intl.formatMessage({ id: "terminal.mirror.takeover" })}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="min-h-0 flex-1">
                    <ShellMirrorSession commands={group.commands} />
                  </div>
                </div>
              </TabsContent>
            );
          })}
          {allSessions.map((session) => (
            <TabsContent
              key={session.id}
              value={session.id}
              forceMount
              className="h-full min-h-0 flex-1 data-[state=inactive]:hidden"
            >
              <TerminalSession
                sessionId={session.id}
                services={session.services}
                cwd={session.cwd}
                isVisible={
                  isVisible &&
                  session.workspaceKey === workspaceKey &&
                  session.id === activeSession?.id
                }
                isPanelResizing={isPanelResizing}
                isWindowsDesktop={isWindowsDesktop}
                onShellLabelChange={handleShellLabelChange}
                onExit={handleSessionExit}
                onOpenBrowserUrl={onOpenBrowserUrl}
              />
            </TabsContent>
          ))}
        </div>
      </Tabs>
    </section>
  );
}
