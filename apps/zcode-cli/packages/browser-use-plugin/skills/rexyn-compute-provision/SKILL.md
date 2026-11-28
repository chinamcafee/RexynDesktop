---
name: rexyn-compute-provision
description: "Provision flexible cloud compute for a RexynOps DeploymentProject: HA K3s, single-node K3s, Linux hosts with Docker, or bare Linux hosts. Use when the user asks to add compute resources through the provider API or logged-in cloud console. A project may combine and repeatedly add any of these resource kinds. The first adapter is Tencent Cloud CVM; keep provider-specific logic in the adapter section."
---

# RexynOps Cloud Console → HA K3s

Use this skill only after the user has authorized a paid, pay-as-you-go purchase for a specific deployment project. If no project exists yet, use `rexyn-project-create` first. Use the embedded browser (Browser Use / IAB). Do not use the user's external browser, do not store passwords, and do not read browser cookies or credentials.

## Conversation continuity

If this skill is invoked from a Vibe project-creation conversation, continue in that **same Vibe conversation**. Do not tell the user to switch to the RexynOps tab. Use the project id and provider already established in the conversation; RexynOps is an optional monitoring view. Keep option cards, plan approval, price confirmation, and execution in Vibe.

## Preconditions

Confirm with the user before any purchase:

- Deployment project and environment (`dev`/`test`/`prod`).
- The selected provider account is already logged in in the visible embedded browser. Provider selection comes from the deployment project; do not assume Tencent for all projects.
- **Resource shape**: one of `k3s-ha`, `k3s-single`, `docker`, `linux-bare`. A project can combine these and add more later; never assume a fixed combination.
- Region and AZ; VPC/subnet; security group; public IP requirement.
- CVM/ECS instance type, image (Ubuntu 22.04/24.04), system disk, bandwidth.
- Host count: `k3s-ha` uses exactly 3 servers plus optional agents; other modes use `host_count` Linux hosts.
- Maximum budget and maximum instance count.
- SSH login: existing key pair name and the local private key path. Never type or store a console password.
- For K3s modes only: K3s version, TLS SAN, cluster CIDR, service CIDR.

If any of these are missing, ask with option cards. Do not guess a paid resource shape.

## Preferred API adapter path

When a provider API adapter is configured, prefer the typed tools over console automation:

1. Call **`RexynCloudPlan`** with the project, provider, region, `deployment_mode`, `host_count` (or `servers`/`agents` for `k3s-ha`), instance type/image, VPC/subnet/security-group ids, SSH key ids, public-IP intent and a hard budget in cents. Never put private key contents in the tool input.
2. Show the returned estimated cost and wait for explicit approval in RexynOps.
3. Only with the issued approval id, call **`RexynCloudExecute`** with `plan_id` and `approval_id`.
4. Read `result.resources`; each CVM/ECS resource exposes `labels.public_ip` and `labels.private_ip`. If any required IP is missing, stop and ask the user; do not guess.
5. Continue with the mode-specific bootstrap below. The Bridge records the applied resource group on the DeploymentProject automatically; call `RexynProjectBindCluster` only for `k3s-ha` or `k3s-single`.

Do not fabricate an approval id. Do not call execute before the plan is approved. If no API adapter is configured, use the console/Browser Use flow only when the user explicitly authorizes it.

## Browser rules

1. Load the `control-browser` skill/API documentation before browser work.
2. Reuse the visible embedded tab. If the provider login page appears, stop and ask the user to complete login/MFA in that tab; wait for explicit confirmation.
3. Snapshot before each action. Use visible labels and one state-changing action per observation. Do not loop over guessed URLs.
4. Screenshot the configuration summary and the order/instance result. Record instance IDs, names, region/AZ, and public IPs in the project workspace.
5. Before clicking the final purchase/开通/提交订单 control, present the exact count, instance type, billing mode, region, and estimated cost, then wait for explicit user confirmation. Pay-as-you-go is still a paid resource.

