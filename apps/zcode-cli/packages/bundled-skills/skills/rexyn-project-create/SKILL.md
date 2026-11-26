---
name: rexyn-project-create
description: "Create a RexynOps DeploymentProject through a Vibe option-card conversation, using AskUserQuestion and the local RexynBridge API. Use when the user asks to create/import a deployment project, or when a new RexynOps task starts without a selected project. This skill creates only project metadata; cluster purchase/deployment uses rexyn-compute-provision."
---

# RexynOps DeploymentProject creation

Use this skill when the user wants to create a deployment project from the Vibe conversation. Do not create a project silently from assumptions.

## Option-card flow

Use the host's `AskUserQuestion` tool exactly once per round with bounded questions and concrete options. Ask in this order:

1. **Environment**: `dev`, `test`, `staging`, `prod` — one project per environment.
2. **Cloud provider**: use the provider choices supplied by the user/session or the Rexyn provider catalog. First version supports `tencent`; `aliyun`, `volcano`, `jdcloud` are not available for creation unless the UI/session says the adapter is available. Never silently choose Tencent.
3. **Compute source**: `new` (create a DRAFT and add compute resources later), `import` (already-purchased hosts; requires provider authorization), `existing` (bind an existing cluster or host). A project may start empty and later combine HA K3s, single-node K3s, Docker hosts and bare Linux hosts.

RexynDesktop is domain-agnostic. It must not know which services, components, applications, or profiles are deployed. Never offer `Link-U`, `RTD`, `link-u`, `rtd`, or any other built-in application/profile option.

Follow-up only when needed:
- For `existing`/`import`, ask for the cluster ID.
- Ask for a project display name only if the user has not supplied one. Do **not** propose application names.
- Ask for an application/deployment-target name only when the user explicitly distinguishes it from the project name; otherwise use the project name as `application_name`.
- Ask for a deployment profile only when the user explicitly provides one (a profile file/name from their own repository or workspace). Otherwise omit `profile`; never invent it or select a bundled profile.

Do not ask about passwords, private keys, console cookies, or credentials. Do not ask for more than three primary questions in one round.

## Create project

Call the **`RexynProjectCreate`** tool exactly once with the confirmed values:

- `name` (user-provided project display name)
- `application_name` (user-supplied deployment target, or the project name; never a built-in preset)
- `environment` (`dev|test|staging|prod`)
- `provider` (the provider id supplied by the current Rexyn provider catalog/session; never invent one or fall back to Tencent)
- `profile` (optional; only when the user supplied their own profile file/name, otherwise omit)
- `cluster_id` (existing/import cluster id, or omit for a new DRAFT project)

The tool writes only DeploymentProject metadata and its managed workspace through the local RexynBridge. Do **not** use Bash/curl as a substitute for this tool. Do not retry with a different provider if the tool returns an error. Use the returned `project.workspace_path` explicitly for project files when the current conversation is still in a draft workspace; the conversation itself stays in Vibe.

On success, tell the user the project name, environment, provider, and status (`DRAFT` unless a cluster was bound). Keep the conversation in Vibe; do not tell the user to switch to the RexynOps tab.

Then:
- For `new`, ask whether to continue with the **`rexyn-compute-provision`** skill in this same conversation. If the user agrees, continue the resource-shape selection (HA K3s / single K3s / Docker / bare Linux), planning, approval and provisioning here. The project may add additional resource groups later. RexynOps is an optional monitoring view, not a required next step.
- For `existing`/`import`, verify the cluster binding and continue with Vibe diagnostics if needed.

Every paid-resource action still requires the existing explicit budget/price confirmation and approval gates. Do not create cloud resources during project metadata creation.

## Safety

- Project creation is metadata-only; it creates no cloud resource and charges no money.
- Never create a production project without explicit user confirmation of environment and provider.
- Never use a provider that is not available; do not fall back to Tencent.
- Do not write credentials, tokens, or private keys to the project body or chat.
