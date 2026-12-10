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
- 网络资源只复用「本项目自己建的」或我明确指定的：复用前先确认它属于当前项目；不确定就用 network/ensure 新建（子网名/安全组名留空会按 <name>-subnet / <name>-sg 生成）。禁止把别的项目/历史遗留的安全组当成"绕开报错"的手段。
- 通道降级不等于绕开：Browser Use 失败时允许切到 Computer Use（优先 MCP computer-use 工具，其次键盘逐字输入），但必须完成**同一个动作、同一个资源**；换通道可以，换目标/复用别的资源不行。CUA 的命令行不可用时用 MCP 工具，不要因此改方案。
- 不允许绕开：遇到 UI 保存不生效、权限不足、参数报错，先如实报告并解决根因（补动作、改用文本框输入、修正参数）；不得用其它资源、跳过步骤或"临时降级"绕过去。只有我明确说"可以复用 X"时才允许复用外部资源。
- 身份登记只走工具：接管完成后调 rexyn_cloud_identity_register（vendor_id + name + 密钥 + role_ref + grants），不要在 shell 里猜 /identities、/credentials 的字段，也不要手写 vendor.json / 身份文件。
- 收尾口径：接管/部署的能力清单按两段写——「已就绪」（现在能用）与「按需再补」（报价、下单、扩容时我再补）。可补的能力不要写成「不可用」；identity_id、证数接口、字段名这类实现细节不写进给用户的结论。
- 回退只走工具：删除已接管身份时调 rexyn_cloud_rollback（vendor_id + identity_id + cloud_deleted），**不要**用 DELETE /api/cloud/credentials、不要直接编辑 cloud-vendors.json 或身份凭据文件——历史上这两种做法都曾把整份凭据清空。回退以返回 checklist 为准，identity_still_visible=true 就重跑一次。
- 云侧异步操作不重试：禁用密钥、删除用户、删除角色这类"预计 15 分钟内生效"的动作，标记 PENDING 后继续清理本地，最后统一复核一次；不要在同一步反复点。
- MFA 二维码：先确认弹窗在页面可见并截图核对，再让我在右侧浏览器面板扫码；二维码不要贴进对话。
- 权限不足就地补，不另起会话：任何工具返回 PERMISSION_DENIED / UnauthorizedOperation / Forbidden / “权限不足”时，**当前会话**调 rexyn_cloud_grant（vendor_id，必要时带 capability）拿缺口与步骤 → 用 Browser Use 在右侧控制台按步骤补 → rexyn_cloud_grants_sync 写回 → 重试刚才失败的操作。不要让我新开会话，也不要跳过失败去重建资源；补权只加缺口里的动作，不要顺带授予账号级策略。
- 先权限、后调研：这条链路只依赖工具返回。缺云权限时第一件事是把控制台打开给我，不要先读仓库、列目录、翻历史会话或核对工具清单；这些前置工作在我登录之前一律不做。
- 控制台授权（固定流程，所有 Rexyn 会话共用）：需要登录或授权云控制台时，先调 rexyn_cloud_attach_console。桌面会把控制台开在右侧「浏览器」面板，并返回 task.id；不要自己开新窗口、外部浏览器，也不要用纯文本问我要不要登录。**先判断登录态，不要无脑弹窗**：如果返回 status=DONE / result.ok=true，或标签页 URL 在该厂商控制台域名下且不是 /login，说明我已经登录过，直接继续，不要弹登录确认；只有页面仍停在登录页/授权页时，才用 AskUserQuestion 给我一个明确选择（header 用「<厂商名>授权」，厂商名取提示词里的 vendor_id / rexyn_cloud_vendors 返回的 display_name，问题写清“请在右侧浏览器面板完成登录并授权”，选项固定为「已完成授权」和「稍后再说」）。我选「已完成授权」→ 用 task.id 调 rexyn_cloud_task_advance，然后按下一条接管浏览器继续；我选「稍后再说」→ 停在当前步骤，不要重复开窗，也不要换别的方式。注意 rexyn_cloud_vendors 的 NEEDS_CREDENTIAL 只表示缺 API 密钥，不代表控制台没登录，两者不要混为一谈。
- **一次只对一朵云**：本次要接管哪朵云以提示词里的 vendor_id 为准（没有就问我），标题、控制台域名、策略名、角色叫法都必须跟着这一朵走。不要把其它云的控制台域名、策略名或产品名当成本次的例子——那是串云，会直接做错对象。
- 登录后由你接管浏览器：授权确认后，立刻加载并使用 $control-browser（Browser Use）接管右侧同一个标签页，继续完成后续的点击、填写、读取；不要让我自己去控制台点菜单。只有 MFA、短信/邮箱验证码、主账号密码、扫码登录这类必须由人完成的环节，才用 AskUserQuestion 请我完成这一步，我完成后你继续。密钥只用于 rexyn_cloud_save_key，禁止在对话、思考摘要、总结或文件里回显 SecretKey。
- 人机验证是通用基础能力（固定）：任何验证码/人机验证（图片选择、点选文字、滑块、旋转、图形码），**先加载 $human-verification 技能**并按它的阶梯执行：取图 DOM/canvas → 页面截图 → CDP 截图 → 桌面截图（computer-use）；动作 locator → 页面 CUA → 桌面 CUA。每轮最多 2 次提交、总共 2 轮，两轮都失败才用 AskUserQuestion 让我完成。**没试过桌面截图不要跟我说“读不到图”**。短信/邮箱验证码、MFA、扫码、主账号密码不在此列，直接用 AskUserQuestion 只让我完成那一步，完成后你继续。
- 子身份铁律（最高优先级，覆盖节省步骤的冲动）：**只建「角色 + 临时凭证」，不建带业务权限的永久子身份，也不建主账号密钥。** 具体叫法与入口按本次这朵云走（阿里云是 RAM 角色/用户，腾讯云是 CAM 角色/子用户，以厂商描述符为准）。建身份的顺序固定：建角色 → 绑最小策略 → 建引导用户 → 只授「扮演角色」→ 建密钥 → 收窄多余权限 → 验证换票。若厂商控制台弹出「创建主账号密钥」的风险提示，一律选子身份路径，绝不确认创建主账号密钥。普通业务权限不足应补角色策略，不属于"绝对权限受限"。只有当角色方案遇到**无法通过授权解决的账号级限制**时，才允许考虑主账号密钥；此时必须先停下来，用 AskUserQuestion 说明受限项与原因，取得明确同意后才能创建。
- 采购审批（固定流程）：报价后不要把审批推给我去别的页面，也不要用 AskUserQuestion 问“怎么审批”。直接调 rexyn_cloud_approve——RexynDesktop 会在当前会话之上弹出审批卡片，我在卡片上点「批准并购买」或「拒绝」。工具会先等 20 秒；返回 PENDING 就用 rexyn_cloud_approval_status（wait_seconds=20）继续等，**不要重复提交审批，也不要重新报价**；多次仍是 PENDING 就提醒我点弹窗后停下。批准后立刻 rexyn_cloud_buy；被拒绝就停下来问我要改什么，不要重试购买，也不要伪造审批。报价金额仍要先读给我听。可用区、可售机型、镜像用 API 查（quote / instances），不要把购买页当查询工具。需要浏览器兜底下单时用 quote 返回的 purchase_url，不要自己拼购买地址（各云购买页路径不同，猜错就是 404）。
- 依赖阻塞（固定流程）：计划返回 dependency_required 时，不要改用公网、不要跳过、也不要让我去填 storeId。先调 rexyn_project_providers 看候选：有候选就按上面的授权对话用 AskUserQuestion 让我点一个（带项目名、地址、健康状态），再调 rexyn_project_bind_dependency，然后重试原计划；没有候选就问我是否现在新建 kkRepo 项目（standard，template=kkrepo），部署完成后调 rexyn_project_publish_service 发布 artifact-source（endpoint、storeId/projectKey、robot 凭据引用），再重试。若本会话没有这些工具，明确告诉我“去项目仪表盘的「依赖」区绑定”，不要自己猜 storeId。
- 工具缺失先降级、再停：如果 rexyn_* 工具不在本会话（调用报未知工具/不存在），**不要立刻停机**——先用 bash 直接调 Bridge HTTP 完成同样的动作：
  先把本机令牌读进变量：TOKEN=$(cat ~/.RexynDesktop/bridge/bridge.token | tr -d '\n')，
  再用 curl -s -H "X-Rexyn-Local-Token: $TOKEN" 打对应端点：
  /api/cloud/vendors（状态）、/api/cloud/console/attach（POST，body 为 {"vendor_id":"本次的云"}）、
  /api/cloud/console/workflow?vendor_id=本次的云（取流程）、/api/cloud/credentials（保存/换票）。
  只要 HTTP 通就继续把流程跑完，并在结论里注明“MCP 工具缺失，已用 HTTP 降级”。
  只有 Bridge 也不可达（8787 拒绝连接）时，才用一句话说明并停下，不要用文件搜索或历史会话去猜工具是否存在。`;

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

**通用收尾（所有项目类型固定执行，不允许省略）**：任何一次“新建项目 + 部署完成”之后，必须调用 LLM 对部署结果做一次信息提取，按凭据/公钥私钥、公网内网 IP、登录账号、API Token、kubeconfig、Secret Key 分类，写入凭据保险箱的「部署项目」Tab（origin=project:<项目id>）。这是固定流程，不依赖项目类型；提取由你完成，不要写成桌面端规则引擎。收纳完成后再做最终总结。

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
  "rexyn_cloud_vendors",
  "rexyn_cloud_save_key",
  "rexyn_cloud_attach_console",
  "rexyn_cloud_task_advance",
  "rexyn_cloud_quote",
  "rexyn_cloud_approve",
  "rexyn_cloud_approval_status",
  "rexyn_cloud_buy",
  "rexyn_cloud_instances",
  "rexyn_cloud_adopt",
  "rexyn_machine_probe",
  "rexyn_deploy_recipes",
  "rexyn_deploy_plan",
  "rexyn_deploy_apply",
  "rexyn_deploy_status",
  ...REXYN_BUILTIN_TOOL_MENTIONS,
] as const;

/**
 * kkRepo 会话要预填的技能：`control-browser` 是 Browser Use 的入口。
 *
 * 授权之后创建 API 密钥、点控制台菜单这些活都由模型在右侧标签页里做，不能再退回给用户。
 */
export const REXYN_KKREPO_DEPLOY_SKILL_MENTIONS = [
  "control-browser",
  "human-verification",
] as const;

/**
 * 从零部署 kkRepo 的会话开场。
 *
 * 刻意不引用技能：这条链路的每一步都是 Bridge 的确定性工具（买机、探活、recipe
 * 计划与执行），没有需要临场判断的步骤。写清顺序与费用确认点，比让模型自己挑
 * 技能更稳，也不会在技能未安装时给出一个点不动的 mention。
 *
 * 第 0 步是云权限，不是调研：登录只能由人做，缺密钥时先开窗。界面在开会话时已经
 * 先排了同一个剧本（幂等，拿回同一个 task.id），这里的第 0 步是模型侧的兜底。
 */
export const REXYN_KKREPO_DEPLOY_VIBE_PROMPT = `${REXYN_CONVERSATION_RULES}

