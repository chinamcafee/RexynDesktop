---
name: rexyn-compute-provision
description: "Provision flexible cloud compute for a RexynOps DeploymentProject: HA K3s, single-node K3s, Linux hosts with Docker, or bare Linux hosts. Use when the user asks to add compute resources through the provider API or logged-in cloud console. A project may combine and repeatedly add any of these resource kinds. The first adapter is Tencent Cloud CVM; keep provider-specific logic in the adapter section."
---

# RexynOps 计算资源开通与集群引导

在用户已授权为指定 DeploymentProject 采购按量付费资源后使用本技能。若还没有项目，先用 `rexyn-project-create`。

本技能的目标是**一次说清楚、按顺序做完**，不靠现场试错。下面每一条都对应 2026-11-21 那次真实部署暴露过的问题。

## 会话连续性

若从 Vibe 项目创建会话进入，**留在同一个 Vibe 对话**里继续。不要要求用户切到 RexynOps 标签页。项目 id 与 provider 沿用会话中已确定的值；RexynOps 只是可选监控视图。

## 受管交付分支

模板或工作台请求受管交付时，本节优先。先使用 `rexyn_delivery_preflight` 核对版本、镜像、仓库清单与原资源。已有安装、未完成订单、可见性未知和确认缺失四种情况不得混用。保留旧记录，禁止用 Shell 查找密钥、手工加载 ssh-agent 或重建副本。使用 `rexyn_delivery_start` 的工作台项目与环境编号。默认 `mode=all`，仅明确选了独立阶段才用 install、initialize 或 access。新购计算参数来自发现和已确认的意图，指定云身份，费用以分/小时交给 Bridge，机器密钥和私有桶由适配器生成。已有目标不传 compute，安装编号取自制品源回执的 installationId。不得用来源编号、机器名或地址代替安装编号。

同一任务执行云端网络、按量采购、主机信任、仓库配置与受管访问。用 `rexyn_delivery_status` 读取原任务。在 review、running 和 waiting 时继续长轮询，不另发采购命令，不做独立网络变更。确认是外部权限缺口后，限原身份、原范围按下文专用存储或云授权流程操作。补权须用 `rexyn_cloud_grant` 传当前 `delivery_id`、`identity_id` 和厂商，按返回的范围逐条核对。只使用原任务的 `rexyn_delivery_resume`。若控制台要求本人登录或验证但未明确通过，必须暂停。无人回答、超时和拒绝都不允许选择其它通道、另建策略或修改权限绕过。手工隧道与旧服务标签不能作为成功证据。

## 逐步采购（没有受管交付任务时）

1. **凭证就绪检查** → 缺则一次性开通（见“凭证开通”）。
2. **实时发现** → `GET /api/providers/discover`（可用区、可售机型、镜像、VPC/子网/安全组/密钥对）。
3. **网络就绪** → `POST /api/providers/<vendor>/network/ensure`（子网 + 安全组 + 固定端口规则，含出站）。
4. **SSH 访问方式四选一（固定顺序）** → 本机新建 / 本机已有 / 密码 / 云上新建并下载（见“SSH 访问方式”）。
5. **出采购计划**。按本次项目回执，用 `rexyn_cloud_quote` 提交最终配置。`project_id` 为部署项目 `workspace.deploymentId`，并提供同一 `identity_id`、`environment`、地域、计费、网络、公钥和 SSH 登录方式。预估参数有变化时重新报价。
6. **桌面审批**。调 `rexyn_cloud_approve`，由操作员在当前会话的审批卡核对并决定。拒绝、超时或未能核对原回执时停止云写入。
7. **执行和对账**。仅在已批准时用原参数调 `rexyn_cloud_buy`。待核对时以工作台项目和环境调 `rexyn_workspace_orders`，不重下单。存量机器先核对身份、地域、实例编号与地址，在工作台由用户确认关联。探活失败先调 `rexyn_machine_diagnose`。禁止用新建安全组、放宽来源、重复建机或更换身份绕开诊断。临时授权专供一次只读复测，不用于部署。
8. **引导集群** → `scripts/k3s-bootstrap.sh`（镜像链 + 版本策略 + 一致 join 参数）。
9. **可选 Headlamp** → `scripts/headlamp-install.sh`（离线镜像 + 固定参数）。
10. **绑定并报告** → `RexynProjectBindCluster`，输出证据与遗留项。

## 必须先问的事项（且只问这些）

- 付费授权与**预算上限**（按量付费也是付费）。
- 计算资源形态：`k3s-ha` / `k3s-single` / `docker` / `linux-bare`（可多选，后续可再加）。
- 项目名不合法时：给 2–3 个规范前缀让用户选。
- **SSH 访问方式**：固定四选一（见下）。
- 用户明确要求固定地域/可用区/机型/版本时才问细节。

不要问：provider（项目已定）、可用区（用实时库存自动挑并报告）、VPC/子网（能自动建就自动建）、安全组规则、Ubuntu 镜像、系统盘、带宽、是否要公网 IP（默认要，用于 SSH）。

## 凭证开通（固定流程）

**多云执行总则（先读这一条，再看下面的步骤）**

- 本文的步骤以腾讯云写成**示例**。执行任何一朵云时，厂商标识、控制台地址、身份页面、
  密钥页面、剧本步骤，一律从 `GET /api/cloud/vendors?id=<vendor>` 的 `descriptor` 读取：
  `console.*`（home/identity/api_keys/compute/purchase）、`identity.console_paths`、
  `playbooks[]`（`api-access` / `api-repair` 的每一步都有 `url` 与 `expect`）。
- **不要凭记忆写某个云的控制台路径**；描述符与本文冲突时，以描述符为准。
- 目标厂商由项目 `provider` 或用户的话确定；**没有指定时先问是哪个云，不要默认腾讯云**。
- 厂商状态以 `GET /api/cloud/vendors?id=<vendor>` 为准（含 `status` / `next_steps` / `probe_*`）；
  `RexynProviderStatus` 读的是旧的 `providers.json`，只能回答"有没有一把 key"，不能替代前者。
