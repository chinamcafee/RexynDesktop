import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const REXYN_PROJECT_CREATE_TOOL_NAME = "RexynProjectCreate";

/** Structured templates accepted by the project-creation menu and tool. */
export const REXYN_PROJECT_TEMPLATES = ["k3s", "kkrepo", "blank"] as const;
export type RexynProjectTemplate = (typeof REXYN_PROJECT_TEMPLATES)[number];
export const RexynProjectTemplateSchema = z.enum(REXYN_PROJECT_TEMPLATES);

/**
 * 创建 DeploymentProject 元数据。provider 只接受会话/Provider catalog 提供的 id，
 * 本工具不编码任何云厂商控制台或资源规格；采购与集群绑定属于后续阶段。
 */
export const RexynProjectCreateInputSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(200)
      .describe("Deployment project display name supplied by the user."),
    application_name: z
      .string()
      .min(1)
      .max(120)
      .describe(
        "User-supplied application/deployment-target name, or the project name. Never a built-in preset.",
      ),
    environment: z
      .enum(["dev", "test", "staging", "prod"])
      .describe("Exactly one project per environment; dev/test/prod are separate projects."),
    provider: z
      .string()
      .min(1)
      .max(64)
      .describe(
        "Provider id supplied by the current Rexyn provider catalog/session. Never invent or silently fall back to a provider.",
      ),
    template: RexynProjectTemplateSchema.optional().describe(
      "Structured template selected by the creation menu or the user (k3s | kkrepo | blank). Pass the selected value exactly; omit for legacy clients or when no template was chosen (stored as blank). Never parse it from prompt text or infer it from names.",
    ),
    profile: z
      .string()
      .max(120)
      .optional()
      .describe(
        "Optional user-provided deployment profile file/name. RexynDesktop does not ship application or component presets; omit when unknown.",
      ),
    collect_compute: z
      .boolean()
      .optional()
      .describe(
        "For managed new compute, collect a signed desktop requirements card before creating the project. Never set it for reuse.",
      ),
    cluster_id: z
      .string()
      .max(200)
      .optional()
      .describe(
        "Existing/imported cluster id; omit or use an empty string for a new DRAFT project.",
      ),
  })
  .strict();

export type RexynProjectCreateInput = z.infer<typeof RexynProjectCreateInputSchema>;
export const RexynProjectCreateInputJsonSchema = toToolJsonSchema(RexynProjectCreateInputSchema);
export const RexynProjectCreateRuntimeInputSchema = RexynProjectCreateInputSchema;

export const RexynProjectSchema = z
  .object({
    id: z.string(),
    application_id: z.string().optional(),
    name: z.string(),
    environment: z.string(),
    provider: z.string().optional(),
    profile: z.string().optional(),
    template: z.string().optional(),
    cluster_id: z.string().optional(),
    workspace_path: z.string().optional(),
    status: z.string(),
  })
  .passthrough();

export const RexynProjectCreateOutputSchema = z
  .object({
    project: RexynProjectSchema,
    requirementsId: z
      .string()
      .regex(/^choice_[0-9a-f]{32}$/u)
      .optional(),
    workspace: z
      .object({
        deploymentId: z.string().min(1),
        projectId: z.string().min(1),
        environmentId: z.string().min(1),
      })
      .optional(),
  })
  .passthrough();

export type RexynProjectCreateOutput = z.infer<typeof RexynProjectCreateOutputSchema>;
export const RexynProjectCreateOutputJsonSchema = toToolJsonSchema(RexynProjectCreateOutputSchema);
export const RexynProjectCreateRuntimeOutputSchema = RexynProjectCreateOutputSchema;

export const REXYN_PROJECT_BIND_CLUSTER_TOOL_NAME = "RexynProjectBindCluster";

/**
 * 把已创建或已导入的集群绑定到 DeploymentProject。只写集群/项目元数据与
 * kubeconfig 路径，不采购、不修改、不删除任何云资源。
 */
export const RexynProjectBindClusterInputSchema = z
  .object({
    project_id: z
      .string()
      .min(1)
      .max(200)
      .describe("DeploymentProject id returned by RexynProjectCreate."),
    name: z.string().min(1).max(200).describe("Cluster display name."),
    provider: z
      .string()
      .min(1)
      .max(64)
      .describe("Provider id from the current Rexyn provider catalog."),
    region: z
      .string()
      .min(1)
      .max(120)
      .describe("Cloud region/zone summary recorded with the cluster."),
    k8s_version: z.string().min(1).max(64).describe("Verified K3s version."),
    kubeconfig_path: z
      .string()
      .min(1)
      .max(4096)
      .describe("Local kubeconfig path; never include the file contents."),
    api_endpoint: z
      .string()
      .min(1)
      .max(512)
      .describe("Cluster API endpoint verified after bootstrap."),
    node_ips: z.array(z.string().min(1).max(64)).min(1).max(100).describe("Verified node IPs."),
  })
  .strict();

export type RexynProjectBindClusterInput = z.infer<typeof RexynProjectBindClusterInputSchema>;
export const RexynProjectBindClusterInputJsonSchema = toToolJsonSchema(
  RexynProjectBindClusterInputSchema,
);
export const RexynProjectBindClusterRuntimeInputSchema = RexynProjectBindClusterInputSchema;

export const RexynClusterSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.string().optional(),
    region: z.string().optional(),
    k8s_version: z.string().optional(),
    environment: z.string().optional(),
    status: z.string(),
  })
  .passthrough();

export const RexynProjectBindClusterOutputSchema = z
  .object({
    cluster: RexynClusterSchema,
    project: RexynProjectSchema,
  })
  .passthrough();

export type RexynProjectBindClusterOutput = z.infer<typeof RexynProjectBindClusterOutputSchema>;
export const RexynProjectBindClusterOutputJsonSchema = toToolJsonSchema(
  RexynProjectBindClusterOutputSchema,
);
export const RexynProjectBindClusterRuntimeOutputSchema = RexynProjectBindClusterOutputSchema;
