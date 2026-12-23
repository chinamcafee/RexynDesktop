---
name: rexyn-compute-provision
description: "Provision flexible cloud compute for a RexynOps DeploymentProject: HA K3s, single-node K3s, Linux hosts with Docker, or bare Linux hosts. Use when the user asks to add compute resources through the provider API or logged-in cloud console. A project may combine and repeatedly add any of these resource kinds. Use the active cloud adapter for commands, credentials, pricing, and console workflows."
---

# RexynOps 计算资源开通与集群引导

在用户已授权为指定 DeploymentProject 采购按量付费资源后使用本技能。受管模板也可在采购前生成待审批计划。若还没有项目，先用 `rexyn-project-create`。

**控制台复用内置浏览器**：已签署的退役清理与委托自动恢复由 RexynDesktop 自动在右侧「浏览器」面板（内置浏览器分区登录态）打开并操作受控标签，不另开独立窗口；当前任务不是票据会话时会自动切到该会话，原会话标签仍在时直接复用，**不要让用户点「打开原会话」或重新登录**。RexynOps 视图右上角有与新建任务一致的右侧面板开关，必要时可直接展开同一浏览器面板查看。只有本人登录/MFA/验证码、真实身份冲突、云端明确拒绝或扩权才需要用户。

**自动化目标：用户只回答绝对必要的问题并完成授权，其余不介入。** 已选择模板时保持同一会话。除费用/范围审批、本人登录/MFA/验证码、明确不可逆选择缺失和真实身份冲突外，不要求用户确认查看、手工操作控制台或代填；技术性错误、页面证据不足、权限缺口、存储与仓库初始化阻塞一律先由桌面自动处理，或由会话用 Browser Use + Computer Use + 随包云 CLI/SDK + Bridge 自愈。

## 最高原则：自主迭代推进，不被流程节点卡停

流程校验、`nextAction` 投影（`wait_console` / `review_authority` / `check_page` / `verify_*` 等）和单次拒绝只是安全边界提示，不是结束任务或转人工的默认理由。**除绝对阻塞外不得停止推进**：绝对阻塞仅指网络完全不可用、用户明确不授权/拒绝费用或范围、本人登录/MFA/验证码、真实账号或操作人身份冲突、云端明确拒绝且需要扩权、不可逆销毁决定。其它一切“非必要用户介入”的问题都要由你与 RexynDesktop 自主迭代解决。

遇到流程停住、状态不符合预期、回执不完整、页面证据缺失或校验拒绝时，按以下循环继续（每轮保留原交付/授权 id、version、digest，不另开分支、不重放写入）：
1. 先读取最新 `rexyn_delivery_status`（带原 `id`、`version`，有 `authority` 时带 `authority_version`）和原任务版本变化，确认是自动推进中、瞬时证据缺口还是需要你介入；
2. 用只读事实定位根因：随包云 CLI/SDK 只读查询真实资源/策略/角色/绑定、右侧内置浏览器原标签只读检查（Browser Use，不可达切 Computer Use）、必要的只读任务回执/时间线；禁止把猜测当事实；
3. 对可安全自愈的缺口立即行动：`rexyn_cloud_grant` 取 `console_policy` 后由你用 Browser Use/Computer Use 一次性创建并绑定该策略、`rexyn_cloud_grants_sync` 写回、`rexyn_delivery_resume` 续跑、重新预检或恢复读取；不要等待桌面自动点击，不要分多次补权；可重复但有界，不能因一次失败就停下；
4. `submission_unknown` 绝不重放写入：等待并触发桌面自动只读对账；桌面会自动区分“写入其实成功（收编策略进入下一步）”与“确认不存在（在已签范围重试创建）”，你同时只读核对云端实际状态并继续推进；`inventory_incomplete` 等页面证据问题由桌面自动重试，不要转人工查看；
5. 只有确认落入上述绝对阻塞项时才询问用户；提问前先说明已经尝试的自愈步骤与真实证据。**禁止只回复“等待操作员/流程卡住/需要用户查看”或因为状态=attention/review 就结束当前任务。**

## 会话连续性

