import {
  CoreErrorType,
  REXYN_CLOUD_EXECUTE_TOOL_NAME,
  REXYN_CLOUD_PLAN_TOOL_NAME,
  RexynCloudExecuteInputJsonSchema,
  RexynCloudExecuteInputSchema,
  RexynCloudExecuteOutputJsonSchema,
  RexynCloudExecuteOutputSchema,
  RexynCloudExecuteRuntimeInputSchema,
  RexynCloudExecuteRuntimeOutputSchema,
  RexynCloudPlanInputJsonSchema,
  RexynCloudPlanInputSchema,
  RexynCloudPlanOutputJsonSchema,
  RexynCloudPlanOutputSchema,
  RexynCloudPlanRuntimeInputSchema,
  RexynCloudPlanRuntimeOutputSchema,
  createCoreError,
  type RexynCloudExecuteInput,
  type RexynCloudExecuteOutput,
  type RexynCloudPlanInput,
  type RexynCloudPlanOutput,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";
import { createRexynBridgeError, resolveRexynBridgeURL } from "./rexyn-project.js";

const MAX_CLOUD_OUTPUT_BYTES = 96 * 1024;
const CLOUD_PLAN_DESCRIPTION = [
  "# RexynCloudPlan",
  "",
  "Create a cloud provisioning plan for a DeploymentProject through RexynBridge.",
  "",
  "This writes a local pending plan and does NOT purchase or create any cloud resource. The plan must be approved in RexynOps before `RexynCloudExecute` can run.",
  "",
  "Each plan provisions one resource group. `deployment_mode` selects k3s-ha (3 servers + agents), k3s-single, docker or linux-bare. A DeploymentProject may call this tool multiple times to combine resource groups. The budget is a hard cap in cents; a plan whose estimated cost exceeds it is rejected.",
  "Cloud resource names must use the user's project prefix; never put Rexyn in a customer cloud resource name.",
].join("\n");
const CLOUD_EXECUTE_DESCRIPTION = [
  "# RexynCloudExecute",
  "",
  "Execute an approved `RexynCloudPlan` through the configured provider adapter.",
  "",
  "This is a paid/resource-creating operation. It requires the exact approval id issued for the current plan hash; expired plans, mismatched approvals, over-budget plans and unavailable providers are rejected.",
  "",
  "Never infer or fabricate an approval id. Never call this tool without an explicit user approval.",
].join("\n");

async function postBridge(
  path: string,
  body: unknown,
  context: { toolCallId: string; abortSignal: AbortSignal },
  toolName: string,
): Promise<unknown> {
  const bridgeURL = resolveRexynBridgeURL();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = process.env.REXYN_BRIDGE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(`${bridgeURL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: context.abortSignal,
    });
  } catch (error) {
    throw createRexynBridgeError(
      `RexynBridge request failed: ${error instanceof Error ? error.message : String(error)}`,
      { toolCallId: context.toolCallId, toolName, bridgeURL },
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
    const message =
      typeof errorPayload?.error === "string"
        ? errorPayload.error
        : bodyText.trim() || `RexynBridge returned HTTP ${response.status}`;
    throw createRexynBridgeError(message, {
      toolCallId: context.toolCallId,
      toolName,
      status: response.status,
      bridgeURL,
    });
  }
  return payload;
}

const rexynCloudPlanHandler: ToolHandler = async (input, context) => {
  const parsed = RexynCloudPlanInputSchema.parse(input) as RexynCloudPlanInput;
  const payload = await postBridge(
    "/api/cloud/plan",
    {
      project_id: parsed.project_id,
      provider: parsed.provider ?? "",
      name: parsed.name,
      region: parsed.region,
      zone: parsed.zone ?? "",
      instance_type: parsed.instance_type ?? "",
      image: parsed.image ?? "",
      deployment_mode: parsed.deployment_mode,
      host_count: parsed.host_count ?? 0,
      servers: parsed.servers ?? 0,
      agents: parsed.agents ?? 0,
      budget_cents: parsed.budget_cents,
      currency: parsed.currency,
      k8s_version: parsed.k8s_version ?? "",
      vpc_id: parsed.vpc_id ?? "",
      subnet_id: parsed.subnet_id ?? "",
      security_group_ids: parsed.security_group_ids ?? [],
      key_ids: parsed.key_ids ?? [],
      public_ip: parsed.public_ip ?? false,
      internet_max_bandwidth_out: parsed.internet_max_bandwidth_out ?? 5,
      ssh_access_mode: parsed.ssh_access_mode ?? "local_keypair",
      instance_name: parsed.instance_name ?? "",
      system_disk_size_gb: parsed.system_disk_size_gb ?? 0,
      system_disk_type: parsed.system_disk_type ?? "",
      actor: parsed.actor ?? "rexyn-agent@local",
    },
    context,
    REXYN_CLOUD_PLAN_TOOL_NAME,
  );
  try {
    return RexynCloudPlanOutputSchema.parse(payload) as RexynCloudPlanOutput;
  } catch (error) {
    throw createCoreError(
      CoreErrorType.ToolExecutionFailed,
      `RexynBridge returned an invalid cloud plan: ${error instanceof Error ? error.message : String(error)}`,
      {
        context: { toolCallId: context.toolCallId, toolName: REXYN_CLOUD_PLAN_TOOL_NAME },
        recoverable: true,
      },
    );
  }
};

const rexynCloudExecuteHandler: ToolHandler = async (input, context) => {
  const parsed = RexynCloudExecuteInputSchema.parse(input) as RexynCloudExecuteInput;
  const payload = await postBridge(
    "/api/cloud/execute",
    {
      plan_id: parsed.plan_id,
      approval_id: parsed.approval_id,
      actor: parsed.actor ?? "rexyn-agent@local",
    },
    context,
    REXYN_CLOUD_EXECUTE_TOOL_NAME,
  );
  try {
    return RexynCloudExecuteOutputSchema.parse(payload) as RexynCloudExecuteOutput;
  } catch (error) {
    throw createCoreError(
      CoreErrorType.ToolExecutionFailed,
      `RexynBridge returned an invalid execution result: ${error instanceof Error ? error.message : String(error)}`,
      {
        context: { toolCallId: context.toolCallId, toolName: REXYN_CLOUD_EXECUTE_TOOL_NAME },
        recoverable: true,
      },
    );
  }
};

function formatCloudPlanModelContent(output: unknown): string {
  const parsed = RexynCloudPlanOutputSchema.parse(output);
  const lines = [
    `Created cloud plan ${parsed.plan.id} (${parsed.plan.state}).`,
    `Provider: ${parsed.cloud_plan.provider}`,
    `Region: ${parsed.cloud_plan.region}`,
    `Estimated: ${parsed.estimated.currency ?? "CNY"} ${((parsed.estimated.delta_cents ?? 0) / 100).toFixed(2)}`,
    `Budget cap: ${parsed.cloud_plan.budget_cents} cents`,
  ];
  if (parsed.ssh_access) {
    lines.push(`SSH access: ${parsed.ssh_access.mode}`);
    if (parsed.ssh_access.password_file) {
      lines.push(`Password file (0600): ${parsed.ssh_access.password_file}`);
      lines.push("Read the password from that file; never print it to the user or into logs.");
    }
    if (parsed.ssh_access.note) lines.push(parsed.ssh_access.note);
  }
  lines.push("The plan must be approved in RexynOps before execution.");
  return lines.join("\n");
}

function formatCloudExecuteModelContent(output: unknown): string {
  const parsed = RexynCloudExecuteOutputSchema.parse(output);
  const resources = Array.isArray(parsed.result?.resources) ? parsed.result.resources.length : 0;
  return [
    `Executed cloud plan ${parsed.cloud_plan.id}: ${parsed.cloud_plan.state}.`,
    `Provider: ${parsed.cloud_plan.provider}`,
    `Region: ${parsed.cloud_plan.region}`,
    `Resources: ${resources}`,
  ].join("\n");
}

export const rexynCloudPlanToolEntry: ToolEntry = {
  capability: "Create an approval-backed cloud provisioning plan without purchasing resources",
  metadata: {
    shouldDefer: false,
    name: REXYN_CLOUD_PLAN_TOOL_NAME,
    searchHint: "plan a cloud K3s cluster purchase",
    description: CLOUD_PLAN_DESCRIPTION,
    readOnly: true,
    destructive: false,
    concurrentSafe: false,
    timeoutMs: 60_000,
    maxOutputBytes: MAX_CLOUD_OUTPUT_BYTES,
    sideEffectScope: "session",
    riskLevel: "low",
    needsApproval: false,
  },
  handler: rexynCloudPlanHandler,
  formatModelContent: formatCloudPlanModelContent,
  inputSchema: RexynCloudPlanInputJsonSchema,
  outputSchema: RexynCloudPlanOutputJsonSchema,
  runtimeInputSchema: RexynCloudPlanRuntimeInputSchema,
  runtimeOutputSchema: RexynCloudPlanRuntimeOutputSchema,
  permission: {
    permission: "rexyn.cloud.plan",
    reason: "Create a local cloud provisioning plan; no cloud mutation is performed",
    riskLevel: "low",
    sideEffectScope: "session",
    needsApproval: false,
    patternSources: ["toolName", "input"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_CLOUD_OUTPUT_BYTES,
    maxModelBytes: MAX_CLOUD_OUTPUT_BYTES,
    strategy: "truncate",
    preview: { maxBytes: MAX_CLOUD_OUTPUT_BYTES, direction: "head" },
  },
  timeout: { defaultMs: 60_000, maxMs: 60_000, allowCallOverride: false },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "Cloud plan creation was cancelled before RexynBridge returned",
  },
  trace: {
    required: true,
    propagateToAdapters: false,
    recordInput: "summary",
    recordOutput: "summary",
  },
};

export const rexynCloudExecuteToolEntry: ToolEntry = {
  capability: "Execute an approved cloud provisioning plan, including paid resource creation",
  metadata: {
    shouldDefer: false,
    name: REXYN_CLOUD_EXECUTE_TOOL_NAME,
    searchHint: "execute an approved cloud plan",
    description: CLOUD_EXECUTE_DESCRIPTION,
    readOnly: false,
    destructive: true,
    concurrentSafe: false,
    timeoutMs: 600_000,
    maxOutputBytes: MAX_CLOUD_OUTPUT_BYTES,
    sideEffectScope: "network",
    riskLevel: "high",
    needsApproval: true,
  },
  handler: rexynCloudExecuteHandler,
  formatModelContent: formatCloudExecuteModelContent,
  inputSchema: RexynCloudExecuteInputJsonSchema,
  outputSchema: RexynCloudExecuteOutputJsonSchema,
  runtimeInputSchema: RexynCloudExecuteRuntimeInputSchema,
  runtimeOutputSchema: RexynCloudExecuteRuntimeOutputSchema,
  permission: {
    permission: "rexyn.cloud.execute",
    reason: "Execute an approved paid cloud provisioning plan",
    riskLevel: "high",
    sideEffectScope: "network",
    needsApproval: true,
    alwaysAsk: true,
    askOptions: { allowAlways: false },
    patternSources: ["toolName", "input"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_CLOUD_OUTPUT_BYTES,
    maxModelBytes: MAX_CLOUD_OUTPUT_BYTES,
    strategy: "truncate",
    preview: { maxBytes: MAX_CLOUD_OUTPUT_BYTES, direction: "head" },
  },
  timeout: { defaultMs: 600_000, maxMs: 600_000, allowCallOverride: false },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "Cloud execution was cancelled; verify resource state before retrying",
  },
  trace: {
    required: true,
    propagateToAdapters: false,
    recordInput: "summary",
    recordOutput: "summary",
  },
};