## Resource naming

- Never put the word `Rexyn` in a customer-visible cloud resource name. Names must use the user's project name/keyword instead.
- Derive a short prefix from the project name (ASCII letters/digits/hyphen, lowercase, 3–24 chars).
- If the project name is already suitable, use it directly.
- If it is too long, contains Chinese/punctuation, or is not a valid cloud name, propose 2–3 normalized prefixes with an `AskUserQuestion` card and let the user choose or supply their own prefix. Do not silently invent one.
- Apply the approved prefix consistently to VPC, subnet, security group, key pair, instances, snapshots and future resources. For example: `<prefix>-vpc`, `<prefix>-subnet`, `<prefix>-sg`, `<prefix>-key`, `<prefix>-k3s-server-1`.
- Before creating VPC/subnet/security group/key pair, search existing resources by the exact prefix and reuse the matching resource. Never create a second resource with the same prefix because a previous click did not visibly respond. If duplicates already exist, stop and report them; deleting any duplicate requires explicit destructive-action confirmation.
- Existing resources created with the old `rexyn-*` prefix are not renamed automatically; report them and follow the user's cleanup/retention decision.

## DOM/CUA fallback for custom controls

Virtualized dropdowns (Tencent availability zone, security group, key pair) may render options in a portal that the DOM snapshot never sees. Treat this as a **capability boundary**, not a bug to retry indefinitely.

Fallback protocol:
1. One fresh `domSnapshot()` and one rebuild of the locator. If the options still do not appear, stop DOM retries.
2. Switch to `tab.cua`: get a fresh CUA app/window state and prefer an `element_token`/accessibility element whose label matches the option; click that token. Only if no token exists, take a screenshot and click the option by coordinates. Then verify the selected value via screenshot or a fresh DOM read.
3. Scroll the dropdown with `cua.scroll` when the option is below the visible list.
4. Only if CUA also fails after 2 attempts, report the exact control and screenshots and ask the user. Never choose "manual completion" while an untried CUA path exists.
5. Record the fallback in the project evidence so later automation can reuse the same control path.

## Provider API credentials first

Before live console discovery or any resource planning:

1. Call **`RexynProviderStatus`**. It is read-only and never returns SecretId/SecretKey values.
2. If the project provider is `configured=true`, prefer the Provider API (`RexynCloudPlan`/`RexynCloudExecute`) for live regions, zones, instance types, stock, pricing and provisioning. Do not enter the console unless the API lacks a needed capability.
3. If credentials are missing and `can_create=true` (first version: Tencent CAM sub-user API key), ask the user once with `AskUserQuestion`:
   - **创建 Provider API 凭证（推荐）**：后续实时读取云资源信息并优先走 API 采购/查询。
   - **暂不创建，使用控制台实时读取**：保留现有兜底，不阻塞任务。
   - **稍后手动配置**：本轮先走控制台。
4. If the user agrees to create credentials:
   - Guide them to create a least-privilege Tencent CAM sub-user/API key (CVM/VPC/CLB/CBS read and the explicitly approved provisioning actions; no admin keys).
   - Do **not** ask the user to paste SecretKey into chat, logs, screenshots or project files.
   - Store the key only in the local secure credential file `~/.RexynDesktop/credentials/providers.json` with mode `0600`, or process env `TENCENTCLOUD_SECRET_ID`/`TENCENTCLOUD_SECRET_KEY`. Bridge reads the file on next start; tell the user a Bridge restart is required if it was already running.
   - Verify `RexynProviderStatus` shows `configured=true` before relying on API priority. If it still shows missing, continue with console fallback rather than blocking.
5. If the user declines, never repeat the credential request in the same turn; use the console live-information fallback below.

## Live information first

Do not enumerate availability zones, instance types, images, prices or stock from model memory. Those values change.