若从 Vibe 项目创建会话进入，**留在同一个 Vibe 对话**里继续。不要要求用户切到 RexynOps 标签页。项目 id 与 provider 沿用会话中已确定的值；RexynOps 只是可选监控视图。

## 受管交付分支

模板或工作台请求受管交付时，本节优先。先使用 `rexyn_delivery_preflight` 核对版本、镜像、仓库清单与原资源。已有安装、未完成订单、可见性未知和确认缺失四种情况不得混用。保留旧记录，禁止用 Shell 查找密钥、手工加载 ssh-agent 或重建副本。使用 `rexyn_delivery_start` 的工作台项目与环境编号。默认 `mode=all`，仅明确选了独立阶段才用 install、initialize 或 access。受管新购只传本人签署的 requirements_id。计费方式、时长、单价预算、云身份、地域、可用区和 SSH 由桌面采集，勿重复询问或再传计算参数。

同一任务处理网络、采购、主机信任、存储权限与私有桶、仓库配置和受管访问。调用 `rexyn_delivery_status`，传原交付的 id、version。出现 `grant_permission` 或 `*_authorization` 时，不要等桌面自动点击：立即调用 `rexyn_cloud_grant(delivery_id, identity_id, vendor_id)` 获取 `console_policy` 与 `workflow`，由你在当前会话用 `$control-browser`（Browser Use）在右侧内置浏览器创建并绑定那唯一一份策略一次，再用 `rexyn_cloud_grants_sync`（带已领取任务）和 `rexyn_delivery_resume` 续跑。交付版本与权限版本可能分别变化。

**必须区分的两类权限缺口**：
- **恢复型/一次性权限缺口（network / keypair / purchase）**：`rexyn_cloud_grant` 返回的 `console_policy` 是内核按已签审批构造的单份受限策略（`name`、`document`、`role`、`until`、`actions`，带到期时间与来源 IP 条件），已一次性覆盖本次交付剩余的全部已批准动作（网络、密钥对、购机等）。用 `$control-browser` 在同一右侧标签打开控制台，**只创建并绑定这一份策略一次**；同名策略已存在且已绑定就直接复用，不要解绑、删除或逐个动作重建。Browser Use 定位失败/被遮挡时切 Computer Use 完成同一动作。完成后 `rexyn_agent_task_claim` → `rexyn_cloud_grants_sync`（带任务 id/version）→ `rexyn_delivery_resume`，由原步骤在云端实际调用作为独立回读。桌面不再自动驱动网页，会话停止时浏览器操作同步停止。
- **存储阶段权限缺口（如 `storage_grant_authorization`、`storage_bucket_authorization`、`storage_runtime_authorization`，或 `nextAction.kind=grant_permission`）**：不要停在 review/diagnose 等用户；立刻用 `delivery_id`、`identity_id`、`vendor_id` 调用 `rexyn_cloud_grant`，取 `console_policy`、`workflow`、`providerPlan`。`console_policy` 已覆盖存储准备所需的 CAM 校验/角色与策略创建绑定及实例角色挂载（`cam:GetRole/ListAttachedRolePolicies/ListPolicies/GetPolicy/CreatePolicy/AttachRolePolicy/CreateRole`、`cvm:ModifyInstancesAttribute`）；用 Browser Use（失败切 Computer Use）在右侧内置浏览器只创建并绑定这一份策略一次，`grants_sync` 写回后 `resume`，原步骤会自动创建专用桶管理/数据面策略与运行角色并继续建桶。不要手工拆分创建这些对象或被旧 workflow 文案带偏。