- **凭据铁律（跨云，没有例外）**：机器身份只用「角色 + 临时凭证（STS）」。
  绝不创建带业务权限的永久子账户 / 长期 AccessKey；引导凭据（若该云必须有）只能
  允许 AssumeRole 到指定角色，不承载任何业务权限，且可一键吊销。
  腾讯云的 CAM 子账号长期密钥、阿里云的 RAM 用户 AccessKey 都属于"历史遗留"，
  只在用户已有且明确要求复用时才读，不主动创建。
- 下表是"腾讯云怎么写"的对照，换成别的云时按右列替换：

  | 本文的腾讯云写法 | 换成 |
  | --- | --- |
  | `console.cloud.tencent.com` | `descriptor.console.home` 的域名 |
  | CAM 用户列表 | `descriptor.console.identity` |
  | CAM 的「新建密钥」页 | `descriptor.console.api_keys` |
  | 子账号（CAM 用户） | `descriptor.identity.sub_identity`（阿里云为 RAM 用户） |
  | SecretId/SecretKey | `descriptor.identity.secret_label`（阿里云为 AccessKey ID/Secret） |

**核心原则**：本机没有可用 API 凭证时，不要让用户去控制台翻菜单，也不要自己开新窗口。
控制台一律开在 RexynDesktop 右侧的「浏览器」面板里（内置浏览器），用户在面板里完成登录与授权，
**授权之后由你用 Browser Use 接管同一个标签页**，不再把后续点击退回给用户。

1. 调 **`RexynProviderStatus`**（只读，不返回任何密钥）。
2. `configured=true` → 直接用 API，不进控制台。
3. `configured=false` → **先看 `status` 与 `probe_error` 判断是哪一种“不可用”，不要一律重走创建流程**：

   | status | 含义 | 动作 |
   | --- | --- | --- |
   | `NEEDS_CREDENTIAL` | 从来没有可用密钥 | 走下面的创建流程（第 3.1 步起） |
   | `NEEDS_LOGIN`（`probe_error` 为鉴权类） | 密钥被云厂商拒绝（删除/禁用/轮换） | 调 `POST /api/cloud/credentials/repair`（`vendor_id`）→ 拿 `api-repair` 任务 → 按剧本分支处理，**不要重建** |
   | `DEGRADED` 且 `probe_error` 是网络类 | 厂商 API 不可达，密钥未必失效 | 停手，说明网络问题；**不要**让用户重新授权、不要重新签发密钥 |

   `api-repair` 的分支判断由页面事实决定，不要问用户选哪一个：
   在 CAM 用户列表搜索子账号名（默认 `rexyn-ops`，多身份时按下面的命名规则）——**存在（含被禁用）→ 只轮换密钥**；
   **被删除 / 从未存在 → 重建子账号**并补最小权限与 `finance_policies`。

4. 需要创建时，按固定流程走：
   1. 调 **`rexyn_cloud_attach_console`**（`vendor_id` 用项目已定的 provider）→ 控制台在右侧浏览器面板打开，返回 `task.id`；
   2. **先判断登录态**：返回 `status=DONE` / `result.ok=true` 说明桌面已检测到控制台处于登录态（或标签页 URL 在该厂商 `console.home` 域名下且不是 `/login`），直接进入第 4 步，**不要弹登录确认**；
   3. 只有返回 `AWAITING_OPERATOR`（页面确实停在登录页/授权页）才用 **`AskUserQuestion`**：header「腾讯云授权」，问题写清“请在右侧浏览器面板完成登录并授权”，选项固定为「已完成授权」「稍后再说」；
      用户选「已完成授权」→ 用 `task.id` 调 **`rexyn_cloud_task_advance`**，进入第 4 步；
      选「稍后再说」→ 停在本轮，不要重复开页，也不要改用外部浏览器或另开窗口。

   **只 attach 一次**：DONE 之后不要为了"确认一下"再调一次 attach——新的 attach 会重新检测，
   而检测失败会把已经验证过的登录态写回 `LOGIN_REQUIRED`，`identity.*` 接着全部变红，
   而人其实一直登录着。状态不对时先看 `rexyn_cloud_vendors` 的 `console` 字段，
   只有它确实是 `LOGIN_REQUIRED` 且页面停在登录页时才重新开。

   注意：`NEEDS_CREDENTIAL` 只表示没有 API 密钥，不代表控制台没登录；不要把“缺密钥”当成“缺登录”。
   反之，`NEEDS_LOGIN` 也不等于要重建子账号——先看 `api-repair` 的诊断结果。