- Prefer the provider API adapter (`RexynCloudPlan`) when credentials exist; the provider response is the live source.
- Without API credentials, **enter the provider console first** and read the live create page before asking the user for zone/spec choices. Do not claim "parameters are complete" or present a static list of zones/specs before this read.
- If the user has not fixed an instance type or AZ, choose a live available/recommended option that fits the approved budget and dedicated network; report the choice. Ask only when the live options differ in price/budget or the user explicitly requires a fixed AZ/spec.
- A server-side cached catalog is optional; it can speed up suggestions but must never override the live console/API facts. Do not build a large static catalog as the primary source.

## Autonomy defaults

Ask only questions that are genuinely user-owned:
- **Must ask**: paid-resource authorization/budget, a non-derivable name prefix when the project name is invalid, and SSH private-key availability if no usable key exists.
- **Do not ask**: which provider when the project already has one; region/AZ when the instance type has a valid available AZ; VPC/subnet when a dedicated network can be created within budget; security-group rules, Ubuntu image, disk, or public-IP defaults.
- If a chosen instance type is unavailable in the existing subnet's AZ, automatically choose a supported AZ and create a dedicated VPC/subnet, then report the change. Do not block on an AZ question unless the user explicitly fixed a region/AZ or the change affects price/approved budget.
- Reuse an existing SSH key only if its private key exists locally; otherwise generate a dedicated ed25519 key pair and import the public key. Never use a password login.
- Ask the user at most once for a naming prefix; persist it in the project workspace for later resources.

## Purchase flow

1. Open the selected provider's compute entry in the embedded browser. Use the provider catalog, not a hardcoded provider:
   - tencent console: `https://console.cloud.tencent.com/cvm/instance/index`
   - tencent CVM purchase: `https://buy.cloud.tencent.com/cvm`
   - aliyun: `https://ecs.console.aliyun.com`
   - volcano: `https://console.volcengine.com/ecs`
   - jdcloud: `https://console.jdcloud.com`
   The old `console.cloud.tencent.com/cvm/cvm/create` URL is retired. Do not use the generic "立即选购" card button: on Tencent's empty instance page the adjacent Lighthouse card has the same label and can mis-purchase a Lighthouse instance. Open the CVM purchase URL directly or use the CVM card only after verifying it is not Lighthouse.
   Only adapters marked available in the deployment project may proceed. Other providers must stop with "provider adapter not available"; never silently fall back to Tencent.
2. In the provider adapter, switch from quick configuration to **custom configuration** when quick mode lacks SSH key or instance selection. Choose **pay-as-you-go**, the confirmed or auto-selected region/AZ, instance type, Ubuntu image, system disk, public IP/bandwidth, VPC/subnet, security group, and SSH key.
3. Set quantity from the approved resource group: `k3s-ha` = 3 servers + approved agents; `k3s-single` / `docker` / `linux-bare` = approved `host_count`. Name/tag resources with the user's project keyword prefix (see "Resource naming"), plus `rexyn-project=<project-id>`, `rexyn-env=<environment>`, `rexyn-provider=<provider-id>` and `rexyn-mode=<deployment_mode>`.
4. Verify the summary and price. If price, stock, region, quantity, or provider differs from the approved plan, stop and report.
5. After explicit confirmation, submit the order and complete any non-password confirmation. Do not buy extra resources.
6. Collect the instance IDs and public IPs from the console. Save a JSON file in the project workspace (no passwords, no private keys). If a control is missing from the DOM snapshot, canvas/custom-drawn, or a virtualized dropdown whose options never appear in the DOM, immediately fall back to `tab.cua` with screenshot evidence; do not keep retrying the same DOM locator and do not stop for human interaction while a CUA path is available.
7. Return a concise purchase report with evidence references.

## Downloads and native Save dialogs

Tencent console frequently downloads SSH private keys (`.pem`) through a browser download action.