- `wait_console` 仅用于旧版受管复核/收尾票据的等待；新交付的权限缺口（`grant_permission`/`*_authorization`）不会停在 `wait_console`，而是由你在会话按 `console_policy` 用 Browser Use/Computer Use 一次性创建并绑定策略，再同步并 resume。权限缺口不得拆成多次补权，不得解绑/删除已有策略。
- `focus_console` 仅在桌面自动恢复窗口并切回受管标签仍失败后按原因提示一次切回，按原编号等待，不发起切回确认问答。`open_console` 表示原页确实不可用，在原任务重新核对。`wait_page` 等待原页加载，`check_page` 仅在自动重排超限后核对页面超时。后台仅允许原受管标签被动读取，切回前台后重新核验再输入。
- `verify_account`、`verify_operator`、`verify_role`、`check_permission` 分别核对所属账号、网页登录人、目标角色与读取权限。指定身份先用 SDK 查角色和直接关联。受管网页按页面元素核验账号和操作人。不得用角色详情代替登录人，禁止提取 Cookie、令牌或验证码。证据冲突时停止，不重复要求登录或扩大授权。
- `verify_identity` 由当前会话的“确认登录”提问框持续等待本人操作，不要结束任务或另发重复问题。本人选择已完成只触发原任务状态复查，登录以桌面核验为准。暂缓或取消时停止跟进，不代签、不延长授权。只有 `approve_authority` 才提示本人在原部署核对权限清单。费用另审。
- `verify_challenge`：受管控制台出现图形验证码、滑块或短信二次验证（不是登录页）。先对 `nextAction.agentTaskId/agentTaskVersion` 调 `rexyn_agent_task_claim`，再用任务允许的 Browser Use（拿不到控件时切 Computer Use）在原会话右侧同一标签完成——图形码/滑块先截图/取图识别再回填（次数预算由任务 maxAttempts 计数，超出即交还用户）；短信验证由你点「发送验证码」，再用 AskUserQuestion 只向用户索取收到的 6 位数字验证码并回填提交，验证码不在对话、总结或文件里回显。完成后按 requiredEvidence 调 `rexyn_agent_task_report` 回报 page_cleared；页面通过后桌面自动观察到并独立复验继续原任务，不要转交用户手工点控制台，也不要重开标签或要求重新登录。
- `review_authority` 或 `diagnose_permission` 显示本次具体原因。先按上面的恢复/非恢复分流：遇到 `grant_permission` / `*_authorization` 立即 `rexyn_cloud_grant` 取 `console_policy` 并由你在右侧内置浏览器用 `$control-browser`/Computer Use 一次性创建并绑定唯一策略，再 `grants_sync`/`resume`；桌面不再自动点击网页。即便投影为 review/attention 或状态数轮不变，也按“最高原则”先做只读事实核对并尝试受支持的自愈入口，不得只发等待语或转交用户。只有确认为绝对阻塞或需要扩权/真实冲突时才停下询问。
- 没有受管权限任务时，独立的增量授权通过 `rexyn_cloud_grant` 提交原身份范围建议。手工隧道与旧服务标签不能作为交付成功证据。

## 非恢复型缺口的会话自动处置（Browser Use + Computer Use + CLI/SDK + Bridge）

1. `rexyn_delivery_status` 返回 `nextAction.kind=grant_permission` 或非恢复型 `*_authorization` 时，调用 `rexyn_cloud_grant`（`vendor_id`、`identity_id`、`delivery_id`）。工具会返回 `grant_advice`、`providerPlan`、`workflow` 并打开受管控制台；若 `console.state` 为 `queued/claimed/inspecting`，用原任务等待到 `reviewed`，不要重开页面或并行操作。
2. 恢复任务上下文后，用 `$control-browser`（Browser Use）接管右侧同一标签页；DOM 定位不到、被遮挡或不可交互时，在 `rules` 允许下切 Computer Use 完成**同一动作**。只读核对也可用随包云 CLI/SDK（通过 `rexyn_cloud_tools`/受管调用）确认云端事实，禁止使用系统另装 CLI、私钥文件或其它身份。
3. 严格按 `providerPlan` 与 `workflow` 补齐：存储步骤按计划创建/复用私有桶、部署角色管理策略、专用实例运行角色与数据面策略、绑定实例角色；使用角色/策略文档逐项核对名称、内容与状态，不新增通配权限、不扩大地域/桶/前缀、不改无关角色。一般权限缺口只补 `deniedAction` 对应的最小动作/资源条件；需要本人登录/MFA/短信验证码时等待提问框，不猜测验证码或 Cookie。
4. 控制台写入成功后独立回读策略、角色、桶、实例绑定；调用 `rexyn_cloud_grants_sync` 带 `agent_task_id/agent_task_version` 回报实际绑定候选（自定义策略必须带真实 actions；不直接改权威账本）。立即用原任务最新 `id/version/digest` 调 `rexyn_delivery_resume`，Bridge 会从原步骤在云端重新验证、成功后晋升授权并继续仓库/blob/发布/受管访问。storage 缺口可能逐项暴露，多轮出现时继续同一自动闭环，不因反复阻断就交给用户。
5. 只有云端明确拒绝、身份/账号冲突、权限范围需要超出已签计划，或登录/验证/MFA 必须本人完成时才询问用户；不要把技术性失败、编辑器校验、超时、页面结构调整或可自动重试的资源创建交给用户处理。

