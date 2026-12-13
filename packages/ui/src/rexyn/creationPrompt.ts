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
 *   5. 腾讯云已不建议主账号 API 密钥；模型看到风险弹窗会顺手勾选并创建主账号密钥，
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
- 通道降级不等于绕开：Browser Use 失败时允许切到 Computer Use（优先 MCP computer-use 工具，其次键盘逐字输入），但必须完成**同一个动作、同一个资源**；换通道可以，换目标/复用别的资源不行。CUA 的命令行不可用时用 MCP 工具，不要因此改方案。
- 不允许绕开：遇到 UI 保存不生效、权限不足、参数报错，先如实报告并解决根因（补动作、改用文本框输入、修正参数）；不得用其它资源、跳过步骤或"临时降级"绕过去。只有我明确说"可以复用 X"时才允许复用外部资源。
- 身份登记只走工具：接管完成后调 rexyn_cloud_identity_register（vendor_id + name + 密钥 + role_ref + grants），不要在 shell 里猜 /identities、/credentials 的字段，也不要手写 vendor.json / 身份文件。
- 收尾口径：接管/部署的能力清单按两段写——「已就绪」（现在能用）与「按需再补」（报价、下单、扩容时我再补）。可补的能力不要写成「不可用」；identity_id、证数接口、字段名这类实现细节不写进给用户的结论。
- 回退只走工具：删除已接管身份时调 rexyn_cloud_rollback（vendor_id + identity_id + cloud_deleted），**不要**用 DELETE /api/cloud/credentials、不要直接编辑 cloud-vendors.json 或身份凭据文件——历史上这两种做法都曾把整份凭据清空。回退以返回 checklist 为准，identity_still_visible=true 就重跑一次。
- 云侧异步操作不重试：禁用密钥、删除用户、删除角色这类"预计 15 分钟内生效"的动作，标记 PENDING 后继续清理本地，最后统一复核一次；不要在同一步反复点。
- MFA 二维码：先确认弹窗在页面可见，再让我在右侧浏览器面板扫码，不要复制到会话。本人验证没有明确通过时，拒绝、取消、未作答或超时都必须停止该动作，保留当前任务等待处理。不得通过换账号、临时增权、改走 API 等路径代替本人确认。
- 操作被拒绝时先核对云厂商、身份、凭据、地域、参数、能力和已有副作用。确认缺少权限后，在原会话用 rexyn_cloud_grant 提交最小范围建议，经批准后由控制台补齐，再调 rexyn_cloud_grants_sync 回写。
- 先权限、后调研：这条链路只依赖工具返回。缺云权限时第一件事是把控制台打开给我，不要先读仓库、列目录、翻历史会话或核对工具清单；这些前置工作在我登录之前一律不做。
- 控制台授权（固定流程，所有 Rexyn 会话共用）：需要登录或授权云控制台时，先调 rexyn_cloud_attach_console。桌面会把控制台开在右侧「浏览器」面板，并返回 task.id；不要自己开新窗口、外部浏览器，也不要用纯文本问我要不要登录。**先判断登录态，不要无脑弹窗**：如果返回 status=DONE / result.ok=true，或标签页 URL 在该厂商控制台域名下且不是 /login，说明我已经登录过，直接继续，不要弹登录确认；只有页面仍停在登录页/授权页时，才用 AskUserQuestion 给我一个明确选择（header 用「<厂商名>授权」，厂商名取提示词里的 vendor_id / rexyn_cloud_vendors 返回的 display_name，问题写清“请在右侧浏览器面板完成登录并授权”，选项固定为「已完成授权」和「稍后再说」）。我选「已完成授权」→ 用 task.id 调 rexyn_cloud_task_advance，然后按下一条接管浏览器继续；我选「稍后再说」→ 停在当前步骤，不要重复开窗，也不要换别的方式。注意 rexyn_cloud_vendors 的 NEEDS_CREDENTIAL 只表示缺 API 密钥，不代表控制台没登录，两者不要混为一谈。
- **一次只对一朵云**：本次要接管哪朵云以提示词里的 vendor_id 为准（没有就问我），标题、控制台域名、策略名、角色叫法都必须跟着这一朵走。不要把其它云的控制台域名、策略名或产品名当成本次的例子——那是串云，会直接做错对象。
- 登录后由你接管浏览器：授权确认后，立刻加载并使用 $control-browser（Browser Use）接管右侧同一个标签页，继续完成后续的点击、填写、读取；不要让我自己去控制台点菜单。只有 MFA、短信/邮箱验证码、主账号密码、扫码登录这类必须由人完成的环节，才用 AskUserQuestion 请我完成这一步，我完成后你继续。密钥只用于 rexyn_cloud_save_key，禁止在对话、思考摘要、总结或文件里回显 SecretKey。
- 人机验证是通用基础能力（固定）：任何验证码/人机验证（图片选择、点选文字、滑块、旋转、图形码），**先加载 $human-verification 技能**并按它的阶梯执行：取图 DOM/canvas → 页面截图 → CDP 截图 → 桌面截图（computer-use）；动作 locator → 页面 CUA → 桌面 CUA。每轮最多 2 次提交、总共 2 轮，两轮都失败才用 AskUserQuestion 让我完成。**没试过桌面截图不要跟我说“读不到图”**。短信/邮箱验证码、MFA、扫码、主账号密码不在此列，直接用 AskUserQuestion 只让我完成那一步，完成后你继续。
- 子身份铁律（最高优先级，覆盖节省步骤的冲动）：**只建「角色 + 临时凭证」，不建带业务权限的永久子身份，也不建主账号密钥。** 具体叫法与入口按本次这朵云走（阿里云是 RAM 角色/用户，腾讯云是 CAM 角色/子用户，以厂商描述符为准）。建身份的顺序固定：建角色 → 绑最小策略 → 建引导用户 → 只授「扮演角色」→ 建密钥 → 收窄多余权限 → 验证换票。若厂商控制台弹出「创建主账号密钥」的风险提示，一律选子身份路径，绝不确认创建主账号密钥。普通业务权限不足应补角色策略，不属于"绝对权限受限"。只有当角色方案遇到**无法通过授权解决的账号级限制**时，才允许考虑主账号密钥；此时必须先停下来，用 AskUserQuestion 说明受限项与原因，取得明确同意后才能创建。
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
const REXYN_COMPUTE_PROVISION_MARKDOWN = buildSkillMentionMarkdown(
  REXYN_COMPUTE_PROVISION_SKILL,
);
export const REXYN_PROJECT_CREATE_VIBE_SKILL_MENTIONS = [
  REXYN_PROJECT_CREATE_SKILL,
  REXYN_COMPUTE_PROVISION_SKILL,
  "control-browser",
  "human-verification",
];

