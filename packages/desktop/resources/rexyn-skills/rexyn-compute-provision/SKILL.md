---
name: rexyn-compute-provision
description: "Provision flexible cloud compute for a RexynOps DeploymentProject: HA K3s, single-node K3s, Linux hosts with Docker, or bare Linux hosts. Use when the user asks to add compute resources through the provider API or logged-in cloud console. A project may combine and repeatedly add any of these resource kinds. Use the active cloud adapter for commands, credentials, pricing, and console workflows."
---

# RexynOps 计算资源开通与集群引导

在用户已授权为指定 DeploymentProject 采购按量付费资源后使用本技能。受管模板也可在采购前生成待审批计划。若还没有项目，先用 `rexyn-project-create`。

已选择模板时保持同一会话。只询问缺少的决定，保留范围、费用和本人验证的独立授权。

## 会话连续性

若从 Vibe 项目创建会话进入，**留在同一个 Vibe 对话**里继续。不要要求用户切到 RexynOps 标签页。项目 id 与 provider 沿用会话中已确定的值；RexynOps 只是可选监控视图。

## 受管交付分支

模板或工作台请求受管交付时，本节优先。先使用 `rexyn_delivery_preflight` 核对版本、镜像、仓库清单与原资源。已有安装、未完成订单、可见性未知和确认缺失四种情况不得混用。保留旧记录，禁止用 Shell 查找密钥、手工加载 ssh-agent 或重建副本。使用 `rexyn_delivery_start` 的工作台项目与环境编号。默认 `mode=all`，仅明确选了独立阶段才用 install、initialize 或 access。新购计算参数来自发现和已确认的意图，指定云身份，新购第一题用 AskUserQuestion 单选计费方式（按量付费或包年包月），不代选。按量付费用元/小时，包年包月先选期限再用元/月问单台上限，最多两位小数。私有桶按获准范围由适配器处理。已有目标不传 compute，安装编号取自制品源回执的 installationId。不得用来源编号、机器名或地址代替安装编号。

同一任务执行云端网络、按量采购、主机信任、仓库配置与受管访问。用 `rexyn_delivery_status` 读取原任务。在 review、running 和 waiting 时继续长轮询，不另发采购命令，不做独立网络变更。确认是外部权限缺口后，限原身份、原范围按下文专用存储或云授权流程操作。补权须用 `rexyn_cloud_grant` 传当前 `delivery_id`、`identity_id` 和厂商，按返回的范围逐条核对。只使用原任务的 `rexyn_delivery_resume`。若控制台要求本人登录或验证但未明确通过，必须暂停。无人回答、超时和拒绝都不允许选择其它通道、另建策略或修改权限绕过。手工隧道与旧服务标签不能作为成功证据。

## 完整交付的专用存储授权

只在同一条交付中使用已批准的范围。按受管部署的存储授权方案核对账号、地域、桶、前缀、部署角色、运行角色和实例。先核对真实权限，再用有权的内置控制台会话处理提供商拒绝的那一步。只使用返回的管理策略、运行策略和信任文档，按名称查重并逐项核对内容。禁止给引导用户加业务权、创建永久业务密钥、覆盖实例已有其它角色或修改不在批准范围的网络。已变更时回读结果并在本次任务复验。没有明确授权时用桌面确认，控制台登录与 MFA 由用户完成。

## 原任务的云执行与控制台交接

- 只使用当前安装包的受管能力。`rexyn_cloud_tools` 自检不代表在线身份有效。工具声明、API 实际权限、桌面登录和预算分别核对。不要用 Bash、系统安装的 CLI、云厂商配置文件或另一个身份替代执行路径。
- 新购只传已确认的地域、可用区、小时上限和用户指定的约束。系统镜像、网络及子网可交给厂商生成提案，先读回计划。禁止因缺少价格或网络而改走另一条购买路径。工具返回 `check_driver`、`quote_incomplete`、`pendingWrite` 或订单未确认时保留原任务，先读回。
- 只有当前交付明确出现授权缺口时，调用 `rexyn_cloud_grant` 并提供原任务号和原身份。桌面只接收已批准的站点和辅助控件，先核对当前账号，浏览器在明确未发送且画面有效时才可短暂交给图形通道。提交后的超时先回读，不重复点击。严禁自动输入本人验证码、发送 Cookie、扩大授权或代批费用。只要存在不明结果，停止写入并核对原回执。
- 查看凭据、订单或授权只走只读路径。确认策略已生效后仅同步实际授权，再用 `rexyn_delivery_status` 获取最新版本和摘要，在原会话 `rexyn_delivery_resume`。控制台打开不代表授权完成，以原主体 SDK 再次核验为准。历史任务完成但 `liveAccess=false` 时，在原安装上启动独立访问阶段，不购买新机。


