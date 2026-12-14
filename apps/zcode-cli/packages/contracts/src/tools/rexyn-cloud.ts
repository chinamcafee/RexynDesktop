import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const REXYN_CLOUD_PLAN_TOOL_NAME = "RexynCloudPlan";
export const REXYN_CLOUD_EXECUTE_TOOL_NAME = "RexynCloudExecute";

/**
 * 生成云资源采购计划，不执行采购。计划必须先通过 RexynOps 审批，
 * 再由 RexynCloudExecute 在预算与审批凭证校验通过后执行。
 */
export const RexynCloudPlanInputSchema = z
  .object({
    project_id: z.string().min(1).max(200).describe("DeploymentProject id."),
    identity_id: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe("Selected cloud identity in this deployment environment."),
    provider: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Provider id; must match the deployment project provider when supplied."),
    name: z
      .string()
      .min(1)
      .max(200)
      .describe(
        "Compute resource group name using the user's project prefix; never include Rexyn.",
      ),
    region: z
      .string()
      .min(1)
      .max(120)
      .describe("Cloud region where the resource group will be created."),
    zone: z.string().max(120).optional().describe("Optional zone/AZ."),
    instance_type: z.string().max(120).optional().describe("Compute instance type."),
    image: z.string().max(160).optional().describe("OS image, for example Ubuntu 22.04/24.04."),
    deployment_mode: z
      .enum(["k3s-ha", "k3s-single", "docker", "linux-bare"])
      .describe(
        "How the Linux hosts will be used: k3s-ha (3 servers + agents), k3s-single, docker, or linux-bare. A project may combine any number of these groups.",
      ),
    host_count: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Linux host count for k3s-single/docker/linux-bare; ignored for k3s-ha where servers+agents is used.",
      ),
    servers: z
      .number()
      .int()
      .min(3)
      .max(3)
      .optional()
      .describe("k3s-ha requires exactly 3 servers."),
    agents: z
      .number()
      .int()
      .min(0)
      .max(50)
      .optional()
      .describe("Optional k3s-ha worker agent count."),
    budget_cents: z.number().int().positive().describe("Maximum approved budget in cents."),
    currency: z
      .string()
      .length(3)
      .optional()
      .describe("Currency from the current quote, if known."),
    k8s_version: z.string().max(64).optional().describe("K3s version to install."),
    vpc_id: z
      .string()
      .max(120)
      .optional()
      .describe("Existing VPC id for the selected account and region."),
    subnet_id: z
      .string()
      .max(120)
      .optional()
      .describe("Existing subnet id for the selected account and region."),
    security_group_ids: z
      .array(z.string().min(1).max(120))
      .max(10)
      .optional()
      .describe("Security group ids."),
    key_ids: z
      .array(z.string().min(1).max(120))
      .max(10)
      .optional()
      .describe("SSH key pair ids; never include private key contents."),
    public_ip: z.boolean().optional().describe("Assign public IPs for bootstrap/SSH."),
    internet_max_bandwidth_out: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Public bandwidth in Mbps."),
    ssh_access_mode: z
      .enum(["password", "local_keypair", "cloud_keypair"])
      .optional()
      .describe(
        [
          "How the operator SSHes into the new hosts. Choose one and state it to the user before planning:",
          "password = Rexyn generates a strong password, keeps it outside the conversation, and returns only the approved login mode;",
          "local_keypair = use a key pair that already exists on this machine, public half imported to the cloud (recommended default);",
          "cloud_keypair = create the key pair in the cloud console/API and download the private key once.",
          "Defaults to local_keypair when omitted. The chosen mode is reported back as ssh_access.",
        ].join(" "),
      ),
    instance_name: z
      .string()
      .max(120)
      .optional()
      .describe("Instance name prefix; use the user's project prefix."),
    system_disk_size_gb: z
      .number()
      .int()
      .min(20)
      .max(2048)
      .optional()
      .describe("System disk size in GiB."),
    system_disk_type: z.string().max(40).optional().describe("Disk type from current inventory."),
  })
  .strict();

export type RexynCloudPlanInput = z.infer<typeof RexynCloudPlanInputSchema>;
export const RexynCloudPlanInputJsonSchema = toToolJsonSchema(RexynCloudPlanInputSchema);
export const RexynCloudPlanRuntimeInputSchema = RexynCloudPlanInputSchema;

export const RexynCloudPlanOutputSchema = z
  .object({
    request_id: z.string().min(1),
    plan: z
      .object({
        id: z.string(),
        state: z.string(),
        risk: z.string(),
        cost: z
          .object({
            currency: z.string().optional(),
            delta_cents: z.number().optional(),
          })
          .strip(),
      })
      .strip(),
    cloud_plan: z
      .object({
        id: z.string(),
        project_id: z.string(),
        provider: z.string(),
        region: z.string(),
        budget_cents: z.number(),
        state: z.string(),
        expires_at: z.string(),
      })
      .strip(),
    estimated: z
      .object({
        currency: z.string().optional(),
        delta_cents: z.number().optional(),
      })
      .strip(),
    // 只投影登录方式。路径和凭据只保留在控制面。
    ssh_access: z.object({ mode: z.string() }).optional(),
  })
  .strip();

export type RexynCloudPlanOutput = z.infer<typeof RexynCloudPlanOutputSchema>;
export const RexynCloudPlanOutputJsonSchema = toToolJsonSchema(RexynCloudPlanOutputSchema);
export const RexynCloudPlanRuntimeOutputSchema = RexynCloudPlanOutputSchema;

export const RexynCloudExecuteInputSchema = z
  .object({
    plan_id: z.string().min(1).max(200).describe("Approved cloud plan id."),
    approval_id: z
      .string()
      .min(1)
      .max(200)
      .describe("Approval id issued by the RexynOps approval flow."),
  })
  .strict();

export type RexynCloudExecuteInput = z.infer<typeof RexynCloudExecuteInputSchema>;
export const RexynCloudExecuteInputJsonSchema = toToolJsonSchema(RexynCloudExecuteInputSchema);
export const RexynCloudExecuteRuntimeInputSchema = RexynCloudExecuteInputSchema;

export const RexynCloudExecuteOutputSchema = z
  .object({
    cloud_plan: z
      .object({
        id: z.string(),
        state: z.string(),
        provider: z.string(),
        region: z.string(),
      })
      .strip(),
    result: z.object({
      status: z.string(),
      resources: z
        .array(
          z.object({
            id: z.string(),
            kind: z.string(),
            region: z.string().optional(),
            status: z.string().optional(),
          }),
        )
        .optional(),
    }),
  })
  .strip();

export type RexynCloudExecuteOutput = z.infer<typeof RexynCloudExecuteOutputSchema>;
export const RexynCloudExecuteOutputJsonSchema = toToolJsonSchema(RexynCloudExecuteOutputSchema);
export const RexynCloudExecuteRuntimeOutputSchema = RexynCloudExecuteOutputSchema;
