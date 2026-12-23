---
name: rexyn-project-create
description: "Create a RexynOps DeploymentProject through a Vibe option-card conversation, using AskUserQuestion and the local RexynBridge API. Use when the user asks to create/import a deployment project, or when a new RexynOps task starts without a selected project. This skill creates only project metadata; cluster purchase/deployment uses rexyn-compute-provision."
---

# RexynOps DeploymentProject creation

Use this skill when the user wants to create a deployment project from the Vibe conversation. Do not create a project silently from assumptions.

## Option-card flow

Use the host's `AskUserQuestion` only for missing decisions. Group bounded options in one card per round. Reuse confirmed answers and the chosen template. For a managed template check the workspace, `rexyn_delivery_preflight` and the cloud catalog first. A driver that supports only inventory cannot offer an automated deployment. Never change the provider to work around a blocked driver.

1. **Environment**: `dev`, `test`, `staging`, `prod` — one project per environment.
2. **Cloud provider**: use the provider choices supplied by the user/session or the Rexyn provider catalog. Use only providers marked available by the current catalog.
3. **Compute source**: `new` (create a DRAFT and add compute resources later), `import` (already-purchased hosts; requires provider authorization), `existing` (bind an existing cluster or host). A project may start empty and later combine HA K3s, single-node K3s, Docker hosts and bare Linux hosts.

RexynDesktop is domain-agnostic. It must not know which services, components, applications, or profiles are deployed. Use only the user-selected template and user-supplied application details.

Follow-up only when needed:
- For an existing cluster, verify the actual cluster ID. For existing machines without a cluster, leave the cluster ID empty and confirm machine ownership after creation.
- Ask for a project display name only if the user has not supplied one. Do **not** propose application names.
- Ask for an application/deployment-target name only when the user explicitly distinguishes it from the project name; otherwise use the project name as `application_name`.
- Ask for a deployment profile only when the user explicitly provides one (a profile file/name from their own repository or workspace). Otherwise omit `profile`; never invent it or select a bundled profile.

Do not ask about passwords, private keys, console cookies, or credentials. Do not ask for more than three primary questions in one round.

## Create project

Call the **`RexynProjectCreate`** tool exactly once with the confirmed values:

- Before managed purchase, check `rexyn_cloud_identities`. On `identity_required`, verify existing bindings first. Use `rexyn_console_takeover` only when needed and authorized. On `identity_inventory_unavailable` restore read access without creating another identity.
- For managed new compute set `collect_compute=true`. Wait for the original desktop to collect the billing method, term, unit budget, identity, placement and SSH. Return the signed `requirements_id` to the managed delivery tool. Do not ask again or override these values. A cancellation stops creation. Omit this flag for reuse and manual drafts.
- `name` (user-provided project display name)
- `application_name` (user-supplied deployment target, or the project name; never a built-in preset)
- `environment` (`dev|test|staging|prod`)
- `provider` (the provider id supplied by the current Rexyn provider catalog/session; never invent one or substitute a default cloud)
- `template` (structured template chosen by the user or the creation menu: `k3s|kkrepo|blank`; pass the selected value exactly. Omit only for legacy calls or when no template was chosen, which stores a blank template. Never parse it from prose or infer it from a project name or compatible repository)
- `profile` (optional; only when the user supplied their own profile file/name, otherwise omit)
- `cluster_id` (existing/import cluster id, or omit for a new DRAFT project)

The managed desktop links one deployment, a workbench project and an environment. Keep `workspace.deploymentId` (equal to `project.id`) for legacy deployment, procurement and credential ownership. Use `workspace.projectId` and `workspace.environmentId` for workbench access, order receipts and dependency checks. Keep using `project.workspace_path` for files. If the receipt is missing, inspect the original deployment in the workbench. Never create a duplicate, switch provider or substitute HTTP, shell or database writes. Existing deployments require the user's signed decision to link them and another confirmation to claim a machine.

On success, tell the user the project name, environment, provider, and status (`DRAFT` unless a cluster was bound). Keep the conversation in Vibe; do not tell the user to switch to the RexynOps tab.

Then:
- For a selected managed delivery template, verify the returned workspace and preflight again with its two identifiers. If authorized for a new plan, continue directly in the same conversation with `rexyn_delivery_start`. Follow original jobs and outstanding orders before considering a new order. Default to `all` for kkRepo. The template already expresses the user's intention to continue. Only ask for missing information and leave approval to the signed desktop cards; technical/console/permission gaps are handled automatically via the managed delivery and `rexyn_cloud_grant` workflows instead of asking the user to inspect or operate.
- For `new` outside a managed delivery, ask whether to continue with the **`rexyn-compute-provision`** skill in this same conversation. If the user agrees, continue the resource-shape selection (HA K3s / single K3s / Docker / bare Linux), planning, approval and provisioning here. The project may add additional resource groups later. RexynOps is an optional monitoring view, not a required next step.
- For `existing`/`import`, verify the cluster binding and continue with Vibe diagnostics if needed.

Every paid-resource action still requires the existing explicit budget/price confirmation and approval gates. Do not create cloud resources during project metadata creation.

## Safety

- Project creation is metadata-only; it creates no cloud resource and charges no money.
- Never create a production project without explicit user confirmation of environment and provider.
- Never use a provider that is not available; do not substitute a default cloud.
- Do not write credentials, tokens, or private keys to the project body or chat.

## 自主模式闭合会话（v1.3 K09）

- 同一会话内从原始模板完成预检、来源卡（明确独立/已有 kkRepo/兼容服务/暂挂）、需求卡、采购模拟、建群、发布与受管访问，不另开新会话重试、不重复下单、不用旧版人工脚本旁路。
- 仅真正必要决定（费用/范围审批、本人登录/MFA、真实身份冲突、不可逆销毁）进入唯一人工卡；技术性中断/权限缺口由同一会话自动诊断、原任务续办、受限任务领取与独立回读恢复。
- 收尾必须产出服务、访问、费用、授权和退出回执及独立回读摘要；模型自述完成、代理本人签署或聊天删除均不能替代证据或绕过资源回收。全链日志与截图脱敏，不回显凭据、令牌、验证码或本机敏感路径。
