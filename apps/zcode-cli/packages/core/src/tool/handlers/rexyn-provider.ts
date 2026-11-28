import {
  REXYN_PROVIDER_STATUS_TOOL_NAME,
  RexynProviderStatusInputJsonSchema,
  RexynProviderStatusInputSchema,
  RexynProviderStatusOutputJsonSchema,
  RexynProviderStatusOutputSchema,
  RexynProviderStatusRuntimeInputSchema,
  RexynProviderStatusRuntimeOutputSchema,
  type RexynProviderStatusOutput,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";
import { createRexynBridgeError, resolveRexynBridgeURL } from "./rexyn-project.js";

const MAX_PROVIDER_STATUS_BYTES = 64 * 1024;
const DESCRIPTION = [
  "# RexynProviderStatus",
  "",
  "Read secret-free provider credential status through the local RexynBridge.",
  "",
  "Call this before asking the user to create a cloud API credential. If a provider is missing credentials and `can_create=true`, ask for explicit permission to create/store a least-privilege API credential. If the user declines, use the console live-information fallback.",
  "",
  "This tool never returns SecretId/SecretKey values.",
].join("\n");

const handler: ToolHandler = async (input, context) => {
  RexynProviderStatusInputSchema.parse(input ?? {});
  const bridgeURL = resolveRexynBridgeURL();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = process.env.REXYN_BRIDGE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(`${bridgeURL}/api/providers/credentials`, {
      method: "GET",
      headers,
      signal: context.abortSignal,
    });
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge provider credential request failed: ${error instanceof Error ? error.message : String(error)}`,
      { toolCallId: context.toolCallId, toolName: REXYN_PROVIDER_STATUS_TOOL_NAME, bridgeURL },
    );
  }
  const bodyText = await response.text();
  let payload: unknown;
  try {
    payload = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const errorPayload = payload as { error?: unknown } | null;
    throw createRexynBridgeError(
      typeof errorPayload?.error === "string"
        ? errorPayload.error
        : bodyText.trim() || `RexynBridge returned HTTP ${response.status}`,
      { toolCallId: context.toolCallId, toolName: REXYN_PROVIDER_STATUS_TOOL_NAME, status: response.status, bridgeURL },
    );
  }
  try {
    return RexynProviderStatusOutputSchema.parse(payload) as RexynProviderStatusOutput;
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge returned invalid provider credential status: ${error instanceof Error ? error.message : String(error)}`,
      { toolCallId: context.toolCallId, toolName: REXYN_PROVIDER_STATUS_TOOL_NAME, bridgeURL },
    );
  }
};

export const rexynProviderStatusToolEntry: ToolEntry = {
  capability: "Read secret-free cloud provider credential status from RexynBridge",
  metadata: {
    shouldDefer: false,
    name: REXYN_PROVIDER_STATUS_TOOL_NAME,
    searchHint: "check whether a cloud provider API credential is configured",
    description: DESCRIPTION,
    readOnly: true,
    destructive: false,
    concurrentSafe: true,
    timeoutMs: 15_000,
    maxOutputBytes: MAX_PROVIDER_STATUS_BYTES,
    sideEffectScope: "none",
    riskLevel: "low",
    needsApproval: false,
  },
  handler,
  inputSchema: RexynProviderStatusInputJsonSchema,
  outputSchema: RexynProviderStatusOutputJsonSchema,
  runtimeInputSchema: RexynProviderStatusRuntimeInputSchema,
  runtimeOutputSchema: RexynProviderStatusRuntimeOutputSchema,
  permission: {
    permission: "rexyn.provider.status",
    reason: "Read-only provider credential status; no secrets are returned",
    riskLevel: "low",
    sideEffectScope: "none",
    needsApproval: false,
    patternSources: ["toolName"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_PROVIDER_STATUS_BYTES,
    maxModelBytes: MAX_PROVIDER_STATUS_BYTES,
    strategy: "truncate",
    preview: { maxBytes: MAX_PROVIDER_STATUS_BYTES, direction: "head" },
  },
  timeout: { defaultMs: 15_000, maxMs: 15_000, allowCallOverride: false },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "Provider credential status request was cancelled",
  },
  trace: { required: true, propagateToAdapters: false, recordInput: "summary", recordOutput: "summary" },
};