### 同一任务的实际执行顺序

1. 项目创建之前，先读 `rexyn_workspace_list`、`rexyn_delivery_preflight`、`rexyn_cloud_vendors`。按返回的 `cloudTools` 检查当前应用的交付能力。已有项目用工作台两个编号再做一次预检。不要把只有盘点能力的厂商当成可全自动采购。缺完整性证明时在「账号与设备 → 云账号」核对安装包，不改用 PATH、别的厂商或私有配置。
2. `follow_job` 只跟踪 `latest.id`，`review_original` 按原任务处理，`reconcile_order`、`review_orphan`、`verify_machine` 和 `verify_installation` 须查清旧记录。已有机器或已有安装不能再传 `compute`。`select_target` 只问一次目标。`plan_new` 时合并询问尚缺的项目、环境、云、地域、可用区和预算，沿用已选模板。确认来源和身份环境相符。
3. 新购在建项前通过 AskUserQuestion 的「SSH 登录方式」单选卡取得明确决定，和环境、地域、预算一起前置。按预检 sshOptions 提供本机新建密钥对、由所选厂商创建密钥对、本机已有密钥对（仅 localKeys 非空时）、密码（自动生成入保险箱，首登配置受管公钥）。映射到 `compute.ssh_method` 的 `local_new`、`cloud_new`、`local_existing`、`password`。已有密钥传 `local_key_id`，多把时按公钥指纹再选，禁止传私钥、文件路径或密码。不得代选或跳过。新购传 `region`、`compute.zone`。按量付费选 `compute.billing=POSTPAID` 和 `compute.hourly_limit_yuan`（如 0.50 元/小时）。包年包月选 `compute.billing=PREPAID`，仅按 billingOptions 中支持的月份选择 `period_months`，再问 `monthly_limit_yuan`（如 100.00 元/月），展示月均费用、整期应付、到期不自动续费。禁止混传两种限额。用户未指定的 `image_id`、`network`、`subnet`、CIDR 和 `instance_type` 省略。默认按可用库存和配方筛选、同口径比价、推荐独立私网和子网。明确指定的网络或镜像必须原样验证。不要自行决定接受涨价。网络、密钥、角色、存储和访问范围以桌面计划为准。一次 `rexyn_delivery_start` 提交所有阶段，禁止并行调用独立采购、建网和初始化。
4. 主机、存储权限和专用私有桶、清单配置和验证、发布与受管访问由 Bridge 连续推进。`rexyn_delivery_status` 接受原任务 id，长轮询期间无需另发聊天。`console.state` 为 `queued/claimed/inspecting` 时只查状态。`reviewed` 仅代表已核对页面。原身份未复验前不能宣布授权成功。`outcome_unknown` 时先核对结果，禁止补点、重建或换入口。`pendingWrite` 等待原身份对账。拒绝后停止。
5. 交接返回 panel_unavailable 或历史 operator_required 时只提示原会话「打开控制台」，window_inactive 时先切回。仅 login_required 表示已显示登录页。未见页面不得请求确认已验证。只按 `job.state`、`job.facts`、`job.proof` 汇报。比价显示可选、核实、排除及时间、单位。完整交付要求 `complete`、主机与制品源登记、SSH 复验、全部清单和内容验证、只读凭据验证、发布、有效访问租约和本机端口。访问已过期时明确区分历史验证，按需在原安装上选择 `mode=access`。不手建转发、不读取私钥、不代人审核。不把 CLI 准备记录当云端写入凭证。

## 云身份接管和增权

