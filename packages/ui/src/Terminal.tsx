import { Bot, EyeOff, Lock, Plus, RotateCcw, TerminalSquare, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IServiceAccessor } from "@zcode/services";
import { TID_TERMINAL, TID_TERMINAL_CLOSE_BUTTON } from "@zcode/shared/test-ids";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useIsOfficeMode } from "@/hooks/useInterfaceMode.js";
import { logger } from "@/logger.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { Button } from "@/components/ui/button.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.js";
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

type MirrorGroup = {
  key: string;
  host: string;
  user: string;
  commands: MirrorCommand[];
  running: boolean;
};

export function Terminal({
  services,
  cwd,
  workspaceIdentity,
  openWorkspaceKeys,
  isVisible,
  isPanelResizing = false,
  isWindowsDesktop = false,
  sessionId,
  onClose,
  onOpenBrowserUrl,
}: {
  services: IServiceAccessor;
  /** 当前会话 id：镜像事件同时写入该会话的 debugLog/shell-mirror.jsonl */
  sessionId?: string;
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
    const groups = new Map<string, MirrorGroup>();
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
  // 关闭语义：执行中只“隐藏”，结束后才允许销毁（销毁前弹窗确认）。
  const [hiddenMirrorKeys, setHiddenMirrorKeys] = useState<string[]>([]);
  const [dismissedMirrorKeys, setDismissedMirrorKeys] = useState<string[]>([]);
  const [showHiddenMirrors, setShowHiddenMirrors] = useState(false);
  const [panelCategory, setPanelCategory] = useState<"terminal" | "ai">("terminal");
  const [panelWidth, setPanelWidth] = useState(() => {
    const stored = Number(window.localStorage?.getItem("rexyn.terminal.panelWidth"));
    return Number.isFinite(stored) && stored >= 180 && stored <= 360 ? stored : 224;
  });
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  // 拖拽期间挂起 PTY resize：宽度连续变化会让 shell 每帧重绘一遍提示符，
  // 看起来就是“条目疯狂刷新”。松手后再做一次 final fit。
  const [railResizing, setRailResizing] = useState(false);
  const resizeFrameRef = useRef<number | null>(null);
  const requestConfirmation = useConfirmDialog();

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

  const handleCreateSession = useCallback((initialInput?: string) => {
    setPanelCategory("terminal");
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
      // 从镜像命令里还原一个可交互的 ssh：去掉末尾的 `bash -s` / `sudo -n bash -s`，
      // 其余 -i/key/Options 原样保留，直接在新 PTY 里执行，接管后就是远端 shell。
      const base = command.command
        .replace(/\s+sudo\s+-n\s+bash\s+-s\s*$/, "")
        .replace(/\s+bash\s+-s\s*$/, "")
        .trim();
      const ssh = base.startsWith("ssh ") ? `${base}\n` : "";
      if (ssh) {
        void navigator.clipboard?.writeText(ssh.trim()).catch(() => undefined);
      }
      handleCreateSession(ssh || undefined);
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
  const visibleMirrorHosts = mirrorHosts.filter(
    (group) => !hiddenMirrorKeys.includes(group.key) && !dismissedMirrorKeys.includes(group.key),
  );
  const hiddenMirrorHosts = mirrorHosts.filter(
    (group) => hiddenMirrorKeys.includes(group.key) && !dismissedMirrorKeys.includes(group.key),
  );
  const activeMirrorGroup = visibleMirrorHosts.find((group) => group.key === activeMirrorKey) ?? null;

  useEffect(() => {
    try { window.localStorage?.setItem("rexyn.terminal.panelWidth", String(panelWidth)); } catch { /* ignore */ }
  }, [panelWidth]);
  useEffect(() => {
    if (panelCategory === "ai" && visibleMirrorHosts.length === 0 && hiddenMirrorHosts.length === 0) {
      setPanelCategory("terminal");
    }
  }, [hiddenMirrorHosts.length, panelCategory, visibleMirrorHosts.length]);

  // 拖拽左边缘调整列表区宽度：限死 180–360，避免拖没或占满。
  const beginPanelResize = useCallback((event: React.PointerEvent) => {
    event.preventDefault();
    resizeRef.current = { startX: event.clientX, startWidth: panelWidth };
    setRailResizing(true);
    const move = (moveEvent: PointerEvent) => {
      const state = resizeRef.current;
      if (!state) return;
      const next = state.startWidth - (moveEvent.clientX - state.startX);
      if (resizeFrameRef.current !== null) return;
      resizeFrameRef.current = window.requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        setPanelWidth(Math.min(360, Math.max(180, next)));
      });
    };
    const stop = () => {
      resizeRef.current = null;
      if (resizeFrameRef.current !== null) {
        window.cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
      setRailResizing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }, [panelWidth]);

  const hideMirrorGroup = useCallback((key: string) => {
    setHiddenMirrorKeys((current) => (current.includes(key) ? current : [...current, key]));
    setActiveMirrorKey((current) => (current === key ? null : current));
  }, []);

  const closeMirrorGroup = useCallback(
    async (group: MirrorGroup) => {
      if (group.running) {
        hideMirrorGroup(group.key);
        return;
      }
      const confirmed = await requestConfirmation({
        title: intl.formatMessage({ id: "terminal.mirror.destroy.title" }, { host: group.host }),
        description: intl.formatMessage(
          { id: "terminal.mirror.destroy.description" },
          { host: group.host, count: group.commands.length },
        ),
        confirmLabel: intl.formatMessage({ id: "terminal.mirror.destroy.confirm" }),
        confirmVariant: "destructive",
      });
      if (!confirmed) return;
      setDismissedMirrorKeys((current) => [...current, group.key]);
      setActiveMirrorKey((current) => (current === group.key ? null : current));
    },
    [hideMirrorGroup, intl, requestConfirmation],
  );

  const restoreMirrorGroup = useCallback((key: string) => {
    setHiddenMirrorKeys((current) => current.filter((item) => item !== key));
    setActiveMirrorKey(key);
    setShowHiddenMirrors(false);
  }, []);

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
        orientation="vertical"
        className="flex h-full min-h-0 flex-col gap-2"
      >
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-ui-base font-medium text-foreground">
              {intl.formatMessage({ id: "terminal.title" })}
            </span>
            {activeMirrorGroup ? (
              <span className="flex items-center gap-1 rounded-full border border-border/70 bg-muted/50 px-2 py-0.5 text-ui-sm text-foreground-subtle">
                <Lock className="h-3 w-3" />
                {intl.formatMessage({ id: "terminal.mirror.readonly" })}
                <span className="text-foreground">{activeMirrorGroup.host}</span>
              </span>
            ) : activeSession?.shellLabel ? (
              <span className="truncate text-ui-sm text-foreground-subtle">{activeSession.shellLabel}</span>
            ) : null}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {!isOfficeMode && (
              <Button
                type="button"
                size="icon-md"
                variant="ghost"
                onClick={() => handleCreateSession()}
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

        <div className="flex min-h-0 flex-1 gap-2">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            {visibleMirrorHosts.map((group) => {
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
                      <span>· {group.commands.length} 条命令</span>
                      <div className="ml-auto flex items-center gap-2">
                        {group.running ? (
                          <span className="text-amber-500">{intl.formatMessage({ id: "terminal.mirror.running" })}</span>
                        ) : (
                          <>
                            <span>exit={latest?.exitCode ?? 0}</span>
                            {latest?.command.startsWith("ssh ") ? (
                              <Button type="button" size="sm" variant="outline" onClick={() => latest && handleMirrorTakeover(latest)}>
                              {intl.formatMessage({ id: "terminal.mirror.takeover" })}
                              </Button>
                            ) : null}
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
                  isVisible={isVisible && session.workspaceKey === workspaceKey && session.id === activeSession?.id}
                  isPanelResizing={isPanelResizing || railResizing}
                  initialInput={session.initialInput}
                  isWindowsDesktop={isWindowsDesktop}
                  onShellLabelChange={handleShellLabelChange}
                  onExit={handleSessionExit}
                  onOpenBrowserUrl={onOpenBrowserUrl}
                />
              </TabsContent>
            ))}
          </div>

          <aside
            className="relative flex shrink-0 flex-col overflow-hidden rounded-md border border-border/60 bg-muted/20"
            style={{ width: panelWidth }}
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={intl.formatMessage({ id: "terminal.panel.resize" })}
              className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-col-resize select-none bg-transparent transition-colors hover:bg-primary/40"
              onPointerDown={beginPanelResize}
            />
            <div className="flex shrink-0 items-center gap-1 border-b border-border/60 p-1">
              {(
                [
                  ["terminal", `${intl.formatMessage({ id: "terminal.mirror.group.terminal" })}`, currentSessions.length],
                  ["ai", `${intl.formatMessage({ id: "terminal.mirror.group.ai" })}`, visibleMirrorHosts.length],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPanelCategory(key)}
                  className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-sm px-2 py-1 text-ui-sm transition-colors ${
                    panelCategory === key
                      ? "bg-background font-medium text-foreground shadow-sm"
                      : "text-foreground-subtle hover:bg-background/60 hover:text-foreground"
                  }`}
                >
                  {key === "ai" ? <Bot className="h-3.5 w-3.5 shrink-0" /> : <TerminalSquare className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{label}</span>
                  <span className="rounded-full bg-muted px-1.5 text-[11px] text-foreground-subtle">{count}</span>
                </button>
              ))}
            </div>

            <TabsList className="flex h-full min-h-0 w-full flex-col items-stretch gap-0.5 overflow-y-auto p-1">
              {panelCategory === "ai" ? (
                <>
                  {hiddenMirrorHosts.length > 0 ? (
                    <button
                      type="button"
                      className="flex items-center gap-1.5 rounded px-1.5 py-1 text-left text-ui-sm text-foreground-subtle hover:bg-accent/60 hover:text-foreground"
                      onClick={() => setShowHiddenMirrors((value) => !value)}
                    >
                      <EyeOff className="h-3 w-3" />
                      <span>{intl.formatMessage({ id: "terminal.mirror.hidden" }, { count: hiddenMirrorHosts.length })}</span>
                    </button>
                  ) : null}
                  {showHiddenMirrors
                    ? hiddenMirrorHosts.map((group) => (
                        <button
                          key={`restore:${group.key}`}
                          type="button"
                          className="flex items-center gap-1.5 rounded px-1.5 py-1 pl-4 text-left text-ui-sm text-foreground-subtle hover:bg-accent hover:text-foreground"
                          onClick={() => restoreMirrorGroup(group.key)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span className="truncate">{group.host}</span>
                        </button>
                      ))
                    : null}
                  {visibleMirrorHosts.map((group) => (
                    <TabsTrigger
                      key={`mirror:${group.key}`}
                      value={`mirror:${group.key}`}
                      className="group/mirror relative flex w-full items-center gap-1.5 rounded-sm border-l-2 border-transparent px-1.5 py-1 text-left text-ui-sm text-foreground-subtle transition-colors hover:bg-accent/50 hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground"
                      title={group.commands.at(-1)?.command ?? group.host}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          group.running ? "animate-pulse bg-amber-500" : "bg-emerald-500"
                        }`}
                      />
                      <span className="min-w-0 flex-1 truncate">{group.host}</span>
                      <span className="shrink-0 text-[11px] text-foreground-subtle">{group.commands.length}</span>
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={intl.formatMessage({ id: "terminal.mirror.close" }, { host: group.host })}
                        className="ml-0.5 shrink-0 rounded p-0.5 opacity-0 hover:bg-background group-hover/mirror:opacity-100"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          void closeMirrorGroup(group);
                        }}
                      >
                        {group.running ? <EyeOff className="h-3 w-3" /> : <Trash2 className="h-3 w-3" />}
                      </span>
                    </TabsTrigger>
                  ))}
                  {visibleMirrorHosts.length === 0 && hiddenMirrorHosts.length === 0 ? (
                    <div className="px-2 py-3 text-ui-sm text-foreground-subtle">
                      {intl.formatMessage({ id: "terminal.mirror.empty" })}
                    </div>
                  ) : null}
                </>
              ) : (
                currentSessions.map((session) => {
                  const projectName =
                    getPathLeaf(session.cwd ?? "") || intl.formatMessage({ id: "terminal.title" });
                  const title = formatTerminalTabTitle(projectName, session.index);
                  return (
                    <TabsTrigger
                      key={session.id}
                      value={session.id}
                      className="group/native relative flex w-full items-center gap-1.5 rounded-sm border-l-2 border-transparent px-1.5 py-1 text-left text-ui-sm text-foreground-subtle transition-colors hover:bg-accent/50 hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground"
                      title={title}
                    >
                      <TerminalSquare className="h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={intl.formatMessage({ id: "terminal.closeTab" }, { title })}
                        className="shrink-0 rounded p-0.5 opacity-0 hover:bg-background group-hover/native:opacity-100"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleCloseSession(session.id);
                        }}
                      >
                        <X className="h-3 w-3" />
                      </span>
                    </TabsTrigger>
                  );
                })
              )}
            </TabsList>
          </aside>
        </div>
      </Tabs>
    </section>
  );
}
