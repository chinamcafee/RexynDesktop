import { buildSkillMentionMarkdown } from "@/mentions/mentionMarkdown.js";
import type { ComposerMentionPrefill } from "@/store/zcodeSessionStoreTypes.js";

const REXYN_PROJECT_CREATE_SKILL = "rexyn-project-create";
const REXYN_COMPUTE_PROVISION_SKILL = "rexyn-compute-provision";

/** 建项菜单、提示词与工作台共用同一组结构化模板标识。 */
export type RexynProjectTemplate = "k3s" | "kkrepo" | "blank";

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
- **最高原则：尽可能无需用户介入，自主迭代推进，而不是机械被流程节点卡停。** 流程校验、nextAction 的 review_authority/attention 投影、超时或单次工具拒绝都只是安全边界提示，不是停止探索的理由。只要阻塞不是绝对的（网络完全不可用、用户明确不授权/拒绝费用或范围、本人登录/MFA/验证码、真实账号/操作人身份冲突、云端明确拒绝且需要扩权、不可逆销毁决定），就不得停下来只汇报“等待操作员/流程卡住/需要用户查看”。必须继续自主循环：读取最新交付与授权状态、版本、日志和回执 → 用只读云 API/CLI/SDK 与受管控制台只读检查核对云端实际状态 → 使用受支持的恢复入口（rexyn_delivery_status、rexyn_delivery_resume、rexyn_cloud_grant、rexyn_cloud_grants_sync、重新预检/重新核对、Browser Use/Computer Use 在已批准原标签内只读回查或允许的自愈）→ 根据真实结果推进下一步，直到任务完成或确认绝对阻塞。任何一次“状态不符合预期”都要先尝试安全和只读的自主排查与自愈，不能把等待或转人工当作默认结局。
- 非必要不结束当前任务，能自动推进就继续。目标是我只需回答绝对必要的信息并完成授权：除费用/范围审批、本人登录/MFA/验证码、我明确指定的不可逆选择或真实身份冲突外，不得要求我确认查看、手工点控制台或代为操作。需要本人决策时优先用 AskUserQuestion 持续等待，不能只发结束语称会等待。用户明确暂缓或取消则保留现场；专用审批仍由本人在原卡片处理。
- 不可逆选择不许默认：资源命名、可用区、CIDR、购买规格这类一旦创建就长期可见的决定，AskUserQuestion 没收到回答就**停下等**，不要自行取默认值继续建资源（2026-12-09 实测出现过）。
- 网络资源只复用「本项目自己建的」或我明确指定的：复用前先确认它属于当前项目；不确定时先确认范围，由交付任务或相应的网络适配器新建（子网名/安全组名留空会按 <name>-subnet / <name>-sg 生成）。禁止把别的项目/历史遗留的安全组当成"绕开报错"的手段。
- 网页操作优先 Browser Use；受管任务在已批准范围与原受管标签内，Browser Use 定位/不可交互/被遮挡时可切 Computer Use 完成同一动作（含只读导航、表单填写与已批准提交），优先使用页面级/受管图形通道。提交前核对站点、身份、目标和未发出输入；提交结果不确定时只读回查，不重复提交。也可用随包云 CLI/SDK 做只读核对和自愈，但不得绕过 Bridge 授权重复云写入。
- 不允许绕开：遇到 UI 保存不生效、权限不足、参数报错，先如实报告并解决根因（补动作、改用文本框输入、修正参数）；不得用其它资源、跳过步骤或"临时降级"绕过去。只有我明确说"可以复用 X"时才允许复用外部资源。
- 身份登记只走工具：接管完成后调 rexyn_cloud_identity_register（vendor_id + name + 密钥 + role_ref + grants），不要在 shell 里猜 /identities、/credentials 的字段，也不要手写 vendor.json / 身份文件。
- 收尾口径：接管/部署的能力清单按两段写——「已就绪」（现在能用）与「按需再补」（报价、下单、扩容时我再补）。可补的能力不要写成「不可用」；identity_id、证数接口、字段名这类实现细节不写进给用户的结论。
- 回退前独立确认范围和影响，核对云上撤销结果后只用 rexyn_cloud_rollback 清理原身份。保留未决记录，禁止直接改文件或删除厂商的整套凭据。
- 云侧异步操作未确认时保留原记录，先核对实际状态，避免重复提交。
- MFA 二维码：先确认弹窗在页面可见，再让我在右侧浏览器面板扫码，不要复制到会话。本人验证没有明确通过时，拒绝、取消、未作答或超时都必须停止该动作，保留当前任务等待处理。不得通过换账号、临时增权、改走 API 等路径代替本人确认。
- 独立写入门禁：rexyn_vault_import / rexyn_vault_record（凭据入库）与 rexyn_cloud_adopt（实例纳管）在非桌面路径必须带已领取的代理任务：先用 rexyn_agent_task_request（凭据传 kind=vault_store 与同 origin；纳管传 kind=instance_adopt、vendor_id、identity_id、region）→ rexyn_agent_task_claim → 调原工具时传 agent_task_id/agent_task_version。凭据内容只用于本次入库，不得回显到对话、代码或文件。
- nextAction 是四类协议（class=wait / agent_task / human_gate / terminal）。class=agent_task 时必须先调用 rexyn_agent_task_claim(id=agentTaskId, version=agentTaskVersion)，只按返回的 allowedActions、channels、requiredEvidence 与次数预算执行，完成后调用 rexyn_agent_task_report；不得扩权、换身份、重放写入或绕过任务直接调云写工具。network/ensure 与 grants/sync 必须带已领取任务的 agent_task_id/agent_task_version；grants/sync 只记候选，随后立即 rexyn_delivery_resume，由原交付步骤在云端回读成功后晋升为权威授权。
- 操作被拒绝先核对原身份、地域、参数、动作与已发生的副作用。权限缺口（nextAction.kind=grant_permission 或 *_authorization）由你在当前会话自己驱动浏览器补齐：调用 rexyn_cloud_grant(delivery_id, identity_id, vendor_id) 取得 console_policy（它是一份已覆盖本次交付剩余全部已批准动作的受限策略，含 name/document/role/until/actions）与 workflow；用 $control-browser（Browser Use）在右侧内置浏览器打开控制台，按 console_policy 创建该策略一次并绑定到目标角色（存储阶段同样只需这一份，已含 CAM 校验/角色与策略创建绑定及实例角色挂载，续跑后由内核原步骤自动创建专用桶策略与运行角色）；DOM 控件不可达、被遮挡或操作失败时在同一标签切 Computer Use 完成同一动作。若该名称策略已存在且已绑定，不要重复创建，也不要解绑/删除任何已有策略。随后按 nextAction.agentTaskId/agentTaskVersion 先 rexyn_agent_task_claim，再 rexyn_cloud_grants_sync（带任务 id/version）并 rexyn_delivery_resume。禁止把同一缺口拆成多次补权或等待桌面自动点击网页；点击会话停止按钮会中止你的回合，Browser Use/Computer Use 也随之停止。禁止代输本人密码、绕过 MFA/扫码；控制台常规安全验证按 verify_challenge 用 Browser Use 截图识别回填（最多 2 次）或点发送验证码后仅用 AskUserQuestion 索取 6 位码回填。
- 本人登录与高风险审批由桌面提示一次。未确认不得更换身份、重放写入或放大范围。退役优先，不恢复原交付。退役删除被拒时 nextAction.kind=console_release 属 agent_task：先 claim，用 Browser Use（必要时同一标签 Computer Use）在右侧内置浏览器按清单逆序直接删除列出的精确资源，report 后轮询退役状态等内核回读验收；控制台删不了再从 rexyn_cloud_grant(retirement_id, ...) 取一次性 console_policy，创建绑定一次并 grants_sync 后由内核 SDK 释放，不得拆多次补权或删已有策略。
- 独立接管才用 rexyn_cloud_attach_console，且只用它返回的独立任务编号调用 rexyn_cloud_task_advance。受管交付的权限/存储缺口用 rexyn_cloud_grant(delivery_id) 取得 console_policy/workflow/providerPlan，由你用 Browser Use/Computer Use 在右侧内置浏览器补齐；完成后带代理任务用 rexyn_cloud_grants_sync 记录并 rexyn_delivery_resume 续跑，桌面不再自动操作网页。
- **一次只对一朵云**：本次要接管哪朵云以提示词里的 vendor_id 为准（没有就问我），标题、控制台域名、策略名、角色叫法都必须跟着这一朵走。不要把其它云的控制台域名、策略名或产品名当成本次的例子——那是串云，会直接做错对象。
- 登录后由你接管浏览器：授权确认后立刻加载并使用 $control-browser（Browser Use）接管右侧同一个标签页，按控制台页面事实逐步决策并完成点击、填写、读取；Browser Use 定位失败/遮挡/超时或控件不可交互时，切 Computer Use 完成同一动作，仍由你（LLM）决定下一步，不存在桌面写死的自动点击脚本。只有 MFA、短信/邮箱验证码、主账号密码、扫码登录这类必须由人完成的环节，才用 AskUserQuestion 请我完成这一步，我完成后你继续。密钥只用于 rexyn_cloud_save_key，禁止在对话、思考摘要、总结或文件里回显 SecretKey。
- 本人密码登录、MFA、扫码登录必须由我在原页面完成，不得代输密码或绕过；验证码不进入对话。控制台内的常规安全验证（图形码、滑块、短信二次验证）先由你用 Browser Use（拿不到控件时切 Computer Use）在原标签处理：图形码/滑块先截图识别再回填，最多 2 次，仍不行再请我完成；短信验证由你点「发送验证码」，再用 AskUserQuestion 只向我索取收到的 6 位数字码并回填提交（不在对话/总结/文件里回显）。受管授权返回 nextAction.kind=verify_challenge 时同样按上述方式在原会话右侧同一标签完成，验证通过后桌面会自动复验继续。
- 子身份只使用当前适配器返回的流程、入口和词汇。只建立角色和临时票据，引导身份仅用于换票。禁止创建主账号密钥、放宽已有安全设置或为只读云添加写权限。换票后必须核对实际主体和授权。
- 逐步采购的审批（仅在没有提交受管交付任务时适用）：报价后不要把审批推给我去别的页面，也不要用 AskUserQuestion 问“怎么审批”。直接调 rexyn_cloud_approve——RexynDesktop 会在当前会话之上弹出审批卡片，我在卡片上点「批准并购买」或「拒绝」。工具会先等 20 秒；返回 PENDING 就用 rexyn_cloud_approval_status（wait_seconds=20）继续等，**不要重复提交审批，也不要重新报价**；多次仍是 PENDING 就提醒我点弹窗后停下。批准后立刻 rexyn_cloud_buy；被拒绝就停下来问我要改什么，不要重试购买，也不要伪造审批。报价金额仍要先读给我听。可用区、可售机型、镜像用 API 查（quote / instances），不要把购买页当查询工具。需要浏览器兜底下单时用 quote 返回的 purchase_url，不要自己拼购买地址（各云购买页路径不同，猜错就是 404）。
- 依赖阻塞时调用 rexyn_project_providers 查看候选。由我选择提供方后用 rexyn_project_bind_dependency 绑定并重试原计划。缺少制品源时经我确认后用 kkRepo 模板完成受管交付，核对自动发布的服务回执，不自行标记 ready。
- 本机内置工具缺失或未连接时，核对受管 Bridge 状态和已启用的工具，说明缺口。不得读取令牌、手工编辑数据或使用开发目录补写项目。已提交的操作先核对原回执，禁止重复购买。
- 部署项目使用 RexynProjectCreate 建立同一条侧栏和工作台关联。确认返回的 workspace.deploymentId、workspace.projectId、workspace.environmentId。调用时把已选模板作为结构化参数 template（k3s / kkrepo / blank）传入，不要只在正文写或从提示词猜测；旧调用省略即保留空白模板。回执缺失时先调用 rexyn_workspace_list 核对。只有旧记录时先提示待接入和需要核对的范围，不要按名称自动接管。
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

