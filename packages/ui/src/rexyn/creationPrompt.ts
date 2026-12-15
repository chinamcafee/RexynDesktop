import { buildSkillMentionMarkdown } from "@/mentions/mentionMarkdown.js";
import type { ComposerMentionPrefill } from "@/store/zcodeSessionStoreTypes.js";

const REXYN_PROJECT_CREATE_SKILL = "rexyn-project-create";
const REXYN_COMPUTE_PROVISION_SKILL = "rexyn-compute-provision";

/**
 * 每条 Rexyn 会话开场都先注入这段约定。
 *
 * 八件事都是真实踩过的坑，写在这里而不是散落在各条提示词里：
 *   1. 运行时系统提示是英文，模型会把“过程叙述/思考摘要”也写成英文，用户只看得懂中文；
 *   2. 缺云权限时模型会先读仓库、翻历史会话、核对工具清单，把登录这件唯一的硬前置
 *      拖到最后——而登录只能由人做，越早打开控制台越省时间；
 *   3. 授权必须是一次有选项的对话：页面开在右侧浏览器面板，用户点选后结果直接回到模型，
 *      而不是靠一句“登录好了”猜；
 *   4. 登录完成后模型容易把后续操作退回给用户（“请你去创建密钥”），但浏览器就在手边；
 *      必须用 Browser Use 接管同一个标签页，只有 MFA/验证码这类必须人做的步骤才打断；
 *   5. 禁止创建主账号 API 密钥；模型看到风险弹窗会顺手勾选并创建主账号密钥，
 *      必须强制走子账号，只有绝对权限受限且用户明确同意才允许主账号；
 *   6. 遇到图片/滑块人机验证时模型会立刻交给人；截图其实能回到模型上下文，先自己试两次；
 *      页面合成器偶发卡住时截图会超时，DOM 取图（canvas/背景图）比反复截图可靠；
 *   7. L2 审批要求“审批人 ≠ 创建人”，而计划是 Agent 创建的，于是把用户赶去另一个页面；
 *      正确做法是 Agent 提交、桌面弹窗由人批准，既不跳页也不是自己批自己；
 *   8. 工具没连上时模型会去文件系统里找“工具是不是存在”，产出大量无效步骤。
 *
 * 约定必须放在正文最前面：模型对开场第一段的遵循度最高，埋在末尾会被忽略。
 * K3s 创建与 kkRepo 部署引用同一份，不允许各自复制一版。
 */
