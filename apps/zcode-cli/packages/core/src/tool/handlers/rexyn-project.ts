import {
  CoreErrorType,
  REXYN_PROJECT_CREATE_TOOL_NAME,
  RexynProjectCreateInputJsonSchema,
  RexynProjectCreateInputSchema,
  RexynProjectCreateOutputJsonSchema,
  RexynProjectCreateOutputSchema,
  RexynProjectCreateRuntimeInputSchema,
  RexynProjectCreateRuntimeOutputSchema,
  createCoreError,
  type RexynProjectCreateInput,
  type RexynProjectCreateOutput,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";

const DEFAULT_REXYN_BRIDGE_URL = "http://127.0.0.1:8787";
const MAX_REXYN_PROJECT_OUTPUT_BYTES = 64 * 1024;
const REXYN_PROJECT_CREATE_DESCRIPTION = [
  "# RexynProjectCreate",
  "",
  "Create one RexynOps DeploymentProject **metadata record** through the local RexynBridge.",
  "",
  "This tool does not purchase, start, modify or delete any cloud resource. It only writes the project, its environment/provider/profile and its managed workspace. Use `rexyn-compute-provision` later to add HA K3s, single-node K3s, Docker-host or bare-Linux compute resources; a project may combine these over time.",
  "",
  "Rules:",
  "- Create exactly one project for exactly one environment (dev/test/prod/staging).",
  "- `provider` must come from the current Rexyn provider catalog/session; never invent a provider or fall back to a cloud vendor.",
  "- RexynDesktop is domain-agnostic: do not offer built-in application or profile presets. Use a user-supplied name, otherwise the project name, and omit `profile` when the user has not provided one.",
  "- Do not use Bash/curl as a substitute for this tool.",
  "- If the tool returns a Bridge error, report the error and stop; do not retry with different provider values.",
].join("\n");

export function resolveRexynBridgeURL(): string {
  const raw = process.env.REXYN_BRIDGE_URL?.trim() || DEFAULT_REXYN_BRIDGE_URL;
  return raw.replace(/\/+$/u, "");
}

export function createRexynBridgeError(message: string, context: Record<string, unknown>): Error {
  return createCoreError(CoreErrorType.ToolExecutionFailed, message, {
    context,
    recoverable: true,
  });
}

type ProviderCatalogEntry = { id?: unknown; status?: unknown; label?: unknown };

async function assertProviderAvailable(
  bridgeURL: string,
  provider: string,
  headers: Record<string, string>,
  context: { toolCallId: string; abortSignal: AbortSignal },
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${bridgeURL}/api/providers`, {
      method: "GET",
      headers,
      signal: context.abortSignal,
    });
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge provider catalog request failed: ${error instanceof Error ? error.message : String(error)}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
        bridgeURL,
      },
    );
  }
  const bodyText = await response.text();
  let payload: { providers?: ProviderCatalogEntry[] } | null = null;
  try {
    payload = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw createRexynBridgeError(
      `RexynBridge provider catalog returned HTTP ${response.status}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
        bridgeURL,
      },
    );
  }
  const normalized = provider.trim().toLowerCase();
  const entry = payload?.providers?.find(
    (candidate) => typeof candidate.id === "string" && candidate.id.toLowerCase() === normalized,
  );
  if (!entry) {
    throw createRexynBridgeError(`Unknown Rexyn provider "${provider}". Use a provider from the bridge provider catalog.`, {
      toolCallId: context.toolCallId,
      toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
      bridgeURL,
      provider,
    });
  }
  if (entry.status !== "available") {
    const label = typeof entry.label === "string" ? entry.label : provider;
    throw createRexynBridgeError(
      `Provider "${provider}" (${label}) is ${String(entry.status ?? "unavailable")}; it is not available for project creation.`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
        bridgeURL,
        provider,
        status: entry.status,
      },
    );
  }
}