请按技能文档执行：先用选项卡片问清项目类型（部署项目 standard / 本地 Demo scratch）；若选部署项目，再问模板（K3s 集群 / kkRepo 制品源 / 空白）。建项与选地域/采购前必须先打开同一张制品源卡：展示明确独立（不读取任何制品库）、已有 kkRepo、其他兼容服务、暂挂及各自提供环境、用途、版本、可选原因与硬约束；仅在我明确授权自动选择且只有一个可用外部候选时才能预选，选择未确认前不得进入地域或采购。明确独立不得读取仓库；私有服务不得泄露；忽略或空回答不得转为公网源；选择失效时给出修复与换绑。调用 RexynProjectCreate 时必须把已选模板作为结构化参数 template（k3s / kkrepo / blank）传入，不能只在文字里写或从提示词文本推断；旧调用省略时保留空白模板。然后问应用名、环境与计算资源来源，创建项目元数据；需要计算资源时在同一会话里按技能的步骤继续。具体流程以技能为准，这里不重复。`;
/**
 * 菜单里已经选过模板时用的提示词。
 *
 * 模板是"新建部署项目"的第二步，选择本身就是一个事实；如果提示词再问一遍
 * 类型与模板，用户会觉得刚才点的没生效。所以这里把选择写成"已确定"，并要求
 * 模型把同一值放进 RexynProjectCreate 的结构化 template 字段。
 */
export function rexynProjectCreatePrompt(template: RexynProjectTemplate): string {
  const chosen =
    template === "k3s"
      ? "K3s 集群（template=k3s）"
      : template === "kkrepo"
        ? "kkRepo 制品源（template=kkrepo）"
        : "空白（template=blank，形态由评估器决定）";
  return `${REXYN_PROJECT_CREATE_VIBE_PROMPT}