export const REXYN_CONVERSATION_RULES = `【对话约定】
- 全程简体中文：你的每一段说明、思考摘要、进度汇报、报错解释都用中文；工具名、命令、代码、云产品名、URL 保持原文。不要因为系统提示是英文就改用英文。
- 不可逆选择不许默认：资源命名、可用区、CIDR、购买规格这类一旦创建就长期可见的决定，AskUserQuestion 没收到回答就**停下等**，不要自行取默认值继续建资源（2026-12-09 实测出现过）。
- 网络资源只复用「本项目自己建的」或我明确指定的：复用前先确认它属于当前项目；不确定时先确认范围，由交付任务或相应的网络适配器新建（子网名/安全组名留空会按 <name>-subnet / <name>-sg 生成）。禁止把别的项目/历史遗留的安全组当成"绕开报错"的手段。
- 网页操作优先 Browser Use。受管任务只有在确认未发送、界面与主体均一致时，才允许内置控制台交给 Computer Use 完成已批准的只读导航。遮挡、超时、提交不明或页面变化时停止输入并回读。
- 不允许绕开：遇到 UI 保存不生效、权限不足、参数报错，先如实报告并解决根因（补动作、改用文本框输入、修正参数）；不得用其它资源、跳过步骤或"临时降级"绕过去。只有我明确说"可以复用 X"时才允许复用外部资源。
- 身份登记只走工具：接管完成后调 rexyn_cloud_identity_register（vendor_id + name + 密钥 + role_ref + grants），不要在 shell 里猜 /identities、/credentials 的字段，也不要手写 vendor.json / 身份文件。
- 收尾口径：接管/部署的能力清单按两段写——「已就绪」（现在能用）与「按需再补」（报价、下单、扩容时我再补）。可补的能力不要写成「不可用」；identity_id、证数接口、字段名这类实现细节不写进给用户的结论。
- 回退前独立确认范围和影响，核对云上撤销结果后只用 rexyn_cloud_rollback 清理原身份。保留未决记录，禁止直接改文件或删除厂商的整套凭据。
- 云侧异步操作未确认时保留原记录，先核对实际状态，避免重复提交。
- MFA 二维码：先确认弹窗在页面可见，再让我在右侧浏览器面板扫码，不要复制到会话。本人验证没有明确通过时，拒绝、取消、未作答或超时都必须停止该动作，保留当前任务等待处理。不得通过换账号、临时增权、改走 API 等路径代替本人确认。
- 操作被拒绝时先核对云厂商、身份、凭据、地域、参数、能力和已有副作用。确认缺少权限后，在原会话用 rexyn_cloud_grant 提交最小范围建议，经批准后由控制台补齐，再调 rexyn_cloud_grants_sync 回写。
- 先权限、后调研：这条链路只依赖工具返回。缺云权限时第一件事是把控制台打开给我，不要先读仓库、列目录、翻历史会话或核对工具清单；这些前置工作在我登录之前一律不做。
- 需要本人登录时调用 rexyn_cloud_attach_console，一次只打开原控制台。页面就绪仍需核实主体。等待本人在可信窗口完成验证后调用 rexyn_cloud_task_advance 请求复核。受管控件由桌面独占时只用 rexyn_delivery_status 等待交还。
- **一次只对一朵云**：本次要接管哪朵云以提示词里的 vendor_id 为准（没有就问我），标题、控制台域名、策略名、角色叫法都必须跟着这一朵走。不要把其它云的控制台域名、策略名或产品名当成本次的例子——那是串云，会直接做错对象。
- 登录后由你接管浏览器：授权确认后，立刻加载并使用 $control-browser（Browser Use）接管右侧同一个标签页，继续完成后续的点击、填写、读取；不要让我自己去控制台点菜单。只有 MFA、短信/邮箱验证码、主账号密码、扫码登录这类必须由人完成的环节，才用 AskUserQuestion 请我完成这一步，我完成后你继续。密钥只用于 rexyn_cloud_save_key，禁止在对话、思考摘要、总结或文件里回显 SecretKey。
- 本人验证须由我在原页面完成，登录和发码、填写、提交都不交由会话执行。禁止将验证码、二维码、Cookie 或密钥发到对话。
- 子身份只使用当前适配器返回的流程、入口和词汇。只建立角色和临时票据，引导身份仅用于换票。禁止创建主账号密钥、放宽已有安全设置或为只读云添加写权限。换票后必须核对实际主体和授权。
- 逐步采购的审批（仅在没有提交受管交付任务时适用）：报价后不要把审批推给我去别的页面，也不要用 AskUserQuestion 问“怎么审批”。直接调 rexyn_cloud_approve——RexynDesktop 会在当前会话之上弹出审批卡片，我在卡片上点「批准并购买」或「拒绝」。工具会先等 20 秒；返回 PENDING 就用 rexyn_cloud_approval_status（wait_seconds=20）继续等，**不要重复提交审批，也不要重新报价**；多次仍是 PENDING 就提醒我点弹窗后停下。批准后立刻 rexyn_cloud_buy；被拒绝就停下来问我要改什么，不要重试购买，也不要伪造审批。报价金额仍要先读给我听。可用区、可售机型、镜像用 API 查（quote / instances），不要把购买页当查询工具。需要浏览器兜底下单时用 quote 返回的 purchase_url，不要自己拼购买地址（各云购买页路径不同，猜错就是 404）。
- 依赖阻塞时调用 rexyn_project_providers 查看候选。由我选择提供方后用 rexyn_project_bind_dependency 绑定并重试原计划。缺少制品源时经我确认后用 kkRepo 模板完成受管交付，核对自动发布的服务回执，不自行标记 ready。
- 本机内置工具缺失或未连接时，核对受管 Bridge 状态和已启用的工具，说明缺口。不得读取令牌、手工编辑数据或使用开发目录补写项目。已提交的操作先核对原回执，禁止重复购买。
- 部署项目使用 RexynProjectCreate 建立同一条侧栏和工作台关联。确认返回的 workspace.deploymentId、workspace.projectId、workspace.environmentId。回执缺失时先调用 rexyn_workspace_list 核对。只有旧记录时先提示待接入和需要核对的范围，不要按名称自动接管。
- 项目采购的 project_id 使用 deploymentId。传明示的 identity_id、environment、网络、密钥与登录配置，按最终报价提交审批。工作台目录、订单核对、依赖和访问使用对应的 projectId 与 environmentId。遇到 purchase_unknown 或登记未完成时，先用 rexyn_workspace_orders 查回执并核对云实例，不重下单。
- 登录失败或超时时，先用 rexyn_machine_diagnose 做只读诊断。需要临时入站时由受管桌面展示预览、操作员审批、独立执行器核销。禁止扩大授权或用重建绕开问题。短时复测通过不代表已有持续的部署通路。`;