- 所有入口来自当前注册表和 `rexyn_cloud_vendors` 的能力清单。使用 `rexyn_cloud_identities` 和 `rexyn_cloud_use_identity` 核对身份、环境、角色、权限和区域。多身份明确选定。已有授权可用时不重新接管。只读驱动不得创建、修改角色或尝试采购。
- 需要控制台时调用 `rexyn_cloud_attach_console` 打开内置浏览器原窗口。同一任务只打开一次。页面就绪仍须核验主体。若需本人验证，由本人在可信页面完成，确认后 `rexyn_cloud_task_advance` 重新核对。禁止读取、提交或转发验证码、Cookie、二维码和登录凭据。
- `rexyn_console_takeover` 获取厂商描述符和流程。只按核准范围创建或复用角色、绑定最小策略、创建引导身份并限定换票。保留已有的身份保护。核实信任主体和被允许的角色。临时票据不进入对话、文件、命令参数或应用。禁止给引导身份加业务权限或签发主账号密钥。只用受管身份登记入口 `rexyn_cloud_identity_register`，检查回执和实际换票。不能安全交接机密时交给本人在受管界面完成。
- `rexyn_cloud_grant` 必须核对原身份及所需动作。计费、资源写入和对象访问分别核实。模板中存在的额外权限均须单独批准。只同步实际已绑定的完整策略清单，不补空白、不伪造 `actions`。通过 `rexyn_cloud_grants_sync` 回写并复算缺口，再以云上实际操作的回读为准。禁止因通用拒绝或签名失败直接增权。
- Browser Use 先核实站点、身份、目标、当前框架和控件。一次合并同屏读取，单次定位最多 10 秒。只在确认未发出输入、目标可见且已授权时，才允许交给桌面受控图形操作。遮挡、超时、页面变化、窗口失焦或不确定时停下。每次提交后独立只读回查。不可用的执行通道直接交还，禁止通过桌面之外的程序重放。

## 逐步采购（没有受管交付任务时）

1. 在原会话询问尚未确认的预算、形态与 SSH 方式。形态可为 `k3s-ha`、`k3s-single`、`docker` 或 `linux-bare`。已有机器先按身份、区域、实例 ID 和地址核对归属。使用 `rexyn_cloud_instances` 完整盘点，未知或分页失败不得当作没有机器。探活失败先用 `rexyn_machine_diagnose` 诊断。
2. 使用 `rexyn_cloud_discover` 核对区域、可用区、库存、镜像、网络和密钥。名称由适配器生成，资源备注表达项目、环境与用途，按真实绑定核对重名。外部网络只有经明确指定和核验后可复用。先确认独立网络计划，只对支持该方案的云调用 `rexyn_cloud_network_ensure`。不把集群端口用于单机服务。
3. `rexyn_egress_ip` 用于检查本机出口。仅使用核实的来源，不能把网络放宽到全网。临时改网、回收与接管需独立授权。受管访问按工作台范围用 `rexyn_access_list`、`rexyn_access_open`、`rexyn_access_inspect`、`rexyn_access_release`。不能修改默认 kubeconfig 或把手工转发当成桌面租约。
4. 单独采购的 SSH 选项按本机新建、本机已有、密码、云端生成并下载的顺序说明。只接受当前适配器支持的选择，新建私钥立即交项目保险箱，已有私钥仅使用授权引用。只上传公钥。密码和云端私钥仅经受管通道收纳，禁止输出到聊天或用本机命令替代凭据能力。受管交付已有确定的专用密钥路径，无需重复询问。
5. `rexyn_cloud_quote` 必须带 `workspace.deploymentId` 作为 `project_id`，同一 `identity_id`、环境与最终计费、磁盘、公网、网络、密钥、登录方式。询价失败或只有占位价格均停止。按返回币种、小时成本、计费周期及另计费用报告。使用 `rexyn_cloud_approve` 发起桌面费用审批。不明确、拒绝和超时均不能当作同意。
6. 仅在本次审批通过后用原参数调用 `rexyn_cloud_buy`。核对实例、状态、网络、费用与机器池。部分成功、受理未核实或订单丢失时保留原订单，使用工作台项目及环境编号调用 `rexyn_workspace_orders` 对账，绝不切换控制台再次购买。预算、规格、网络或身份变化重新报价和审批。

## 集群引导

集群版本按以下选项卡选择，脚本实时解析 `latest` 并保留用户指定值。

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
- 选择操作机模式时，制品在本机下载后 SCP 上机并校验 sha256；节点不需要访问 GitHub。镜像链（配置里的默认顺序）：`rancher-mirror.rancher.cn`（官方国内镜像，实测覆盖 v1.20.15 → v1.37.2，路径把 `+` 换成 `-`，install.sh 在 `/k3s/k3s-install.sh`）→ `files.m.daocloud.io`（GitHub release 全版本代理，用于补齐官方源零星缺口）→ 兰州大学/南京大学（**仅 `LatestRelease/`，只能满足最新版**）→ GitHub。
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
- **部署完成后的固定收纳（不能省）**：集群 READY 后，从核验的部署回执读取元数据，敏感内容只用文件导入接口按下面固定分类写入凭据保险箱（`origin=project:<项目id>`），不要写死在代码里的规则引擎：
  | rel_path | kind | 内容 |
  | --- | --- | --- |
  | `credentials/app/kubeconfig` | `credential.k8s.kubeconfig` | `kubeconfig.yaml` 原文（`rexyn_vault_import` 直接导入文件，不要转 JSON） |
  | `credentials/ssh/<项目>_ed25519` | `credential.ssh.private_key` | 私钥（`rexyn_vault_import`，`remove_source=true`） |
  | `credentials/app/nodes.json` | `credential.app.inventory` | 本次实际节点的 name/role/private_ip/public_ip/instance_id，从部署回执取 |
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