5. **接管创建子身份**（不要让我自己点；通道规则见本节末尾的「双通道协议」）：
   按 `consoleWorkflows` 的语义步骤推进，顺序不可交换：
   `建角色 → 绑最小策略 → 建引导用户 → 只授 AssumeRole → 建密钥 → 收窄 → 验证换票`。

   **绑策略这一步别只勾系统预设**：先调
   `GET /api/providers/<vendor>/cam-policy?profile=provision`
   拿清单。阿里云的价格权限（`ecs:DescribePrice`、`ecs:DescribeAvailableResource`）
   不在 `AliyunECSReadOnlyAccess` 里，必须按返回的 `price_policy` 建一条自定义策略
   `rexyn-price-readonly` 并绑到角色。漏了它，接管看起来全部成功，
   报价却返回 `403 Forbidden.RAM`——那时再补等于重来一遍控制台。
   最后一步"验证换票"没成功，就不算接管完成——没有它，前面全部是假设。

   **收尾必须把权限写回本地**，否则云面板会一直显示「权限未同步 / 缺 N 条」——
   人看到的是"接管成功但什么都没授"，比失败更难判断。调：

   ```http
   POST /api/cloud/vendors/<vendor>/grants/sync
   { "identity_id": "<vendor>:default", "actor": "bootstrap-user",
     "grants": [ { "policy_name": "AliyunECSReadOnlyAccess", "source": "preset", "actions": [...] },
                 { "policy_name": "rexyn-price-readonly", "source": "custom", "actions": [...] } ] }
   ```

   动作列表按策略实际内容填；填不全就只同步策略名（`actions` 留空会让差集仍然非空，
   此时应改用 `grants/apply` 逐条补差集里的动作）。

   **验证要用"先鉴权"的接口**：ECS 有些 API 先校验参数再校验鉴权，
   `RunInstances` 少一个参数会返回 404 `InvalidInstanceId.NotFound`，看起来像"没权限"、
   实际是"参数不对"。别用它探权限。用 `CreateSecurityGroup` 这类先判权鉴的接口：
   没策略时 403，有策略后变成参数错误，就说明鉴权已通过。
   同理，`DescribePrice` 必须带 `Amount` 与 `Period`，否则返回空 `Price: {}`，
   不是免费，是参数没传够。
   1. 加载 `$control-browser`（Browser Use），用 IAB 接管右侧同一个标签页；优先从 `browser.user.openTabs()` 里认领 URL 落在该厂商 `console.home` 域名下的那一个，保留登录态，不要新开标签；
   2. 打开 `descriptor.console.api_keys`（腾讯云示例：`https://console.cloud.tencent.com/cam/capi`），按 `playbooks[api-access]` 的步骤走；
   3. **API 密钥铁律（跨云通用）**：任何云弹出“创建主账号/根账号密钥”的风险提示，一律选子身份路径，
      **绝不**创建主账号密钥。腾讯云的提示是「可切换使用子账号密钥」；其它云若有同类提示，按同一原则处理；
   4. 创建的是**角色**不是用户（默认名见「身份命名」；阿里云 RAM 角色、腾讯云 CAM 角色，`descriptor.identity.temporary_credential`
      写了该云的入口）：角色本身没有密钥，信任策略只允许 Rexyn 的调用主体（首选 OIDC，退而限定特定 RAM/CAM 用户 + ExternalId），
      只授予本流程需要的最小权限；普通计算/网络权限不足要补角色策略，不属于“绝对权限受限”；
   5. **同一批操作里必须附加财务预设策略（仅当该云提供）**：腾讯云调 `GET /api/providers/tencent/cam-policy?profile=provision`，
      把返回的 `finance_policies[]` 逐条附加到子账号（`QcloudCVMFinanceAccess`，CVM 维度，不是账号级）。其它云若没有该接口，
      按 `descriptor.identity.console_paths.finance` 在控制台附加对应财务策略；**接口/策略名一律以数据为准，不要写死**；漏了它，权限再全也会在下单时 `UnauthorizedOperation（您没有支付权限）`。**策略名一律以 `finance_policies[].name` 为准，不要写死**——其它云厂商的预设策略名不同，靠这份数据适配；
   6. 读取子账号密钥的 SecretId 与 SecretKey（SecretKey 只显示一次），**立刻**用 **`rexyn_cloud_save_key`** 落盘并探活；
   7. SecretKey 只用于保存：不在对话、思考摘要、总结、截图或文件里回显，也不要求用户再粘贴一次；
   8. 页面要求 MFA、短信/邮箱验证码、主账号密码或扫码时，按「双通道协议」的验证码分支处理
      （图形码自己解、短信码只要用户交一次码），完成后继续接管，不要把整段流程退回去；
   9. **主账号例外**：只有子账号密钥遇到无法通过授权解决的账号级限制（不是普通权限不足）时，才允许考虑主账号密钥；必须先停下来，用 `AskUserQuestion` 说明具体受限项、为什么子账号无法解决，取得用户明确同意后才能创建主账号密钥。能走子账号就绝不走主账号。

6. 确认 `RexynProviderStatus` 变成 `configured=true, source=file`，再继续。

兜底（只有 Browser Use 不可用时）：用户已经下载了 CSV，或页面结构变化导致无法自动创建，
再请用户把 SecretId/SecretKey 发到对话，或用脚本导入：

```bash
bash scripts/import-tencent-credential.sh --csv <csv 路径> --region <region>
```

脚本直接 `POST /api/providers/credentials`（`confirm=true`、`verify=true`），由 Bridge 先用
`cvm:DescribeZones` 验证再写 0600 文件；返回里只有 `secret_id_suffix`。

**禁止**：把 SecretKey 贴进对话、写进项目文件、写进截图、写进日志；把主账号密钥写在任何地方；
替用户回答 MFA / 图形验证码。

**云密钥只有一份长期副本**：`rexyn_cloud_save_key` 已经把密钥写进 Bridge 的凭据库
（`~/.RexynDesktop/bridge/credentials/cloud-vendors.json`，0600），这是唯一事实来源。
**不要**再用 `rexyn_vault_record` 把 SecretId/SecretKey 复制进保险箱——那会变成两份密钥，
轮换时必然有一份过期。需要在保险箱留痕时，用 `POST /local/vault/register` 登记**外部引用**
（`external_path` 指向上面那个文件，`kind=credential.cloud.api_key`），只存元数据不复制内容。

## 双通道协议（Browser Use 优先，Computer Use 兜底）

控制台操作一律先用 **Browser Use**（DOM 级），只有在**特定错误类型**下才切 **Computer Use**。
判断依据写在代码里（`consoleTakeoverPolicy`），不要自己临场决定"再试一次"：

| 失败类型 | 下一步 |
|---|---|
| 元素找不到 / 不可交互 / 被遮挡 / 超时 / 快照过期 | **切 Computer Use** |
| Computer Use 也失败 | **停下来问用户**（不要回切浏览器） |
| 权限不足 / 需要人验证 / 参数错误 | **直接问用户**，换通道没用 |

重试额度是硬约束：导航 3 次，点击/填写/选择/读取/验证码 各 2 次，
**提交与"发送验证码"各 1 次**。额度用完一律停下问人，绝不自行加试。

提交前必须过 `canSubmit`：必填项齐、验证码已过、按钮可点，三条同时满足才允许点提交
（控制台提交即落库，回滚要人工）。

**验证码分支**

- **图形码**：抓图 → 交给已配置的多模态模型识别 → 回填 → 提交。
  不认可就换一张再试**一次**；两次不过立即转人工（继续自动试会触发风控）。
  模型看不清或抓不到图 → 不重试，直接请用户填。