/**
 * 任何 Rexyn 会话开场都必须带这份约定。
 *
 * 动作按钮（接管云、接入机器、盘点…）过去只把一句提示词交给 Agent，没带约定，
 * 于是同一个验证码在"项目创建"会话里会自己过，在"接管云"会话里直接问人。
 * 统一在这里补，已经带约定的不要重复。
 */
export function withRexynConversationRules(prompt: string): string {
  if (prompt.trimStart().startsWith("【对话约定】")) return prompt;
  return `${REXYN_CONVERSATION_RULES}\n\n${prompt}`;
}

export const REXYN_PROJECT_CREATE_VIBE_MARKDOWN = buildSkillMentionMarkdown(
  REXYN_PROJECT_CREATE_SKILL,
);
const REXYN_COMPUTE_PROVISION_MARKDOWN = buildSkillMentionMarkdown(REXYN_COMPUTE_PROVISION_SKILL);
export const REXYN_PROJECT_CREATE_VIBE_SKILL_MENTIONS = [
  REXYN_PROJECT_CREATE_SKILL,
  REXYN_COMPUTE_PROVISION_SKILL,
  "control-browser",
  "human-verification",
];

export const REXYN_PROJECT_CREATE_VIBE_PROMPT = `${REXYN_CONVERSATION_RULES}

${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} **通用底层规则：云资源命名与备注（所有云厂商、所有资源类型、所有场景默认生效）**
- 项目名只允许英文、数字、'_'、'-'；不合规直接拒绝创建，不放行到任何云 API。
- 云资源名称与标签按适配器返回的方案和已确定的项目、环境生成。禁止自行改名或套用其他场景的资源。
- 云表单有“简介/备注/描述”字段时必须填写，内容为“RexynOps managed <类型> for project <项目> (<环境>) - <用途>”，用途要具体（如 K3s control plane and NodePort traffic），不得留空或写占位词。

建项只调用 RexynProjectCreate 一次。创建后核对工作台环境与部署来源。部署完成时核对保险箱登记，只报告凭据归属与安全引用，不读取或复述密钥。

请按技能文档执行：先用选项卡片问清项目类型（部署项目 standard / 本地 Demo scratch）；若选部署项目，再问模板（K3s 集群 / kkRepo 制品源 / 空白）。然后问应用名、环境与计算资源来源，创建项目元数据；需要计算资源时在同一会话里按技能的步骤继续。具体流程以技能为准，这里不重复。`;
/**
 * 菜单里已经选过模板时用的提示词。
 *
 * 模板是"新建部署项目"的第二步，选择本身就是一个事实；如果提示词再问一遍
 * 类型与模板，用户会觉得刚才点的没生效。所以这里把选择写成"已确定"。
 */