## 完整交付的专用存储授权

只在同一条交付中使用已批准的范围。按 `providerPlan.storage` 核对账号、地域、桶、前缀、部署角色、运行角色和实例。先核对真实权限；提供商拒绝时按上面的非恢复型自动处置在原受管控制台处理那一步，不要停给用户。只使用返回的管理策略、运行策略和信任文档，按名称查重并逐项核对内容。禁止给引导用户加业务权、创建永久业务密钥、覆盖实例已有其它角色或修改不在批准范围的网络。已变更时回读结果并在本次任务复验。控制台登录、MFA 与云端明确拒绝才由本人处理。

## 原任务的云执行与控制台交接

- 只使用当前安装包的受管能力（Bridge 工具、随包签名云 CLI/SDK、受管控制台与本地运维脚本）。`rexyn_cloud_tools` 自检不代表在线身份有效。工具声明、API 实际权限、桌面登录和预算分别核对。不要用系统另装的 CLI、云厂商配置文件或另一个身份替代受管执行路径；Bash 只用于本机/SSH 运维、制品预检和只读诊断。
- 新购从原需求回执生成提案。先审网络范围再审批价格。报价过期、工具不可用、操作未核实或订单待对账时只按原任务的下一步执行。
- 受管授权以原任务的 `nextAction` 为准。自动核验不计入人工待办，收尾期间不再提示原交付的前向操作。
- 权限缺口由会话自己驱动浏览器处理：按 `console_policy` 一次性创建并绑定唯一策略（Browser Use 优先，DOM 不可达/遮挡/失败切 Computer Use），随后 `grants_sync` 与 `resume`。禁止把同一缺口拆成多次补权、解绑/删除已有策略、等待桌面自动点击网页。禁止并行提权重放、读取 Cookie、代填本人密码登录/MFA/扫码验证或绕过审批写入；受管控制台的图形码/滑块/短信二次验证按 `verify_challenge` 用 Browser Use/Computer Use 处理，短信码仅向用户索取后回填。会话停止时你的工具回合随之中止，浏览器操作同步停止。
- 凭据与纳管写入门禁：rexyn_vault_import / rexyn_vault_record / rexyn_cloud_adopt 在非桌面路径必须先 rexyn_agent_task_request（凭据传 kind=vault_store、origin 相同；纳管传 kind=instance_adopt、vendor_id、identity_id、region）→ rexyn_agent_task_claim → 调原工具时带 agent_task_id/agent_task_version；凭据内容不回显、不写日志或文件。rexyn_capture_screen 的临时截图会自动过期删除，不要复制到对话或长期目录。
- 查看凭据、订单或授权只走只读路径。仅在独立流程中，确认策略已生效后仅同步实际授权，再用 `rexyn_delivery_status` 获取最新版本和摘要，在原会话 `rexyn_delivery_resume`。控制台打开不代表授权完成，以原主体 SDK 再次核验为准。历史任务完成但 `liveAccess=false` 时，在原安装上启动独立访问阶段，不购买新机。


### 同一任务的实际执行顺序