const rexynProjectCreateHandler: ToolHandler = async (input, context) => {
  const parsed = RexynProjectCreateInputSchema.parse(input) as RexynProjectCreateInput;
  const bridgeURL = resolveRexynBridgeURL();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = process.env.REXYN_BRIDGE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  await assertProviderAvailable(bridgeURL, parsed.provider, headers, context);

  let response: Response;
  try {
    response = await fetch(`${bridgeURL}/api/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: parsed.name,
        application_name: parsed.application_name,
        environment: parsed.environment,
        provider: parsed.provider,
        profile: parsed.profile,
        // The shared sidebar keeps this Vibe conversation under the new project even
        // before it is rebound to the managed project workspace.
        source_session_id: context.sessionId,
        source_workspace_path: context.workspaceRoot,
        ...(parsed.cluster_id !== undefined ? { cluster_id: parsed.cluster_id } : {}),
      }),
      signal: context.abortSignal,
    });
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge request failed: ${error instanceof Error ? error.message : String(error)}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
        bridgeURL,
      },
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
    const errorMessage =
      typeof errorPayload?.error === "string"
        ? errorPayload.error
        : bodyText.trim() || `RexynBridge returned HTTP ${response.status}`;
    throw createRexynBridgeError(errorMessage, {
      toolCallId: context.toolCallId,
      toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
      status: response.status,
      bridgeURL,
    });
  }

  try {
    return RexynProjectCreateOutputSchema.parse(payload) as RexynProjectCreateOutput;
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge returned an invalid project payload: ${error instanceof Error ? error.message : String(error)}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_CREATE_TOOL_NAME,
        bridgeURL,
      },
    );
  }
};

function formatRexynProjectCreateModelContent(output: unknown): string {
  const parsed = RexynProjectCreateOutputSchema.parse(output);
  const project = parsed.project;
  return [
    `Created deployment project "${project.name}".`,
    `Environment: ${project.environment}`,
    `Provider: ${project.provider ?? "unspecified"}`,
    `Profile: ${project.profile ?? "unspecified"}`,
    `Status: ${project.status}`,
    `Project ID: ${project.id}`,
    `Workspace: ${project.workspace_path ?? "unspecified"}`,
  ].join("\n");
}

export const rexynProjectCreateToolEntry: ToolEntry = {
  capability: "Create a RexynOps DeploymentProject metadata record through RexynBridge",
  metadata: {
    shouldDefer: false,
    name: REXYN_PROJECT_CREATE_TOOL_NAME,
    searchHint: "create a deployment project",
    description: REXYN_PROJECT_CREATE_DESCRIPTION,
    readOnly: false,
    destructive: false,
    concurrentSafe: false,
    timeoutMs: 30_000,
    maxOutputBytes: MAX_REXYN_PROJECT_OUTPUT_BYTES,
    sideEffectScope: "workspace",
    riskLevel: "low",
    needsApproval: true,
  },
  handler: rexynProjectCreateHandler,
  formatModelContent: formatRexynProjectCreateModelContent,
  inputSchema: RexynProjectCreateInputJsonSchema,
  outputSchema: RexynProjectCreateOutputJsonSchema,
  runtimeInputSchema: RexynProjectCreateRuntimeInputSchema,
  runtimeOutputSchema: RexynProjectCreateRuntimeOutputSchema,
  permission: {
    permission: "rexyn.project.create",
    reason: "Create a DeploymentProject metadata record and its managed workspace",
    riskLevel: "low",
    sideEffectScope: "workspace",
    needsApproval: true,
    patternSources: ["toolName", "input"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_REXYN_PROJECT_OUTPUT_BYTES,
    maxModelBytes: MAX_REXYN_PROJECT_OUTPUT_BYTES,
    strategy: "truncate",
    preview: {
      maxBytes: MAX_REXYN_PROJECT_OUTPUT_BYTES,
      direction: "head",
    },
  },
  timeout: {
    defaultMs: 30_000,
    maxMs: 30_000,
    allowCallOverride: false,
  },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "Deployment project creation was cancelled before the Bridge returned",
  },
  trace: {
    required: true,
    propagateToAdapters: false,
    recordInput: "summary",
    recordOutput: "summary",
  },
};