export function rexynProjectCreatePrompt(template: "k3s" | "blank"): string {
  const chosen =
    template === "k3s" ? "K3s 集群（template=k3s）" : "空白（template=blank，形态由评估器决定）";
  return `${REXYN_PROJECT_CREATE_VIBE_PROMPT}

【已由界面确定，不要再问】项目类型 = 部署项目（standard），模板 = ${chosen}。现在只问应用名与目标环境（dev / test / staging / prod 里选一个），然后创建项目元数据并建第一个环境；需要计算资源时按技能继续采购或接入。`;
}

export const REXYN_PROJECT_CREATE_VIBE_MENTION: ComposerMentionPrefill = {
  id: `skill:${REXYN_PROJECT_CREATE_SKILL}`,
  category: "skills",
  label: REXYN_PROJECT_CREATE_SKILL,
  value: REXYN_PROJECT_CREATE_SKILL,
  markdown: REXYN_PROJECT_CREATE_VIBE_MARKDOWN,
};

/**
 * kkRepo 提示词里要渲染成工具 chip 的 MCP 工具名。
 *
 * 只影响编辑器展示：这些名字在正文里保持裸名（没有 `$`），模型读到的是工具调用名，
 * 不会被误当成技能引用。
 */
/**
 * 内置工具（不是技能，也不是 MCP 工具）：Agent 用它向用户弹选项卡片。
 *
 * 和 MCP 工具一样渲染成 chip，否则同一段提示词里“工具名有样式、内置工具没样式”，
 * 读起来像两种东西。
 */
export const REXYN_BUILTIN_TOOL_MENTIONS = ["AskUserQuestion"] as const;

export const REXYN_KKREPO_DEPLOY_TOOL_MENTIONS = [
  "rexyn_workspace_list",
  "rexyn_cloud_tools",
  "rexyn_cloud_vendors",
  "rexyn_cloud_discover",
  "rexyn_cloud_grant",
  "rexyn_cloud_grants_sync",
  "rexyn_artifact_source",
  "rexyn_delivery_preflight",
  "rexyn_delivery_start",
  "rexyn_delivery_status",
  "rexyn_delivery_resume",
  ...REXYN_BUILTIN_TOOL_MENTIONS,
] as const;

/**
 * kkRepo 会话要预填的技能：`control-browser` 是 Browser Use 的入口。
 *
 * 授权之后创建 API 密钥、点控制台菜单这些活都由模型在右侧标签页里做，不能再退回给用户。
 */
export const REXYN_KKREPO_DEPLOY_SKILL_MENTIONS = [
  REXYN_PROJECT_CREATE_SKILL,
  REXYN_COMPUTE_PROVISION_SKILL,
  "control-browser",
  "human-verification",
] as const;

/**
 * 从零部署 kkRepo 的会话开场。
 *
 * 本机工具负责回执和凭据边界，计算资源技能解释不同云的工作流。
 */