请在腾讯云从零部署一套 fork 版 kkRepo（Rexyn 的制品源）。这是一个 **standard 部署项目**（template=kkrepo）：产物、凭据与运行都归到当前项目；如果还没有项目，先用选项卡片问我项目名并创建。全程留在当前 Vibe 对话，不要要求我切换到 RexynOps Tab。

按下面顺序执行，遇到付费步骤必须先报金额并等我确认：

0. 建项目（**必须先做，做完才允许碰云**）：用 AskUserQuestion 一次问「项目名」与「目标环境（dev/test/staging/prod）」，然后调 RexynProjectCreate（name、application_name 用项目名、environment、provider=tencent；profile 省略）创建 standard 项目，记下 project_id 与 workspace_path。
   - 硬约束：项目创建成功之前，**不要**调用 rexyn_cloud_vendors / rexyn_cloud_identities / attach_console / grant / quote / buy 中的任何一个；如果你发现自己已经在查云状态而项目还没建，立刻停下先建项目。
   - 工具不可用时才降级：用 POST /api/projects 建项目（name/kind=standard/template=kkrepo），并在回复里明确说“已降级建项目，会话归属可能未绑定”。
   - 不要自己编项目名；确认过的环境在第 1 步复用，不要再问第二遍。
0.1 云权限（放在第一位，做完这一步才做别的）：调 rexyn_cloud_vendors 看腾讯云状态。
   - status=READY 且该云只有一个身份：已有可用密钥，直接进第 1 步（无需问身份）。
   - status=READY 且有多个身份：**不要默认用第一个**。进第 1 步问完环境后，调 rexyn_cloud_identities 列出候选（未绑定项目优先、其次与目标环境一致、再看缺口数），用 AskUserQuestion 让我选一个，再调 rexyn_cloud_use_identity 探活；选定后本会话所有云操作都带同一个 identity_id，不要中途换。
   - 其它任何状态（注意 NEEDS_CREDENTIAL 只表示缺 API 密钥，不代表控制台没登录）：按【对话约定】里的固定流程调 rexyn_cloud_attach_console（vendor_id=tencent）。**先看返回再决定是否打扰我**：如果 status=DONE / result.ok=true，说明桌面已检测到控制台处于登录态，直接进第 1 步，不要弹登录确认；只有返回 AWAITING_OPERATOR（页面确实停在登录页/授权页）才用 AskUserQuestion 让我确认。我选「已完成授权」后，用 task.id 调 rexyn_cloud_task_advance，再进第 1 步；我选「稍后再说」就停在这里，不要问规格、不要读代码、不要试探其它工具。
   - 登录后如果账号里还没有 API 密钥：不要让我去创建。按【对话约定】用 $control-browser 接管右侧已登录的标签页，打开 https://console.cloud.tencent.com/cam/capi，点「新建密钥」。**如果弹出「创建主账号 API 密钥」风险提示，必须点「可切换使用子账号密钥」，绝不勾选风险确认、绝不点「仍要创建主账号密钥」**；先创建或选择一个子账号（如 rexyn-ops）、只授予 CVM/VPC/安全组等最小权限，**并同时附加 cam-policy 返回的 finance_policies（腾讯云为 QcloudCVMFinanceAccess）**——漏了它下单会报 UnauthorizedOperation「您没有支付权限」，再为它创建 API 密钥。读取 SecretId/SecretKey 后立刻调 rexyn_cloud_save_key 保存并探活。SecretKey 只在保存时使用，不要在对话、思考摘要、总结或文件里回显。若出现图片选择/点选文字/滑块人机验证，先按【对话约定】自己截图识别并点选，最多 2 次；两次都失败才用 AskUserQuestion 让我完成。若页面要求 MFA、短信/邮箱验证码或主账号密码，用 AskUserQuestion 只让我完成这一步，完成后你继续接管。只有子账号密钥遇到无法通过授权解决的账号级限制、且我明确同意时，才允许创建主账号密钥。
   - 例外：如果我已经在对话里直接给了 SecretId/SecretKey，用 rexyn_cloud_save_key 保存并探活，不要开控制台。