- `--cluster-name` 必须传 RexynDesktop 里的项目名，不要用默认 `in-cluster`。
- 安装后通过**直连 SSH** 访问：`ssh -N -L 8443:127.0.0.1:30466 ubuntu@<server1>`，浏览器打开 `http://127.0.0.1:8443`；**不要**用 `kubectl port-forward` 承载 Headlamp 页面（并发流会超时）。

- 镜像必须是 `linux/amd64`：脚本用 `docker pull --platform linux/amd64` 并校验 `Os/Arch`，或直接用 `--image-archive`。
- 通过 `m.daocloud.io/ghcr.io/...` 前缀拉取（国内可达）。
- 清单固定使用 `-in-cluster -enable-dynamic-clusters`（进程模式），但显示的集群名由 `--cluster-name` 指定；**不设** `HEADLAMP_CONFIG_BASE_URL`；kubeconfig 以 ConfigMap 挂到 `/home/headlamp/.config/Headlamp/kubeconfigs/config`；NodePort 30466。
- 访问走 SSH 隧道，不要把 30466 开到公网——Headlamp 绑定的是 cluster-admin。
- **不要用 RexynDesktop 内置浏览器验证 Headlamp**：内置浏览器 UA 含 `Electron/`，Headlamp 会走桌面分支并显示 “No data to be shown”。用用户自己的浏览器（Edge/Chrome）验证，或在隧道里用系统浏览器。

## 完成与回退

- 汇报实际计费、网络范围、SSH 凭据归属、实例与服务状态、受管入口、有效期和未验证项。集群另报版本、就绪节点和 kubeconfig 归属。输出脱敏摘要，不展示凭据内容或私钥路径。
- 用户要回滚整个部署或清理已在外部释放的资源时，先用 `rexyn_workspace_list` 取得同一范围的部署来源、项目、环境三项编号。用 `rexyn_retirement_plan` 传 `deployment_id`、`project_id`、`environment_id`。默认 `mode=reconcile` 只核对云端。用户明确要求释放仍在的专用云资源时才申请 `mode=destroy`，列出不可逆影响、共享引用和数据保留。审批入口为侧栏「部署项目 → … → 退役与回收」。
- 只用 `rexyn_retirement_status` 读取同一任务。等待本人的桌面确认。未决动作先核对回执，禁止再次提交销毁、改走终端、裸接口或网页绕过审批。回执为 `complete` 后才可说明已核销的范围，提示保留项和账单核对，用户另行决定是否删除登记或会话。
- 部署回收不得触发云账号接管回退，不能按名称猜测归属或移除共享权限。只有用户单独明确要求撤销某一云身份的接管，并核实对应云端清理完成后，才可按身份回退流程使用 `rexyn_cloud_rollback`。任何残留或结果不明都先对账，禁止重复删除或编辑底层文件。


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

### 中途退役与定向授权

- 新购必须提供已经确认的顶层 `region` 和 `compute.zone`。拒绝或需要对账时只读任务、原订单、调用方、回执与工具给出的 `job.diagnosis`。不读取产品日志、数据库、程序文件、令牌或私钥，不通过反编译、查二进制或截图代替实际回执。
- `grant_advice.deniedAction` 是本次需要核实的动作。`remainingCandidates` 只是未完成步骤的待核实候选，不授予任何权限。已记录但仍拒绝时，核查主体与资源条件。按目标角色、地域、资源条件和完整动作集一次展示，通配资源单独标明。无权扩大授权、自动替换动作或扩大资源。只读身份验证不是策略变更。优先通过原登录页完成本人验证，只允许原窗口重新核对，不得循环接管。权限写入后重新核对实际内容和换票。
- `purchase_declined` 表示云端明确拒绝，不能复用审批或要求为普通购买开通特殊资格。`purchase_unknown` 只读核实受理结果。未见账单不宣称未扣款。用户决定退役后停止交付续跑。只提交一次计划并读回 `canPause`、`canApprove` 与清单。不可批准时说明原因和下一步，不要求在聊天中确认、不切换模式反复提交。审批在侧栏该项目的按钮中进行，完成以退役回执为准。