- **短信码**：Agent 点「发送验证码」（只一次）→ `AskUserQuestion` 只要那 6 位 →
  回填 → 提交。用户也可以自己在页面填，这时你停在旁边等，不要抢点提交。

## 短信/邮箱验证码（阿里云 RAM 写操作、腾讯云部分敏感操作）

这类弹窗是**服务端风控**，不是图形验证码：RexynDesktop 的 Browser Use + Computer Use
都**无法自行通过**，但可以把"需要人参与的一秒钟"压缩到最小。固定流程：

1. **由 Agent 点「发送验证码」**——这一下不需要人，别让用户去找按钮；
2. 发送后用 `AskUserQuestion` 只问一件事：把收到的 6 位验证码发过来（header 用该厂商名，
   问题里写清"已发送到你绑定的手机号 136******62"）；
3. 拿到后填入输入框并点「立即验证」；
4. 一次不通过就**停手**：不要连点重试（连续失败会触发风控锁定，几分钟内全部操作不可用），
   把弹窗状态告诉用户，让他决定下一步；
5. 验证码是敏感信息：**不回显**到总结/日志/截图里，用完即弃，不要写进任何文件；
6. 用户也可以选择自己在页面上填——这时 Agent 停在这一步等，不要抢着点「立即验证」。

**判定**：弹窗里出现输入框 + 「发送验证码」按钮 = 短信码；出现可拖动的滑块/拼图 = 图形码
（后者可以尝试自动过，失败同样停手）。

## 人机验证

遇到图片选择、点选文字、滑块或图形码时，加载 **`human-verification`** 技能并按它的阶梯执行：
DOM/canvas → 页面截图 → CDP 截图 → 桌面截图，动作 locator → 页面 CUA → 桌面 CUA。
这是跨站点复用的通用能力，本技能不再重复维护一套步骤。

只有短信/邮箱验证码、MFA、扫码、主账号密码由用户完成；其余情况两轮失败后才请用户介入。

## 实时信息优先

不要凭模型记忆列可用区、机型、库存、镜像或价格。

- 有凭证：`/api/providers/discover?provider=<vendor>&region=<region>&zone=<zone>` 是唯一事实来源。它按段独立失败，`errors` 字段会指出缺哪条权限。
- 无凭证：**先进控制台**读实时创建页，再向用户提问。不要在没读实时页面前声称“参数已齐全”。
- 服务端静态 catalog 只作辅助，永不覆盖实时结果。
- **可用区、机型、镜像、VPC、子网、安全组、密钥对一律来自 `discover` 的实时响应，不得在提示词、脚本或弹窗里写死任何具体值**；`discover` 没返回之前，不要向用户提供任何候选项。

## 网络就绪（API 优先，不再手工点控制台）

```bash
curl -s -X POST http://127.0.0.1:8787/api/providers/<vendor>/network/ensure \
  -H 'Content-Type: application/json' -d '{
    "region":"<region>","vpc_id":"<vpc_id>","zone":"<zone>",
    "name":"<项目前缀>-test-k3s","vpc_cidr":"10.10.0.0/16",
    "ssh_cidr":"<操作者公网 IP>/32"
  }'
```

NodePort 按已批准的部署网络计划决定。未获准开放时显式传 `expose_node_ports=false`。网络初始化仅限新项目已核定的范围，不能向存量部署自动补入站。

返回 `subnet`（复用或新建的 /24）与 `security_group`（含新增规则数与出站状态）。

固定规则集（`k3s-ha`/`k3s-single` 都必须有，缺一个就会表现为“集群只起一台”）：

| 方向 | 来源 | 协议:端口 | 用途 |
| --- | --- | --- | --- |
| 入站 | ssh_cidr | TCP:22 | SSH |
| 入站 | VPC CIDR | TCP:6443 | K3s API |
| 入站 | VPC CIDR | UDP:8472 | flannel VXLAN |
| 入站 | VPC CIDR | TCP:10250 | kubelet |
| 入站 | VPC CIDR | TCP:2379-2380 | etcd |
| 入站 | VPC CIDR + ssh_cidr | TCP:30000-32767 | NodePort（两者相同则去重为一条） |
| 出站 | 0.0.0.0/0 | ALL | 出站必须非空 |

**出站为空 = 拒绝所有出站**。`ModifySecurityGroupPolicies` 是整体替换语义，只传 Ingress 会把 Egress 清空，导致节点之间连 ICMP 都不通，join 报 `cacerts: context deadline exceeded`。本仓库的 `network/ensure` 已封装成“先读后合并、并强制保留出站”，不要自己手写该 API 调用。

操作机临时入站仅可在机器池预览，经用户确认由独立到期执行器执行。来源只允许云端核验的单一出口。不得以网络初始化操作替代恢复。

**`ssh_cidr` 可以省略**：Bridge 会自己探测（国内源优先），并在响应里回显 `operator_cidr` 与 `operator_cidr_note`。想先看探测结果再决定时调 `GET /api/net/egress-ip`，返回 `ip / cidr / source / domestic_confirmed / probes[]`。

**出口 IP 铁律（安全组放行错地址是最常见的一次性故障）**：

1. 放行的必须是**云侧真实看到的来源**。代理、加速器、公司网关会让全球探测源（如 `api.ipify.org`）返回另一个国家的出口；而 SSH 走直连链路，规则必然对不上，表现为「22 通、8080 超时」或「刚才能连现在不能」。
2. 因此**国内探测源优先**（`myip.ipip.net`、`ip.3322.net`、淘宝 `getip`）；只有国内源全部不可达时才退回全球源，并在 `domestic_confirmed=false` 与 `note` 里标明。
3. 两个来源给出不同 IP 时，以**国内源**为准，并在报告里写清两个值，不要静默取其一。
4. 仍然连不上时，用事实复核而不是猜：在目标机上 `ss -tn state established '( sport = :22 )'` 看真实来源，或让用户在国内网络下 `curl ifconfig.me`。**不要用 `0.0.0.0/0` 掩盖地址判断错误。**