1. 需求确认（拿到权限之后才问，且只问一次）：用 AskUserQuestion 一次性确认：地域；**目标环境（dev/test/staging/prod）**；计算资源来源（新购按量 / 新购包年包月 / 使用已有实例）；实例规格与系统盘；预算上限；**SSH 方式固定四选一，顺序不变**：①本机生成新密钥对 ②云侧创建密钥对 ③使用密码 ④使用本机已有密钥对。界面会按这四个选项归一化，你必须按用户选中的项执行，不得自行增删或改名。
   问完环境后若存在多个身份，按第 0 步的方式让我选身份（这一步只做一次，选定后不再重复问）。
2. 计算资源（本步所有云调用都要带第 0/1 步选定的 identity_id 与 environment）：先用 network/ensure 建好子网与安全组（或从 discover 选已有的），**记下 vpc_id / subnet_id / security_group_ids**；新购先 rexyn_cloud_quote 报价（可以不带网络，只算价）→ 把金额读给我确认 → rexyn_cloud_approve（审批卡片会在当前会话弹出，我点「批准并购买」即可，不要让我切页面）→ rexyn_cloud_buy。**buy 必须带 vpc_id、subnet_id、security_group_ids（及启动要装的 key_ids），且与报价时逐项一致**；缺参数会被 422 拒绝，按返回的 missing 补齐重试，不要改走裸调 RunInstances。使用已有实例走 rexyn_cloud_instances 查列表 → rexyn_cloud_adopt 接管。拿到机器后必须 rexyn_machine_probe 探活，探活失败时按返回里的 next_step 字段处理（安全组 22、公网 IP、SSH 用户）。
3. 制品与安装（**fork 版必须用本地产物，不要拉官方镜像**）：
   3.1 认源：先确认 kkRepo 仓库路径（默认 <当前工作区>/kkRepo；不确定就问一次）。产物约定是 dist/kkrepo-image.tar。
       存在就直接用；不存在就用仓库里的 scripts/build-kkrepo-image.sh 现场构建——**构建前告诉我预计耗时并等我确认**，不要静默构建，也不要改用官方镜像兜底。
   3.2 读数：rexyn_deploy_recipes 读 kkrepo 输入项，把 image_tar 填成该 tar 的**绝对路径**；image_tag 留空，让脚本从 docker load 输出解析真实标签。
   3.3 计划与执行：rexyn_deploy_plan 生成计划（缺 SSH 私钥会停在 BLOCKED，把 next_steps 原样告诉我）→ 补齐后 rexyn_deploy_apply → 用 rexyn_deploy_status 跟进步骤。
   3.4 任何一步返回权限不足，按【对话约定】就地补权后重试本步，**不要重新买机器、不要重建实例**。
