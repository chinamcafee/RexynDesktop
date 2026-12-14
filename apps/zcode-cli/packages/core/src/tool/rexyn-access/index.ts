import {
  REXYN_ACCESS_ACTIONS,
  rexynAccessSchema,
  CoreErrorType,
  createCoreError,
  type RexynAccessAction,
  type RexynAccessInput,
} from "@zcode/contracts";
import type { ToolEntry, ToolExecutionContext } from "../types.js";
import { bridgePort, accessOrigin } from "./adapter.js";
import { ACCESS_TIMEOUT_MS, MAX_ACCESS_BYTES } from "./contract.js";

const descriptions: Record<RexynAccessAction, string> = {
  list: "List only the current session's delegated connections in the named project and environment. Show the session ID to the user for verification.",
  preview:
    "Check an existing read-only delegation by entry_id or lease_id. Use exactly one ID. A missing delegation does not authorize opening an arbitrary address.",
  open: "Request five-minute read-only access to a registered entry_id for human review, or check an already approved lease_id. Supply one ID only. For a Desktop handoff, include its handoff_id with lease_id and generation. Pending review never means approval.",
  status:
    "Read current delegation level and expiry in this environment, optionally filtering by lease_id.",
  inspect:
    "Query the authorized service health or aggregate cluster node counts. Only a current delegated lease is accepted. No free-form commands.",
  release:
    "Detach this session by default. Choose scope lease only if explicitly granted permission to close it and no other clients are affected.",
};
type LocalSession = { clientMode?: string; deliveryKind?: string; taskType?: string };
export function canUseRexynAccess(config: LocalSession) {
  const kind = config.deliveryKind ?? config.clientMode;
  return (
    Boolean(accessOrigin()) &&
    kind === "desktop-continuous" &&
    config.clientMode !== "web-remote-replayable" &&
    (config.taskType === undefined ||
      config.taskType === "interactive" ||
      config.taskType === "fork")
  );
}
export { accessOrigin, createLocalProject, endAccessSession, postLocalCloud } from "./adapter.js";

function matches(verb: RexynAccessAction, input: RexynAccessInput) {
  if ("handoff_id" in input && input.handoff_id && (!input.lease_id || !input.generation))
    return false;
  if (
    "generation" in input &&
    input.generation !== undefined &&
    (!("lease_id" in input) || !input.lease_id)
  )
    return false;
  if (verb === "open" || verb === "preview")
    return (
      Boolean("entry_id" in input && input.entry_id) !==
      Boolean("lease_id" in input && input.lease_id)
    );
  return true;
}
type Permit = (ctx: ToolExecutionContext) => boolean;
function tool(verb: RexynAccessAction, permit: Permit): ToolEntry {
  const readOnly = verb !== "release" && verb !== "open";
  const sideEffectScope = readOnly ? "none" : "session";
  const name = "rexyn_access_" + verb;
  const schemas = rexynAccessSchema(verb);
  const handler = async (input: unknown, ctx: ToolExecutionContext) => {
    const args = schemas.runtimeInputSchema.safeParse(input);
    if (
      !args.success ||
      !matches(verb, args.data) ||
      !permit(ctx) ||
      (ctx.clientMode !== undefined && ctx.clientMode !== "desktop-continuous") ||
      (ctx.deliveryKind !== undefined && ctx.deliveryKind !== "desktop-continuous") ||
      ctx.runtimeScope !== "main" ||
      ctx.remoteSessionId ||
      ctx.automationTurn ||
      ctx.offPeakTurn ||
      !ctx.sessionId ||
      !ctx.toolCallId
    ) {
      throw createCoreError(CoreErrorType.ToolExecutionFailed, "access_invalid_scope", {
        recoverable: false,
      });
    }
    try {
      return await bridgePort.run(verb, args.data, {
        workspace: ctx.workspaceKey ?? ctx.workspaceIdentity ?? ctx.workspaceRoot,
        sessionId: ctx.sessionId,
        call: ctx.toolCallId,
        trace: ctx.traceId,
        signal: ctx.abortSignal,
      });
    } catch (error) {
      const code =
        error instanceof Error && /^access_[a-z_]+$/u.test(error.message)
          ? error.message
          : "access_unavailable";
      throw createCoreError(CoreErrorType.ToolExecutionFailed, code, {
        context: { toolCallId: ctx.toolCallId, toolName: name },
        recoverable: false,
      });
    }
  };
  return {
    capability: descriptions[verb],
    ...schemas,
    handler,
    metadata: {
      name,
      description: descriptions[verb],
      searchHint: "Rexyn delegated service access " + verb,
      shouldDefer: true,
      readOnly,
      destructive: false,
      concurrentSafe: readOnly,
      timeoutMs: ACCESS_TIMEOUT_MS,
      maxOutputBytes: MAX_ACCESS_BYTES,
      sideEffectScope,
      riskLevel: "low",
      needsApproval: false,
    },
    permission: {
      permission: "rexyn.access." + verb,
      reason: "Scoped to an already delegated binding or a human-reviewed request",
      riskLevel: "low",
      sideEffectScope,
      needsApproval: false,
      patternSources: ["toolName"],
      denyPriority: "beforeAsk",
    },
    timeout: { defaultMs: ACCESS_TIMEOUT_MS, maxMs: ACCESS_TIMEOUT_MS, allowCallOverride: false },
    cancellation: {
      supported: true,
      cleanup: "none",
      userVisibleMessage: "Access request cancelled. Check the original operation before retrying.",
    },
    resultBudget: {
      maxInlineBytes: MAX_ACCESS_BYTES,
      maxModelBytes: MAX_ACCESS_BYTES,
      strategy: "truncate",
      preview: { maxBytes: MAX_ACCESS_BYTES, direction: "head" },
    },
    trace: {
      required: true,
      propagateToAdapters: true,
      recordInput: "summary",
      recordOutput: "summary",
    },
  };
}

export function localAccessEntries(permit: Permit) {
  return accessOrigin() ? REXYN_ACCESS_ACTIONS.map((verb) => tool(verb, permit)) : [];
}