NodePort 两条规则的来源不同、用途也不同，不要合并成 `0.0.0.0/0` 一条了事：VPC CIDR 那条是**正确性**需要（kube-proxy DNAT 后流量可能落到另一台节点），`ssh_cidr` 那条是**可用性**需要（运维本机浏览器要能打开 NodePort 暴露的面板）。响应里的 `node_ports{exposed, range, cidrs}` 就是回显这个决定，报告时直接引用。

## 操作机出口 IP 与入站规则（通用两层能力）

1. **第一层：拿真实国内出口 IP**。先调 `rexyn_egress_ip`（Bridge 只执行 `curl cip.cc` 与 `curl ipchk.cn` 并返回 raw，**Bridge 不调用任何 LLM**）。由当前会话的模型读取 `candidates[].raw` 提取 IPv4，**禁止正则硬解析**；提取结果再传给第二层。
2. 已有通路优先。需要新增入站时，先核对来源与已批准的目标，提示用户在项目「访问」页核对独立网络计划。缺失独立到期和回收能力时停止，不要调用旧改网入口或改用采购代替临时授权。
3. 新建网络属于独立的部署计划。只有在批准范围内才可使用已核验的单个来源地址，不能放宽到全网。
4. 集群绑定后不自动补规则。通过 `rexyn_access_list` 核对当前项目、环境与受托会话。已有条目可用 `rexyn_access_open` 提出只读申请。获得绑定后用 `rexyn_access_inspect` 查询，结束时用 `rexyn_access_release` 释放自己的绑定，不操作默认 kubeconfig。

## 云资源命名与备注（通用底层规则，先于一切场景）

- 项目名只允许英文、数字、`_`、`-`；创建项目时后端会硬校验，不通过就不要继续调云 API。
- 所有资源名固定 `<类型>_<项目>_<环境>_<短码>`：`vm_…` / `sg_…` / `subnet_…` / `kp_…` / `vpc_…` / `cos_…`。不要出现 `kkRepo-hub-subnet`、`link-u-k3s-cluster-sg` 这类场景自拼名。
- 云表单有“简介/备注/描述”时必须填写具体用途，模板：`RexynOps managed <类型> for project <项目> (<环境>) - <用途>`。
- 该规则对腾讯云、阿里云及后续厂商一致，不因资源类型或部署场景改变。

## SSH 访问方式（四选一，固定文案与顺序）

**对一切接管云服务器的场景共用**：不分云厂商、不分 CVM/轻量/裸金属/已有实例，一律用同一张 `AskUserQuestion`，一次给全四个选项，**不得省略、不得改序、不得加第五项**（本机没有 `~/.ssh/*.pub` 也必须保留第 2 项，选它时再引导生成或改用第 1 项）。

1. **在本机新建 SSH 密钥对**：生成新的 ed25519 密钥，公钥导入云端，私钥立刻收进凭据保险箱（不是留在会话工作区）。
   ```bash
   ssh-keygen -t ed25519 -N '' -C "<项目前缀>@rexynops" -f <workspace>/ssh/<项目前缀>_ed25519
   curl -s -X POST http://127.0.0.1:8787/api/providers/<vendor>/keypairs \
     -H 'Content-Type: application/json' -d "{\"action\":\"import\",\"region\":\"<region>\",\"environment\":\"<env>\",\"name\":\"<项目前缀>_k3s\",\"public_key\":\"$(cat <workspace>/ssh/<项目前缀>_ed25519.pub)\"}"
   ```
   然后调 **`rexyn_vault_import`**：`origin=project:<项目id>`，`source_path` 传私钥绝对路径，`kind=credential.ssh.private_key`，`remove_source=true`；把返回的 `absolute_path` 作为后续所有 `ssh_key` / `--ssh-key`。

2. **使用本机已有密钥对**：复用 `~/.ssh` 里已有的密钥对，只把公钥导入云端，私钥从不离开本机。
   ```bash
   ls ~/.ssh/*.pub
   curl -s -X POST http://127.0.0.1:8787/api/providers/<vendor>/keypairs \
     -H 'Content-Type: application/json' -d "{\"action\":\"import\",\"region\":\"<region>\",\"environment\":\"<env>\",\"name\":\"<项目前缀>_k3s\",\"public_key\":\"$(cat ~/.ssh/<已有公钥>)\"}"
   ```

3. **使用密码**：`RexynCloudPlan` 传 `ssh_access_mode=password`（且不传 `key_ids`）。Bridge 生成强密码、写 0600 文件、只把路径放进计划。
   ```bash
   bash scripts/k3s-bootstrap.sh ... --ssh-password-file <password_file>
   ```
   本机没有 `sshpass` 时脚本会打印 `ssh-copy-id` 命令并退出码 3（需要人工一步，不是失败）；用户执行后原样重跑同一条命令即可。

4. **在云上新建密钥对并把私钥下载回本机**：由云厂商侧生成，私钥只在创建时返回一次，Bridge 写成 0600 文件并只返回路径。
   ```bash
   curl -s -X POST http://127.0.0.1:8787/api/providers/<vendor>/keypairs \
     -H 'Content-Type: application/json' -d '{"action":"create","region":"<region>","name":"<项目前缀>_k3s","output_dir":"<workspace>/ssh"}'
   ```
   若用户在控制台创建：提醒「私钥只在创建时能下载一次」，并核对 `discover` 的密钥对列表中本机是否真的持有私钥。拿到私钥后同样 `rexyn_vault_import` 收进保险箱，再用返回路径。


## 出采购计划

`RexynCloudPlan` 必填：project、provider、region、zone、`deployment_mode`、host 数（`k3s-ha` 固定 3 server + 可选 agent）、`instance_type`、`image`、`vpc_id`、`subnet_id`、`security_group_ids`、`key_ids` 或 `ssh_access_mode=password`、`budget_cents`、`actor`。

- 成本口径必须按计费方式表达：**¥/小时 + 按 N 小时约 ¥Y**，不要只给“月”数字。计划正文已写 `instance_charge_type`。
- 询价失败 → 计划必须失败（fail-closed），绝不接受占位价。
- 演示模式（`--demo-tools`）**不能**产出可采购计划，会直接 409。