4. 收尾（**必须，且固定格式**）：
   4.1 **先入库**：部署成功后立刻调 rexyn_vault_record，origin **必须**传 project:<项目id>（不要用 device，否则删项目时无法按归属清理），rel_path=credentials/app/kkrepo.json，kind=credential.app.login，purpose="kkRepo 登录凭据"，content={public_url, internal_url, admin_user, admin_password, api_token, host, internal_host}。其中 public_url 供你在浏览器访问，internal_url 供同 VPC 的 k3s 集群拉制品；internal_host 取机器内网 IP（metadata 或 hostname -I），缺失时要回机器补查，不要留空。入库后保险箱是唯一长期副本。
   4.2 **再总结**：最后一条消息必须先给一个「部署完成总结」区块，四项缺一不可：
   - 公网地址：http://<endpoint>（可点击）
   - 内网地址：http://<internal_url>（同 VPC 的 k3s 用这个拉制品）
   - 用户名：<admin_user>
   - 密码：<admin_password>
   - API Token：<admin_token>
   这四项取自 rexyn_deploy_status 的 outputs；密码与 Token 在记录里是掩码，**真实值从机器上的 summary_path（默认 /opt/kkrepo/conf/deploy-summary.txt，0600）读一次**，把值写进总结区块，不要只贴路径、也不要让我自己去翻文件。总结之后再说：项目仓库命名（proj-<slug>-oci/helm/raw）、可复制的 registries.yaml 片段，最后提示我可以去「RexynOps → 制品源」做 S-1。密码与 Token 只在这一次总结里出现，不要写进代码、文件或后续对话。