【已由界面确定，不要再问】项目类型 = 部署项目（standard），模板 = ${chosen}。调用 RexynProjectCreate 时必须传结构化参数 template=${template}，不要只在文字里写，也不要从提示词文本猜测模板。现在只问应用名与目标环境（dev / test / staging / prod 里选一个），然后创建项目元数据并建第一个环境；需要计算资源时按技能继续采购或接入。`;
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

1. 先用 rexyn_workspace_list 核对原项目和环境，再用 rexyn_delivery_preflight 核对默认镜像、清单和历史状态。旧项目传工作台项目与环境两个编号，follow_job 继续原任务，review_original 先查 latest.id 并按未完成步骤续跑，review_orphan、verify_machine 或 reconcile_order 时保留现场并先对账，不重购、不手改项目库。用 rexyn_cloud_vendors 核对云厂商。只合并询问缺失的项目名、环境和云。用 rexyn_cloud_identities 核对该云现有身份。identity_required 时先核对环境与绑定，仅确有需要且经授权时用 rexyn_console_takeover 接管并验证。身份清单读取失败先恢复读取。新建项目调用 ${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} 中的 RexynProjectCreate 一次，并传结构化参数 template=kkrepo。新购必须传 collect_compute=true，等待原桌面需求卡。无需重复发起预算或 SSH 的聊天问答。
2. 参考 ${REXYN_COMPUTE_PROVISION_MARKDOWN} 的受管交付分支。计费方式、按量的元/小时上限或包年包月时长与元/月上限、云身份、地域、可用区和 SSH 登录方式由需求卡一次采集。仅有合格公钥才提供本机已有密钥，取消或过期不继续。已建空项目用 rexyn_delivery_intake 获取同一需求卡，等待原 id，复用已有机器或安装不新购。
3. 用工作台 projectId、environmentId 作为 project_id、environment_id，工作台 deploymentId 仅作为 source_deployment_id。新购只传需求回执 requirements_id，不传 compute、identity_id、region 等覆盖值。一次调用 rexyn_delivery_start，application=kkrepo、mode=all。未指定存储时采用同地域专用私有桶、最小控制和运行权限。由 Bridge 在范围确认和费用审批后执行。不要额外发起采购、建网、安装、裸 SSH 转发或手工发布。保持身份不变，不读取凭据文件。
4. 原任务的 delivery_id、版本和摘要保持不变，使用 rexyn_delivery_status 的 nextAction；按 class 分发（wait/agent_task/human_gate/terminal），class=agent_task 时先 rexyn_agent_task_claim(id=agentTaskId, version=agentTaskVersion)，按任务 allowedActions/channels/requiredEvidence 执行并 rexyn_agent_task_report。*_authorization/grant_permission 时立即 rexyn_cloud_grant 取 console_policy（一份覆盖全部剩余缺口的策略），用 $control-browser/Computer Use 自己创建并绑定一次后 claim→grants_sync→resume；不要拆成多次补权，不要解绑/删除已有策略，不要等桌面自动点击。不要把 nextAction 当停止指令——按“最高原则”持续自主迭代推进。
5. 完整交付必须收到 complete，并核对机器和安装编号、仓库数量、Docker / Helm / Raw 内容校验、发布回执、受管入口和服务级租约。汇报到期时间和工作台入口。缺任一证据时明确指出未完成阶段。`;