1. 项目创建之前，先读 `rexyn_workspace_list`、`rexyn_delivery_preflight`、`rexyn_cloud_vendors`。按返回的 `cloudTools` 检查当前应用的交付能力。已有项目用工作台两个编号再做一次预检。不要把只有盘点能力的厂商当成可全自动采购。缺完整性证明时在「账号与设备 → 云账号」核对安装包，不改用 PATH、别的厂商或私有配置。
2. `follow_job` 只跟踪 `latest.id`，`review_original` 按原任务处理，`reconcile_order`、`review_orphan`、`verify_machine` 和 `verify_installation` 须查清旧记录。已有机器或已有安装不能再传 `compute`。`select_target` 只问一次目标。`plan_new` 时合并询问尚缺的项目、环境、云、地域、可用区和预算，沿用已选模板。确认来源和身份环境相符。
3. 在原会话用 `rexyn_cloud_identities` 核对当前云、环境与绑定。`identity_required` 先核对现有身份，必要时经本人授权用 `rexyn_console_takeover` 接管，验证后继续。`identity_inventory_unavailable` 先恢复原清单，禁止重建。新建项目由 RexynProjectCreate(collect_compute=true) 在落盘前展示结构化需求卡。已建空环境走 rexyn_delivery_intake，收到 waiting 后只传同一 id 等待。计费、期限、预算、SSH 均无默认选择，本机已有密钥仅列出可用公钥指纹。取消或过期停止。确认后引用 requirements_id，禁止提交覆盖字段。
4. 主机、存储权限和专用私有桶、清单配置和验证、发布与受管访问由 Bridge 连续推进。`rexyn_delivery_status` 接受原任务 id，长轮询期间无需另发聊天。`console.state` 为 `queued/claimed/inspecting` 时先等原任务；`reviewed` 后立即按「非恢复型缺口」用 Browser Use/Computer Use/CLI/SDK 执行已批准工作流，完成后同步并 resume。原身份未复验前不能宣布授权成功。`outcome_unknown` 时先只读核对，禁止补点、重建或换入口。云端明确拒绝才停止。
5. 交接返回 panel_unavailable 或历史 operator_required 时才提示原会话「打开控制台」；window_inactive/tab_inactive 先由桌面自动恢复窗口并切回受管标签，仍失败才提示一次切回。仅 login_required 表示已显示登录页。未见页面不得请求确认已验证。只按 `job.state`、`job.facts`、`job.proof` 汇报。比价显示可选、核实、排除及时间、单位。完整交付要求 `complete`、主机与制品源登记、SSH 复验、全部清单和内容验证、只读凭据验证、发布、有效访问租约和本机端口。访问已过期时明确区分历史验证，按需在原安装上选择 `mode=access`。不手建转发、不读取私钥、不代人审核。不把 CLI 准备记录当云端写入凭证。

## 云身份接管和增权

- 所有入口来自当前注册表和 `rexyn_cloud_vendors` 的能力清单。使用 `rexyn_cloud_identities` 和 `rexyn_cloud_use_identity` 核对身份、环境、角色、权限和区域。多身份明确选定。已有授权可用时不重新接管。只读驱动不得创建、修改角色或尝试采购。
- 仅在独立接管时调用 `rexyn_cloud_attach_console` 打开内置浏览器原窗口。同一任务只打开一次。页面就绪仍须核验主体。若需本人验证，由本人在可信页面完成，仅用该工具返回的 `ct-` 编号调用 `rexyn_cloud_task_advance` 重新核对。禁止读取、提交或转发验证码、Cookie、二维码和登录凭据。
- `rexyn_console_takeover` 获取厂商描述符和流程。只按核准范围创建或复用角色、绑定最小策略、创建引导身份并限定换票。保留已有的身份保护。核实信任主体和被允许的角色。临时票据不进入对话、文件、命令参数或应用。禁止给引导身份加业务权限或签发主账号密钥。只用受管身份登记入口 `rexyn_cloud_identity_register`，检查回执和实际换票。不能安全交接机密时交给本人在受管界面完成。
- 独立流程的 `rexyn_cloud_grant` 必须核对原身份及所需动作。计费、资源写入和对象访问分别核实。模板中存在的额外权限均须单独批准。只同步实际已绑定的完整策略清单，不补空白、不伪造 `actions`。通过 `rexyn_cloud_grants_sync` 回写并复算缺口，再以云上实际操作的回读为准。禁止因通用拒绝或签名失败直接增权。
- Browser Use 先核实站点、身份、目标、当前框架和控件。一次合并同屏读取，单次定位最多 10 秒。Browser Use 定位失败、遮挡、超时、页面变化或控件不可交互时，在已批准站点/页面内按规则切 Computer Use（优先页面级/受管图形通道）重试同一动作，不要直接转给用户。提交前确认未发出输入；每次提交后独立只读回查。`submission_unknown` 不得重放写入，但必须继续做有界只读对账并核对云端实际结果，不得停在等待界面；不可用通道不绕过受管边界。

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

