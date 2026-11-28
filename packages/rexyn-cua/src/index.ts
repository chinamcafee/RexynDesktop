import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CuaDriverClient } from "./driver.js";
import { mapZCodeTool, normalizeState } from "./mapping.js";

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
  const sessions = new Map<string, { stateId?: string; captureId?: string; app?: string }>();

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
        const state = sessions.get(input.context.sessionId) ?? {};
        const args: Record<string, unknown> = { ...mapped.arguments };
        if (state.captureId && args.capture_id === undefined && input.toolName !== "request_access") {
          args.capture_id = state.captureId;
        }
        const result = await driver.callTool(mapped.tool, args, input.signal);
        if (input.toolName === "get_app_state" || input.toolName === "screenshot" || input.toolName === "zoom") {
          const normalized = normalizeState(result);
          if (typeof normalized.capture_id === "string") state.captureId = normalized.capture_id;
          if (typeof normalized.state_id === "string") state.stateId = normalized.state_id;
          if (typeof normalized.app === "string") state.app = normalized.app;
          sessions.set(input.context.sessionId, state);
          return textResult(normalized);
        }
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
