import {
  REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME,
  RexynProjectBindClusterInputJsonSchema,
  RexynProjectBindClusterInputSchema,
  RexynProjectBindClusterOutputJsonSchema,
  RexynProjectBindClusterOutputSchema,
  RexynProjectBindClusterRuntimeInputSchema,
  RexynProjectBindClusterRuntimeOutputSchema,
  type RexynProjectBindClusterInput,
  type RexynProjectBindClusterOutput,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";
import { createRexynBridgeError, resolveRexynBridgeURL } from "./rexyn-project.js";

const MAX_REXYN_BIND_OUTPUT_BYTES = 64 * 1024;
const REXYN_PROJECT_BIND_CLUSTER_DESCRIPTION = [
  "# RexynProjectBindCluster",
  "",
  "Bind an already verified K3s cluster to a RexynOps DeploymentProject through the local RexynBridge.",
  "",
  "This tool writes cluster/project metadata only. It does not purchase, create, modify or delete cloud resources, and it must not receive the cluster join token or private key.",
  "",
  "Use only after the cluster bootstrap has been verified: all three HA servers Ready, control-plane membership present, and the API endpoint reachable.",
].join("\n");

const rexynProjectBindClusterHandler: ToolHandler = async (input, context) => {
  const parsed = RexynProjectBindClusterInputSchema.parse(input) as RexynProjectBindClusterInput;
  const bridgeURL = resolveRexynBridgeURL();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = process.env.REXYN_BRIDGE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${bridgeURL}/api/projects/bind-cluster`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        project_id: parsed.project_id,
        name: parsed.name,
        provider: parsed.provider,
        region: parsed.region,
        k8s_version: parsed.k8s_version,
        kubeconfig_path: parsed.kubeconfig_path,
        api_endpoint: parsed.api_endpoint,
        node_ips: parsed.node_ips,
      }),
      signal: context.abortSignal,
    });
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge bind request failed: ${error instanceof Error ? error.message : String(error)}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME,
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
      toolName: REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME,
      status: response.status,
      bridgeURL,
    });
  }

  try {
    return RexynProjectBindClusterOutputSchema.parse(payload) as RexynProjectBindClusterOutput;
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge returned an invalid cluster payload: ${error instanceof Error ? error.message : String(error)}`,
      {
        toolCallId: context.toolCallId,
        toolName: REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME,
        bridgeURL,
      },
    );
  }
};

function formatRexynProjectBindClusterModelContent(output: unknown): string {
  const parsed = RexynProjectBindClusterOutputSchema.parse(output);
  return [
    `Bound cluster "${parsed.cluster.name}" to project "${parsed.project.name}".`,
    `Cluster ID: ${parsed.cluster.id}`,
    `Project ID: ${parsed.project.id}`,
    `Provider: ${parsed.cluster.provider ?? parsed.project.provider ?? "unspecified"}`,
    `Region: ${parsed.cluster.region ?? "unspecified"}`,
    `K3s: ${parsed.cluster.k8s_version ?? "unspecified"}`,
    `Status: ${parsed.cluster.status}`,
  ].join("\n");
}

export const rexynProjectBindClusterToolEntry: ToolEntry = {
  capability: "Bind a verified RexynOps cluster to a DeploymentProject through RexynBridge",
  metadata: {
    shouldDefer: false,
    name: REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME,
    searchHint: "bind an existing cluster to a deployment project",
    description: REXYN_PROJECT_BIND_CLUSTER_DESCRIPTION,
    readOnly: false,
    destructive: false,
    concurrentSafe: false,
    timeoutMs: 30_000,
    maxOutputBytes: MAX_REXYN_BIND_OUTPUT_BYTES,
    sideEffectScope: "workspace",
    riskLevel: "low",
    needsApproval: true,
  },
  handler: rexynProjectBindClusterHandler,
  formatModelContent: formatRexynProjectBindClusterModelContent,
  inputSchema: RexynProjectBindClusterInputJsonSchema,
  outputSchema: RexynProjectBindClusterOutputJsonSchema,
  runtimeInputSchema: RexynProjectBindClusterRuntimeInputSchema,
  runtimeOutputSchema: RexynProjectBindClusterRuntimeOutputSchema,
  permission: {
    permission: "rexyn.project.bindCluster",
    reason: "Bind verified cluster metadata to a DeploymentProject; no cloud resources are changed",
    riskLevel: "low",
    sideEffectScope: "workspace",
    needsApproval: true,
    patternSources: ["toolName", "input"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_REXYN_BIND_OUTPUT_BYTES,
    maxModelBytes: MAX_REXYN_BIND_OUTPUT_BYTES,
    strategy: "truncate",
    preview: {
      maxBytes: MAX_REXYN_BIND_OUTPUT_BYTES,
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
    userVisibleMessage: "Cluster binding was cancelled before RexynBridge returned",
  },
  trace: {
    required: true,
    propagateToAdapters: false,
    recordInput: "summary",
    recordOutput: "summary",
  },
};