export const REXYN_PROJECT_CREATE_VIBE_PROMPT = `${REXYN_CONVERSATION_RULES}

${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} **通用底层规则：云资源命名与备注（所有云厂商、所有资源类型、所有场景默认生效）**
- 项目名只允许英文、数字、'_'、'-'；不合规直接拒绝创建，不放行到任何云 API。
- 所有云资源名统一为 '<类型简称>_<项目名>_<环境>_<短码>'，例如 'sg_kkrepo_dev_a1b2'、'vm_kkrepo_dev_a1b2'、'subnet_kkrepo_dev_a1b2'、'kp_kkrepo_dev_a1b2'。类型简称固定：vm / sg / subnet / vpc / kp / cos 等；不得按场景另起一套命名。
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
    template === "k3s"
      ? "K3s 集群（template=k3s）"
      : "空白（template=blank，形态由评估器决定）";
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

1. 先用 rexyn_workspace_list 核对原项目和环境，再用 rexyn_delivery_preflight 核对默认镜像、清单和历史状态。旧项目传工作台项目与环境两个编号，follow_job 继续原任务，review_original 先查 latest.id 并按未完成步骤续跑，review_orphan、verify_machine 或 reconcile_order 时保留现场并先对账，不重购、不手改项目库。用 rexyn_cloud_vendors 核对云厂商。通过 AskUserQuestion 合并确认缺少的目标、资源来源、地域、可用区和预算，已明确的选项无需重问。资源名由适配器按规则派生，不单独询问大小写和前缀。镜像包可用时不搜索本机文件。选择同环境已接管身份。新建项目用 ${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} 的 RexynProjectCreate 一次，核对工作台编号和部署来源，建项后直接继续。
2. 参考 ${REXYN_COMPUTE_PROVISION_MARKDOWN} 的受管交付分支。需要新购时用 rexyn_cloud_discover 确认可用区、Ubuntu LTS x86_64 公共镜像、VPC 与无冲突的专用子网。默认单台按量裸机、50 GB 系统盘、公网按流量计费、可用规格实时报价最低、专属密钥入项目保险箱、入站仅本机出口 SSH。不指定机型时省略 instance_type，预算单位为分/小时。复用时先查 rexyn_delivery_status 及 rexyn_artifact_source，已购、已安装或订单不明确时严禁传 compute。
3. 用工作台 projectId、environmentId 作为 project_id、environment_id，工作台 deploymentId 仅作为 source_deployment_id。一次调用 rexyn_delivery_start，application=kkrepo、mode=all。未指定存储时采用同地域专用私有桶、最小控制和运行权限。由 Bridge 在范围确认和费用审批后执行。不要额外发起采购、建网、安装、裸 SSH 转发或手工发布。保持身份不变，不读取凭据文件。
4. 保留任务 id。review、running、waiting 时持续调用 rexyn_delivery_status 等待，不发送额外指令、不重复询问。确需控制台补权时在原会话调用 rexyn_cloud_grant，传原任务 delivery_id、vendor_id 和 identity_id；对象存储用 capability=storage.object，仅按已授权 providerPlan 中的策略与实例范围操作。Browser Use 处理已登录控制台，必要时请我登录或批准超出范围的权限。回读实际变更并用 rexyn_cloud_grants_sync 同步，按原 id、version 和 digest 调 rexyn_delivery_resume。订单不明或拒绝时停止写入；本人验证未答复必须等待，不允许扩大权限。禁止找本机令牌、手拼 Bridge 请求或用 shell 替代上述受管工具。
5. 完整交付必须收到 complete，并核对机器和安装编号、仓库数量、Docker / Helm / Raw 内容校验、发布回执、受管入口和服务级租约。汇报到期时间和工作台入口。缺任一证据时明确指出未完成阶段。`;