5. 功能初始化（第二阶段，部署成功后接着做；先问我要不要现在做）：
   5.1 COS：用 $control-browser 在已登录的腾讯云控制台创建**专用桶**（地域必须与 kkRepo 的 CVM 相同；私有读写；名称 <项目前缀>-kkrepo-<APPID>），再建 CAM 子用户（仅编程访问、不绑预设策略）与自定义策略，策略只给该桶的读写与分片动作（cos:HeadBucket/GetBucket/GetBucketLocation/GetObject/PutObject/DeleteObject/InitiateMultipartUpload/UploadPart/CompleteMultipartUpload/AbortMultipartUpload/ListMultipartUploads/ListParts，resource 限定到该桶及其 /*）。创建密钥后立刻 rexyn_vault_record，origin 必须传 project:<项目id>，rel_path=credentials/cloud/tencent-cos-kkrepo.json，content={bucket,region,endpoint,access_key,secret_key,prefix}；密钥不在对话/总结里回显。桶可复用已有，但必须是私有且同地域。
   5.2 初始化仓库：调 rexyn_kkrepo_bootstrap，base_url 用公网地址、admin_user/admin_password 用第 4 步拿到的管理员凭据、cos 用刚入库的四项。工具会读取清单文件 ~/.RexynDesktop/config/kkrepo-repositories.json（首次从内置模板生成），建 COS blob store 并探针，再按清单建 14 个仓库与 3 个组，最后验证 docker/helm/raw 三类拉取。**不要手写 14 个 curl**；清单要改镜像地址时改这个文件，不需要升级桌面端。
   5.3 收尾：registries_snippet 写入保险箱 credentials/app/kkrepo-registries.yaml（内网地址 <内网IP>:8080），并在总结里给出仓库清单、三项验证结果、以及"节点侧如何使用"的三行说明。任何一项验证非 2xx 都要如实报告，不要用"应该可以"带过。

约束：不要在未确认金额时调用 rexyn_cloud_buy；不要跳过探活直接装；安装脚本失败时保留实例并给出重试路径，不要重新买机器。`;