## 审批与执行

- 审批由桌面弹窗里的**操作员**完成：Agent 提交请求（创建者），桌面以 `operator@desktop` 身份批准。两个身份必须不同——这正是“创建者 ≠ 审批者”的落地方式，既不用换页面，也不是 Agent 自己批自己。
- `rexyn_cloud_approve` 会先等 20 秒（MCP 默认工具超时是 30 秒，不能等更久）：返回 `APPROVED` 就继续 `buy`；`PENDING` 就用 `rexyn_cloud_approval_status`（`wait_seconds=20`）继续等；`REJECTED` 就停下询问要改什么；`EXPIRED` 才重新报价。**不要重复提交审批请求。**
- 决定会写入 Bridge 审计日志（actor、时间、金额、审批单号），可以在事故复盘里引用。
- 需要浏览器兜底下单时，用报价返回的 `purchase_url`；报价没给就用 `descriptor.console.purchase`。**不要自己拼购买地址**（腾讯云的 `console.cloud.tencent.com/cvm/buy` 是 404，购买页在 `buy.cloud.tencent.com`）。
- 用户说“其它我都同意”之类的话**只覆盖它所在的那一段**，不能扩大解释为“同意采购”。
- 执行后必须核对返回值：`result.status`、每台实例的 `labels.public_ip/private_ip`、以及回读的 `vpc_id/subnet_id/instance_charge_type`。
- **buy 必须带网络三件套**：`vpc_id`、`subnet_id`、`security_group_ids`（以及启动时要装的 `key_ids`）。quote 可以先不带（只算价），buy 缺任何一项都会被 422 拒绝并列出 `missing`，不要试图绕过——直接补参数重试，不要改走裸调 `RunInstances`。
- 网络参数必须与 quote 时**逐项一致**：批准的是哪个 VPC/子网/安全组，买到的就必须是同一个。要换网络就重新 quote + 重新审批。
- 若返回 `APPLIED_UNVERIFIED` 或 502 且带 `partial_result`：**实例已存在且计费**，必须把实例 ID 记到项目里并告知用户，再决定修复或释放。

## 集群引导

集群版本策略：**默认最新稳定版**，允许用户指定。脚本会实时解析 `latest`，并保留用户指定值。

```bash
bash scripts/k3s-bootstrap.sh \
  --servers <ip1,ip2,ip3> \
  --ssh-user ubuntu \
  --ssh-key <workspace>/ssh/<前缀>_ed25519 \
  --k3s-version latest \
  --tls-san k3s.<项目>.internal \
  --artifact-dir <workspace>/.k3s-artifacts \
  --output <workspace>/cluster-bootstrap.json
```

**Headlamp 不是必选组件。** 必选动作（网络、三节点 Ready、kubeconfig、绑定、保险箱收纳）全部完成并汇报后，单独用 `AskUserQuestion` 询问“是否安装 Headlamp UI”。用户明确同意才执行，未回答或拒绝就不装，不能把它塞进 bootstrap 一起跑。

要点：

- **先发现制品源，再装集群**。用 `rexyn_project_dependencies` 核对提供方。在提供方工作台项目、环境范围调 `rexyn_artifact_source`，有多条记录时明确选择原部署回执。确认服务可用性与受托只读凭据。禁止从机器摘要、会话或命令行提取令牌。缺少安全交接或预检失败时阻止购买并报告缺口。
- **版本由用户决定（固定弹窗）**：装集群前先跑 `scripts/k3s-list-versions.sh` 拿到最近三个稳定版本，用一张 `AskUserQuestion` 给三个选项：①latest（写明版本号）②latest 之前一个版本（写明版本号）③latest 之前两个版本（写明版本号）。用户可以用 Other 自行填写任意版本。**不要默认 latest，也不要跳过这一步。**
- 对目标版本执行经授权的私有制品预检，缺少二进制、安装文件、离线镜像或校验文件时只允许经受管凭据的同步任务。复核通过后再采购，缺凭据或不具备受管同步时停止。
  说明：kkRepo 的 proxy 是**请求时同步回源**，没有后台补版本任务；404 还会进负缓存，所以不能靠“等一会儿再试”，必须显式同步到 hosted。