## 原任务临时授权

受管交付缺权时，通过原任务「grant_permission」调用 `rexyn_cloud_grant(delivery_id)` 获取一次性 `console_policy`，由会话用 Browser Use / Computer Use 在内置浏览器创建并绑定一次后同步、续跑。退役的删除动作被云拒绝时，`nextAction` 投影为 `class=agent_task` 的 `console_release`：先 `rexyn_agent_task_claim` 领取任务，用 `$control-browser`（Browser Use，控件不可达或被遮挡时同标签切 Computer Use）在右侧内置浏览器按清单逆序直接删除任务列出的精确资源（安全组→子网→私有网络等，一次覆盖全部剩余 release 目标），再 `rexyn_agent_task_report` 并轮询 `rexyn_retirement_status` 由内核只读回读验收；控制台无法直接删除时再调 `rexyn_cloud_grant(retirement_id, vendor_id, identity_id, project_id, environment_id, deployment_id)` 获取一次性 `console_policy`，创建绑定一次后 `rexyn_cloud_grants_sync`，再轮询退役状态由内核 SDK 释放。禁止拆成多份策略、解绑/删除已有策略、切换身份、修改清单或删除清单外资源；模型不得自造/放宽策略、代签或重放已发出的写入；只有本人登录、MFA、验证码、明确拒绝和真实身份冲突才交回用户。


### 以受管任务的下一动作为准

- 预检、交付、退役和权限面板返回 `nextAction`。`actor=desktop` 表示桌面正在执行/自动重试，使用原任务 `id` 和 `version` 查询，默认等待 18 秒，不转人工；等待期间仍需追踪版本/回执变化，不能把一次等待当成任务结束。`grant_permission`/非恢复型 `*_authorization` 立即走 `rexyn_cloud_grant(delivery_id)` 自动补齐再 resume。`actor=operator` 仅用于绝对阻塞（本人登录/验证、费用/权限审批、真实身份冲突、退役签核、云端明确拒绝且需扩权）；看到该投影时先按最高原则确认是否真的属于这些情形，可自动对账/自愈的不得转人工。无须在聊天中重复确认，不能用截图或应答代签。
- `follow_retirement` 立即转到 `rexyn_retirement_status`，使用退役的 `taskId` 和 `version`。申请回收专用资源后禁止续跑采购。`reconcile_order` 仅用 `rexyn_order_reconcile` 核对原单一次；无新增证据就保留原任务，禁止反复提交续跑。`verify_release` 由用户核准回查，不重复释放。
- `review_egress` 和 `verify_egress` 只在原桌面核对精确 SSH 来源。禁止代填出口、放宽网段和改其它规则。`grant_permission`/`*_authorization` 用 `rexyn_cloud_grant(delivery_id)` 取 `console_policy`（覆盖剩余全部缺口的一份策略），由你用 `$control-browser`/Computer Use 在右侧内置浏览器创建并绑定一次，再 claim→`rexyn_cloud_grants_sync`→`rexyn_delivery_resume`；桌面不再自动点击网页，只有真实冲突/拒绝/扩权才交本人。
- `terminal=true` 读取回执和保留项。局部回收、申请已提交、权限到期都不能视为全部核销。部署登记和会话保留方式由本人另行选择，保留调试资料。

## 自主模式闭合会话（v1.3 K09）

- 同一会话内从原始模板完成预检、来源卡（明确独立/已有 kkRepo/兼容服务/暂挂）、需求卡、采购模拟、建群、发布与受管访问，不另开新会话重试、不重复下单、不用旧版人工脚本旁路。
- 仅真正必要决定（费用/范围审批、本人登录/MFA、真实身份冲突、不可逆销毁）进入唯一人工卡；技术性中断/权限缺口由同一会话自动诊断、原任务续办、受限任务领取与独立回读恢复。
- 收尾必须产出服务、访问、费用、授权和退出回执及独立回读摘要；模型自述完成、代理本人签署或聊天删除均不能替代证据或绕过资源回收。全链日志与截图脱敏，不回显凭据、令牌、验证码或本机敏感路径。