export const REXYN_KKREPO_DEPLOY_VIBE_PROMPT = `${REXYN_CONVERSATION_RULES}

请在本会话自动完成 kkRepo 制品源交付。已选 standard、kkrepo，默认 mode=all，按主机部署、仓库初始化、受管访问连续执行。除非我明确限定阶段，不要分段问我是否继续。

1. 先用 rexyn_workspace_list 核对原项目和环境，再用 rexyn_delivery_preflight 核对默认镜像、清单和历史状态。旧项目传工作台项目与环境两个编号，follow_job 继续原任务，review_original 先查 latest.id 并按未完成步骤续跑，review_orphan、verify_machine 或 reconcile_order 时保留现场并先对账，不重购、不手改项目库。用 rexyn_cloud_vendors 核对云厂商。新购首轮 AskUserQuestion 的第一题必须为「计费方式」，单选「按量付费」或「包年包月」，可同轮确认环境、地域与 SSH 登录方式；先等选择再按对应单位询问预算。其余缺项合并确认，已明确的选项无需重问。资源名由适配器按规则派生，不单独询问大小写和前缀。镜像包可用时不搜索本机文件。选择同环境已接管身份。新建项目用 ${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} 的 RexynProjectCreate 一次，核对工作台编号和部署来源，建项后直接继续。
2. 参考 ${REXYN_COMPUTE_PROVISION_MARKDOWN} 的受管交付分支。需要新购时用 rexyn_cloud_discover 确认可用区、Ubuntu LTS x86_64 公共镜像、VPC 与无冲突的专用子网。新购必须在建项前通过 AskUserQuestion 的「SSH 登录方式」单选卡取得明确选择，无默认值。按预检 sshOptions 的厂商能力依次提供「本机新建密钥对」「由当前云厂商创建密钥对」「使用本机已有密钥对」（仅 localKeys 非空）「使用密码」。按选择传 compute.ssh_method=local_new、cloud_new、local_existing 或 password。已有密钥只传 local_key_id，有多把时按公钥指纹选定。跳过或未回答不采购。按量付费传 compute.billing=POSTPAID，按元/小时询问预算，0.50 元/小时传 hourly_limit_yuan=0.50。包年包月传 PREPAID，必须先按预检 billingOptions 的 periodMonths 询问时长，再按元/月询问单台月预算上限，传 period_months 与 monthly_limit_yuan，不得同时传小时限额。都允许两位小数。包年包月展示月均价与整期总价，到期不自动续费。默认单台裸机、50 GB 系统盘、公网按流量计费、可用规格实时报价最低、入站仅本机出口 SSH。不指定机型时省略 instance_type。复用时先查 rexyn_delivery_status 及 rexyn_artifact_source，已购、已安装或订单不明确时严禁传 compute。
3. 用工作台 projectId、environmentId 作为 project_id、environment_id，工作台 deploymentId 仅作为 source_deployment_id。新购时明确传顶层 region（已确认的地域）及 compute.zone（可用区）。一次调用 rexyn_delivery_start，application=kkrepo、mode=all。未指定存储时采用同地域专用私有桶、最小控制和运行权限。由 Bridge 在范围确认和费用审批后执行。不要额外发起采购、建网、安装、裸 SSH 转发或手工发布。保持身份不变，不读取凭据文件。
4. 保留任务 id。遇到拒绝首先查看 job.diagnosis 的错误码、请求号与 permissionAction，优先用 grant_advice 核实本次操作。不要用整份账号缺口代替本次授权，不凭空添加修改或删除权限。审批要明确列出最终动作、主体、资源和条件，通配资源必须单独说明，改变动作或扩大范围要重新征得批准。review、running、waiting 时持续调用 rexyn_delivery_status 等待，不发送额外指令、不重复询问。确需控制台补权时在原会话调用 rexyn_cloud_grant，传原任务 delivery_id、vendor_id 和 identity_id；对象存储用 capability=storage.object，仅按已授权 providerPlan 中的策略与实例范围操作。区分面板与登录：只有 login_required 才请求本人登录。panel_unavailable 或旧 operator_required 先提示在原会话点「打开控制台」，不得声称页面已打开，window_inactive 时提示切回。Browser Use 处理已登录控制台，超出授权须由我批准。回读实际变更并用 rexyn_cloud_grants_sync 同步，按原 id、version 和 digest 调 rexyn_delivery_resume。订单不明或拒绝时停止写入；本人验证未答复必须等待，不允许扩大权限。禁止找本机令牌、手拼 Bridge 请求或用 shell 替代上述受管工具。不得检查应用二进制、源码或本机状态库找错误。不要在网页重复打开登录标签，原控制台已登录时只在原会话重新核对。采购明确拒绝时不要求用户申请特殊资格；结果不明时查原回执，实例为空不能证明未扣费。用户选择回滚后停止正向交付，用 rexyn_retirement_plan 提交一次对应模式，后续只用 rexyn_retirement_status。仅 canApprove=true 时提示点击侧栏「审核退役清单」。有阻断时说明原因，禁止反复提审或询问是否已确认。
5. 完整交付必须收到 complete，并核对机器和安装编号、仓库数量、Docker / Helm / Raw 内容校验、发布回执、受管入口和服务级租约。汇报到期时间和工作台入口。缺任一证据时明确指出未完成阶段。`;