- **操作者上行不是瓶颈**：私有源模式下脚本默认 `--artifact-mode node`，由每台节点直接从 kkRepo 拉 binary/install.sh/airgap 并校验 sha256；只有公网源才由操作者下载后 SCP。若节点访问不了制品源，显式传 `--artifact-mode operator`。
- **join 必须用首台内网 IP**：脚本会回读 `/var/lib/rancher/k3s/server/node-token` 并把 `K3S_URL` 改成 `https://<首台内网IP>:6443`；不要用自造 token 或公网地址。
- **买机器前先做一次 `--fetch-only --mirror private --private-base ...` 预检**：在本机把 binary/install.sh/airgap 全部拉一遍并校验；预检不过就不要先买机器，先把缺的制品补进 kkRepo `raw-hosted`（组 `raw-k3s` 会优先命中 hosted）。
- `--servers` 只接受 1 或 3。K3s 内置 etcd 只支持 1 或 3 个 server，**3 就是产品上限**（已决策不做 5：收益有限，成本与故障面都翻倍）。要更多算力请加 `--agents`，不要试图绕开这个校验。
- **镜像地址不在脚本里。** `scripts/k3s-bootstrap.sh` 与 `scripts/headlamp-install.sh` 都从 `artifact-sources.conf` 读源（`configs/artifact-sources.conf`，或与脚本同目录的一份）。脚本找不到配置会**直接失败**，不会静默用内置地址。因此调用前先确认配置已随脚本一起就位（Bridge 会把两者一起装进 `scripts/`）。
- 切换源用参数，不要改文件、不要改代码：`--mirror public`（跳过私有源，私有源故障时用）、`--mirror mirror`（只用私有源，未配置则报错）、`--mirror daocloud`（钉死单源定位问题）、`--mirror none`（不联网）。`--artifact-config PATH` 可指定另一份配置。
- 制品全部在**本机**下载后 SCP 上机并校验 sha256；节点不需要访问 GitHub。镜像链（配置里的默认顺序）：`rancher-mirror.rancher.cn`（官方国内镜像，实测覆盖 v1.20.15 → v1.37.2，路径把 `+` 换成 `-`，install.sh 在 `/k3s/k3s-install.sh`）→ `files.m.daocloud.io`（GitHub release 全版本代理，用于补齐官方源零星缺口）→ 兰州大学/南京大学（**仅 `LatestRelease/`，只能满足最新版**）→ GitHub。
- **不要用 404 反推版本不存在**：官方国内源对个别确实存在的 tag（实测 `v1.26.0+k3s1`）也返回 404。判定「版本不存在」必须先对齐上游 GitHub tag。
- airgap 包会被放到 `/var/lib/rancher/k3s/agent/images/` 并**保留原扩展名**（`.tar.gz` / `.tar.zst`）。K3s 按后缀 glob，改名成 `.tar` 会被静默忽略 → 节点 `Ready` 但系统 Pod 全在 `ImagePullBackOff`。
- **「完全离线」不是硬要求。** airgap 取不到时脚本进入在线模式并 `WARN`，不会失败（除非显式 `--airgap yes`）。这种情况下要告诉用户「本次依赖节点能访问 registry」，不要报成部署失败。
- **但节点上永不执行远程脚本。** `install.sh` 一律本机取回、SCP、节点本地执行。不要为了省事改成在节点上 `curl ... | sh`：管道会吞掉 `curl` 的失败，结果是「安装成功但什么也没装」，且 sha256 也无法证明脚本本身可信。
- 只预下载不上机：`--fetch-only --target-arch amd64`。适合先把 235MB 制品进缓存，或在受限网络里提前备料。
- **目标架构必须显式正确**：默认从第一台主机 `uname -m` 探测。在 Apple Silicon 上给 amd64 主机准备 arm64 制品，会得到 `content digest ... not found`，那不是格式问题。
- join 参数与首台**完全一致**（脚本已保证）。不一致会报 `critical configuration value mismatch between servers`。
- kubeconfig 默认写成 `https://127.0.0.1:6443` 并输出隧道命令；要直连就显式给 `--api-endpoint`，并确认安全组放通了 6443。

运行方式：作为**长任务后台执行**（`run_in_background: true`，timeout ≥ 900000ms），立刻把 task id 给用户，**至少每 30 秒轮询一次输出**。60 秒无新输出就主动查 `k3s kubectl get nodes`、SSH 连通性与当前步骤，不要静默等待。每步都有时间戳；长时间无输出是监控失职，不是重装的理由。

三种形态：

- `k3s-ha`：`--servers` 三台；全部 `Ready` 后 `RexynProjectBindCluster`。
- **部署完成后的固定收纳（不能省）**：集群 READY 后，用 LLM 从部署结果、kubeconfig、机器清单里提取信息，按下面固定分类写入凭据保险箱（`origin=project:<项目id>`），不要写死在代码里的规则引擎：
  | rel_path | kind | 内容 |
  | --- | --- | --- |
  | `credentials/app/kubeconfig` | `credential.k8s.kubeconfig` | `kubeconfig.yaml` 原文（`rexyn_vault_import` 直接导入文件，不要转 JSON） |
  | `credentials/ssh/<项目>_ed25519` | `credential.ssh.private_key` | 私钥（`rexyn_vault_import`，`remove_source=true`） |
  | `credentials/app/nodes.json` | `credential.app.inventory` | 3 台节点的 name/role/private_ip/public_ip/instance_id，LLM 从部署输出归纳 |
  | `credentials/app/access.json` | `credential.app.login` | ssh_user、key_path（保险箱内）、cloud_key_id、api_endpoint_internal/public |
  收纳后向用户汇报“已入库 N 条”，并检查保险箱「部署项目」Tab 对应该项目计数不为 0。

- `k3s-single`：`--servers` 一台，**不要**声称 HA。
- `docker`：只装 Docker Engine + compose 插件，`docker version` 与 `docker compose version` 都通过即止，不绑定集群。
- `linux-bare`：只做基础准备，不装 Docker/K3s。

## Headlamp（可选）

仅在用户在上一步明确选择安装后执行：

```bash
bash scripts/headlamp-install.sh \
  --ssh-host <server1> --ssh-key <key> --ssh-user ubuntu \
  --cluster-name <项目名>
```

- `--cluster-name` 必须传 RexynDesktop 里的项目名（如 `link-u-k3s-cluster`），不要用默认 `in-cluster`。
- 安装后通过**直连 SSH** 访问：`ssh -N -L 8443:127.0.0.1:30466 ubuntu@<server1>`，浏览器打开 `http://127.0.0.1:8443`；**不要**用 `kubectl port-forward` 承载 Headlamp 页面（并发流会超时）。

- 镜像必须是 `linux/amd64`：脚本用 `docker pull --platform linux/amd64` 并校验 `Os/Arch`，或直接用 `--image-archive`。
- 通过 `m.daocloud.io/ghcr.io/...` 前缀拉取（国内可达）。
- 清单固定使用 `-in-cluster -enable-dynamic-clusters`（进程模式），但显示的集群名由 `--cluster-name` 指定；**不设** `HEADLAMP_CONFIG_BASE_URL`；kubeconfig 以 ConfigMap 挂到 `/home/headlamp/.config/Headlamp/kubeconfigs/config`；NodePort 30466。
- 访问走 SSH 隧道，不要把 30466 开到公网——Headlamp 绑定的是 cluster-admin。
- **不要用 RexynDesktop 内置浏览器验证 Headlamp**：内置浏览器 UA 含 `Electron/`，Headlamp 会走桌面分支并显示 “No data to be shown”。用用户自己的浏览器（Edge/Chrome）验证，或在隧道里用系统浏览器。

## 控制台兜底（仅在无凭证或 API 缺能力时）

