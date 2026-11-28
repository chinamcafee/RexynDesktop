import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CuaDriverClient } from "./driver.js";
import { mapZCodeTool, normalizeState } from "./mapping.js";
import { ObservationLedger, type ObservationViewport } from "./observation.js";

/** 会改变 UI 状态的工具；其余（观察、列表、剪贴板、屏幕尺寸）不参与动作准入。 */
const ACTION_TOOLS = new Set([
  "left_click",
  "double_click",
  "triple_click",
  "right_click",
  "middle_click",
  "left_click_drag",
  "scroll",
  "mouse_move",
  "type",
  "key",
  "set_value",
  "perform_action",
  "hold_key",
]);

const OBSERVE_TOOLS = new Set(["get_app_state", "screenshot", "zoom"]);

function numericArgument(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function toObservationViewport(input: unknown): ObservationViewport | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const width = typeof raw.width === "number" ? raw.width : 0;
  const height = typeof raw.height === "number" ? raw.height : 0;
  if (width <= 0 || height <= 0) return null;
  const viewport: ObservationViewport = { width, height };
  if (typeof raw.scale === "number" && raw.scale > 0) viewport.scale = raw.scale;
  if (typeof raw.image_width === "number" && raw.image_width > 0) viewport.imageWidth = raw.image_width;
  if (typeof raw.image_height === "number" && raw.image_height > 0) viewport.imageHeight = raw.image_height;
  const bounds = raw.window_bounds;
  if (bounds && typeof bounds === "object") {
    const b = bounds as Record<string, unknown>;
    if (
      typeof b.x === "number" &&
      typeof b.y === "number" &&
      typeof b.width === "number" &&
      typeof b.height === "number"
    ) {
      viewport.windowBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
  }
  return viewport;
}

export interface ComputerUseRuntimeContext {
  sessionId: string;
  runtimeScope: "main" | "subagent";
  workspaceKey: string;
  workspacePath?: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  turnId?: string;
  clientMode?: "web-remote-replayable" | "desktop-continuous";
  deliveryKind?: "web-remote-replayable" | "desktop-continuous";
  trace?: Record<string, unknown>;
}

export interface ComputerUseRuntimeExecuteInput {
  toolName: string;
  arguments?: unknown;
  context: ComputerUseRuntimeContext;
  signal?: AbortSignal;
}

export interface ComputerUseRuntime {
  execute(input: ComputerUseRuntimeExecuteInput): Promise<CallToolResult>;
  closeSession(context: ComputerUseRuntimeContext): Promise<void>;
  dispose(): Promise<void>;
}

export interface ComputerUseRuntimeOptions {
  brokerSocketPath?: string;
  refreshMarkerPath?: string;
  ensureBrokerAvailable?: () => Promise<void>;
  env?: Record<string, string | undefined>;
}

function textResult(value: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

function errorResult(message: string, code: string): CallToolResult {
  return textResult(JSON.stringify({ error: message, code }), true);
}

export function createComputerUseRuntime(options: ComputerUseRuntimeOptions = {}): ComputerUseRuntime {
  const env = options.env ?? process.env;
  const command = env.REXYN_CUA_DRIVER?.trim() || "cua-driver";
  const driver = new CuaDriverClient({ command, env });
  const sessions = new Map<
    string,
    { stateId?: string; captureId?: string; app?: string; ledger: ObservationLedger }
  >();

  return {
    async execute(input: ComputerUseRuntimeExecuteInput): Promise<CallToolResult> {
      if (input.context.runtimeScope === "subagent") {
        return errorResult("Computer Use is not available in subagent", "CUA_SUBAGENT_UNAVAILABLE");
      }
      const mapped = mapZCodeTool(input.toolName, input.arguments);
      if (mapped.unsupported) {
        if (input.toolName === "wait") {
          const ms = Number((input.arguments as { ms?: number } | undefined)?.ms ?? 0);
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(ms, 30_000))));
          return textResult({ ok: true, waited_ms: ms });
        }
        return errorResult(mapped.reason, "ACTION_UNAVAILABLE");
      }
      try {
        const sessionId = input.context.sessionId;
        const state = sessions.get(sessionId) ?? { ledger: new ObservationLedger() };
        sessions.set(sessionId, state);
        const args: Record<string, unknown> = { ...mapped.arguments };

        let actionObservationId: string | null = null;
        if (ACTION_TOOLS.has(input.toolName)) {
          const admission = state.ledger.admit({
            tool: input.toolName,
            captureId: typeof args.capture_id === "string" ? args.capture_id : undefined,
            x: numericArgument(args, "x"),
            y: numericArgument(args, "y"),
          });
          if (!admission.ok) return errorResult(admission.message, admission.code);
          actionObservationId = admission.observationId;
          if (args.capture_id === undefined && admission.captureId) args.capture_id = admission.captureId;
        }
        if (state.captureId && args.capture_id === undefined && input.toolName !== "request_access") {
          args.capture_id = state.captureId;
        }

        const result = await driver.callTool(mapped.tool, args, input.signal);
        if (OBSERVE_TOOLS.has(input.toolName)) {
          const normalized = normalizeState(result);
          if (typeof normalized.capture_id === "string") state.captureId = normalized.capture_id;
          if (typeof normalized.state_id === "string") state.stateId = normalized.state_id;
          if (typeof normalized.app === "string") state.app = normalized.app;
          const observation = state.ledger.observe({
            captureId: typeof normalized.capture_id === "string" ? normalized.capture_id : null,
            snapshotId: typeof normalized.snapshot_id === "string" ? normalized.snapshot_id : null,
            app: typeof normalized.app === "string" ? normalized.app : null,
            window: typeof normalized.window === "string" ? normalized.window : null,
            viewport: toObservationViewport(normalized.viewport),
          });
          sessions.set(sessionId, state);
          return textResult({ ...normalized, observation_id: observation.id });
        }
        if (ACTION_TOOLS.has(input.toolName)) state.ledger.markAction(actionObservationId);
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResult(message, "CUA_DRIVER_ERROR");
      }
    },
    async closeSession(context: ComputerUseRuntimeContext): Promise<void> {
      sessions.delete(context.sessionId);
      try {
        await driver.callTool("end_session", {});
      } catch {
        // closeSession is best-effort; the driver may already be gone.
      }
    },
    async dispose(): Promise<void> {
      sessions.clear();
      await driver.close();
    },
  };
}