1. For the embedded IAB, RexynDesktop auto-saves downloads into `~/.RexynDesktop/downloads` by default. After triggering a download, wait for the download event/path, verify the file exists with `ls -l`, move it into the project workspace under a private directory, and `chmod 600`. Do not claim "private key not downloaded" until both the download path and filesystem are checked.
2. If a native Save dialog appears (external browser, auto-save disabled, or a provider that forces a dialog), immediately switch to Computer Use:
   - list windows and capture the Save dialog;
   - focus the filename/path field;
   - press `Cmd+Shift+G` (macOS) or `Ctrl+L` (Windows/Linux) to open the path entry;
   - type the absolute target directory and press Enter;
   - click Save, then verify the file exists with `ls -l`.
3. If the target directory does not exist, create it first or save to the nearest existing parent; never leave the private key in a browser temp/download folder.
4. Record the final absolute path, permissions and checksum in the project evidence. Never print private key contents.

## Mode-specific bootstrap

Use the IPs returned by `RexynCloudExecute` and the `deployment_mode` recorded in the plan.

### k3s-ha (preferred main topology)

From the project workspace, run:

```bash
bash scripts/k3s-ha-bootstrap.sh \
  --servers <ip1,ip2,ip3> \
  --agents <ip4,...> \
  --ssh-user <user> \
  --ssh-key <local-private-key-path> \
  --k3s-version <version> \
  --tls-san <san> \
  --cluster-cidr <cidr> \
  --service-cidr <cidr> \
  --output ./cluster-bootstrap.json
```

The script installs the first server with `--cluster-init`, joins the other two servers and agents, writes a local kubeconfig, and verifies nodes. Run this as a **long-running background Bash task** (`run_in_background: true`, timeout >= 900000ms), immediately give the user the task id, and poll its output at least every 30 seconds. If there is no new output for 60 seconds, inspect `k3s kubectl get nodes`, the SSH reachability and the current step instead of waiting silently. Every step prints a timestamp; a six-minute silent dialog is a failure of monitoring, not a reason to start over. Require all three servers `Ready` before declaring success. Then bind the cluster with **`RexynProjectBindCluster`** using `project_id`, `name`, `provider`, `region`, `k8s_version`, `kubeconfig_path`, `api_endpoint` and `node_ips`. Do not use Bash/curl for binding.

### k3s-single

Install K3s on the single host (or first host), write the kubeconfig locally, verify nodes, then bind with **`RexynProjectBindCluster`** using `node_ips` containing that host. Do not claim HA.

### docker

Install Docker Engine and the Compose plugin on every host in the group, verify `docker version` and `docker compose version`, then stop. Do not bind a K3s cluster.

### linux-bare

Prepare only the Linux hosts requested by the user (base packages, directories, firewall/SSH reachability). Do not install Docker or K3s unless the user adds a Docker/K3s resource group.

For every mode:
- Preserve exact failure output and stop; do not delete servers or reset clusters.
- Record IPs, resource ids, provider, mode and verification evidence in the deployment project.
- Never put join tokens, private keys or passwords in tool inputs, project files, or chat.
- Bridge records the applied resource group automatically; subsequent Vibe turns can add another resource group to the same project.

## Provider adapters

The product is cloud-neutral. UI and project metadata carry `provider`; adding Aliyun, Volcano Engine or JD Cloud means adding an adapter and console recipe, not a provider-specific first-class button.

| provider | console | current status |
| --- | --- | --- |
| tencent | console `https://console.cloud.tencent.com/cvm/instance/index` · purchase `https://buy.cloud.tencent.com/cvm` | first adapter |
| aliyun | `https://ecs.console.aliyun.com` | adapter contract exists; console recipe pending |
| volcano | `https://console.volcengine.com/ecs` | planned |
| jdcloud | `https://console.jdcloud.com` | planned |

## Safety boundaries

- No autonomous spend beyond the approved budget/count.
- No password entry, cookie export, or credential capture.
- No production purchase without an explicit human confirmation.
- No deletion or modification of existing cloud resources.
- No claiming success without live node/API verification.