1. 先加载 `control-browser` 文档。
2. 复用可见的内置标签页；出现登录页就停下请用户完成登录/MFA，等明确确认。
3. 入口一律取 `descriptor.console.compute` 与 `descriptor.console.purchase`（腾讯云示例：实例列表
   `https://console.cloud.tencent.com/cvm/instance/index`、采购页 `https://buy.cloud.tencent.com/cvm`）。
   腾讯云不要点空实例页上的「立即选购」卡片——相邻的轻量应用服务器卡片同名，会买错产品；其它云同理，
   先认准产品线再点。
4. 自定义配置：按量付费、区域/可用区、机型、Ubuntu 镜像、系统盘、公网带宽、VPC/子网、安全组、密钥。
5. 提交前把数量、机型、计费方式、区域、预估价格念给用户，等明确确认。
6. 缺 DOM 可见性的控件 → 立刻按下面的 CUA 兜底，不要反复重试同一个 locator。

## DOM/CUA 兜底

虚拟化下拉（可用区、安全组、密钥对）可能把选项渲染在快照看不到的 portal 里。这是**能力边界**，不是 bug。

1. 一次新鲜 `domSnapshot()` + 一次重建 locator；仍看不到选项就停止 DOM 重试。
2. 切 `tab.cua`：优先 `element_token`/可访问性元素按标签点；没有再截图按坐标点；点完用截图或新 DOM 复核选中值。
3. 选项在可视区外就 `cua.scroll`。
4. CUA 两次仍失败才上报具体控件与截图，请人介入。存在未尝试的 CUA 路径时不许说“需要手动完成”。
5. 把这条兜底路径记进项目证据。

原生下载框：IAB 默认自动保存到 `~/.RexynDesktop/downloads`；出现原生保存对话框时切 CUA，`Cmd+Shift+G`（macOS）/`Ctrl+L` 输路径。**在核对下载路径与文件系统之前，不得断言“私钥没有落盘”。**

## 资源命名

- 客户可见的云资源名**不得含 `Rexyn`**，用用户项目前缀。
- 前缀：小写 ASCII 字母/数字/连字符，3–24 字符；项目名不合适时给 2–3 个候选让用户选。
- 统一应用到 `<前缀>-vpc/subnet/sg/key/k3s-server-N`。
- 建资源前先按前缀查重并复用，不要因为“点了没反应”就建第二份。
- 历史 `rexyn-*` 资源不自动改名，报告并交给用户决定。

## 完成后必须报告

- 采购：实例 ID、公网/内网 IP、计费方式、实时单价与小时成本。
- 网络：VPC/子网 CIDR/安全组 ID 与规则摘要（含 SSH 来源）。
- SSH：方式、私钥路径（不打印内容）、指纹。
- 集群：形态、K3s 版本、节点 Ready 数、kubeconfig 路径、访问方式（直连或隧道）。
- 遗留：权限回收项（支付策略、临时 0.0.0.0/0 SSH）、未验证项（真实流量、真实扩容）。

不得在未验证时声称成功；不得在无审批时采购；不得删除或修改既有云资源（除非用户明确要求且逐项确认）。

## 回退接管（硬性流程）

用户说「回退接管」「把这套账号删掉」「撤销授权」时，按下面顺序执行，**不许跳步、不许只做一半**：

1. **先删云上**（控制台）：RAM 用户 / 角色 / 自定义策略。删完逐个确认列表里查不到。
2. **立刻清本地**，一个身份一次调用：

   ```http
   POST /api/cloud/vendors/<vendor>/identities/<身份 id>/rollback
   { "actor": "bootstrap-user", "cloud_deleted": true, "confirm": "ROLLBACK" }
   ```

   这个接口会清三样：身份登记、密钥记录（默认身份连厂商级密钥一起清）、保险箱条目。
3. **核对 checklist**，三项都为 true 才算完成：

   ```json
   { "identity_removed": true, "vendor_credential_removed": true, "vault_entry_removed": true }
   ```

   `vendor_credential_removed` 只对默认身份有意义；非默认身份返回 false 属正常。
4. **复核**两处，任何一处还有残留就继续清，不许宣布完成：

   ```bash
   curl -s /api/cloud/vendors/<vendor>/identities | jq '.identities[].identity.id'
   # 不应再出现被回退的 id
   ```

   保险箱：`GET /local/vault/entries?origin=all` 里不应再有
   `credentials/cloud/<vendor>-<身份名>.json`。

**顺序不能反**：先清本地再删云上，会留下"云上还有账号、本地已经忘了"的反向残留，
比现在这种"云上删了、保险箱还挂着"更难查。

**只删云上不调 rollback = 未完成**。保险箱里那把钥匙仍然可用，等于账号没删干净。

## 身份命名（一云多身份）

身份名要能一眼区分**是哪套账号的哪套用途**，不要用笼统的 `rexyn-ops` 当所有身份的默认名。

| 场景 | 名称 | purpose 字段 |
| --- | --- | --- |
| 生产（唯一/主身份） | `rexyn-prod` | `prod` |
| 沙箱、演练 | `rexyn-sandbox` | `sandbox` |
| 某个项目专用 | `rexyn-prj-<项目短名>` | `project:<短名>` |
| 历史遗留 `rexyn-ops` | 保留不改名 | `default` |

规则：

1. 同一朵云下**身份名唯一**，不同云可以同名（id 前缀是厂商）。
2. 名称只表达用途，不要带账号 ID、区域、时间——这些都在身份卡片上。
3. 已经叫 `rexyn-ops` 的默认身份不必改名：它是"这朵云的主身份"，改名要重建角色与密钥，
   成本远大于收益。新增身份从 `rexyn-prod` / `rexyn-sandbox` 这类开始，区分度就够了。

## 完整交付的专用存储授权

只在同一条交付中使用已批准的范围。按受管部署的存储授权方案核对账号、地域、桶、前缀、部署角色、运行角色和实例。先核对真实权限，再用有权的内置控制台会话处理提供商拒绝的那一步。只使用返回的管理策略、运行策略和信任文档，按名称查重并逐项核对内容。禁止给引导用户加业务权、创建永久业务密钥、覆盖实例已有其它角色或修改不在批准范围的网络。已变更时回读结果并在本次任务复验。没有明确授权时用桌面确认，控制台登录与 MFA 由用户完成。
