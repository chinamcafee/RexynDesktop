import { buildSkillMentionMarkdown } from "@/mentions/mentionMarkdown.js";
import type { ComposerMentionPrefill } from "@/store/zcodeSessionStoreTypes.js";

const REXYN_PROJECT_CREATE_SKILL = "rexyn-project-create";
const REXYN_COMPUTE_PROVISION_SKILL = "rexyn-compute-provision";

export const REXYN_PROJECT_CREATE_VIBE_MARKDOWN = buildSkillMentionMarkdown(
  REXYN_PROJECT_CREATE_SKILL,
);
const REXYN_COMPUTE_PROVISION_MARKDOWN = buildSkillMentionMarkdown(
  REXYN_COMPUTE_PROVISION_SKILL,
);
export const REXYN_PROJECT_CREATE_VIBE_SKILL_MENTIONS = [
  REXYN_PROJECT_CREATE_SKILL,
  REXYN_COMPUTE_PROVISION_SKILL,
];

export const REXYN_PROJECT_CREATE_VIBE_PROMPT = `${REXYN_PROJECT_CREATE_VIBE_MARKDOWN} 请基于该技能创建部署项目：先用 AskUserQuestion 选项卡片询问环境、云厂商、计算资源来源（new/import/existing）；不要提供任何预置应用、Profile 或固定资源组合。应用名使用用户输入或项目名，部署 Profile 可选且只能由用户提供。确认后只创建项目元数据；如我同意继续，就在同一对话中调用 ${REXYN_COMPUTE_PROVISION_MARKDOWN} 添加计算资源（HA K3s / 单机 K3s / Docker / 裸机 Linux，可组合、可多次添加），不要要求我切换到 RexynOps Tab；任何付费操作仍须先确认预算与价格。`;

export const REXYN_PROJECT_CREATE_VIBE_MENTION: ComposerMentionPrefill = {
  id: `skill:${REXYN_PROJECT_CREATE_SKILL}`,
  category: "skills",
  label: REXYN_PROJECT_CREATE_SKILL,
  value: REXYN_PROJECT_CREATE_SKILL,
  markdown: REXYN_PROJECT_CREATE_VIBE_MARKDOWN,
};

/**
 * 从零部署 kkRepo 的会话开场。
 *
 * 刻意不引用技能：这条链路的每一步都是 Bridge 的确定性工具（买机、探活、recipe
 * 计划与执行），没有需要临场判断的步骤。写清顺序与费用确认点，比让模型自己挑
 * 技能更稳，也不会在技能未安装时给出一个点不动的 mention。
 */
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
  "rexyn_cloud_save_key",
  "rexyn_cloud_attach_console",
  "rexyn_cloud_task_advance",
  "rexyn_cloud_quote",
  "rexyn_cloud_approve",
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

export const REXYN_KKREPO_DEPLOY_VIBE_PROMPT = `请在腾讯云从零部署一套 fork 版 kkRepo（Rexyn 的制品源），全程留在当前 Vibe 对话，不要要求我切换到 RexynOps Tab。

按下面顺序执行，遇到付费步骤必须先报金额并等我确认：

1. 先用 AskUserQuestion 一次性确认：地域；计算资源来源（新购按量 / 新购包年包月 / 使用已有实例）；实例规格与系统盘；预算上限；SSH 方式（已有私钥路径 / 新建密钥 / 密码）。
2. 凭据：已有 SecretId/SecretKey 就用 rexyn_cloud_save_key 保存并探活（会返回 api=READY/INVALID 与下一步）；没有密钥就走 rexyn_cloud_attach_console 接管控制台，用 api-access 剧本开子账号与密钥，人工步骤我会在窗口里完成，你再用 rexyn_cloud_task_advance 继续。
3. 计算资源：新购先 rexyn_cloud_quote 报价 → 把金额读给我确认 → rexyn_cloud_approve → rexyn_cloud_buy；使用已有实例走 rexyn_cloud_instances 查列表 → rexyn_cloud_adopt 接管。拿到机器后必须 rexyn_machine_probe 探活，探活失败时按返回里的 next_step 字段处理（安全组 22、公网 IP、SSH 用户）。
4. 安装：用 rexyn_deploy_recipes 读取 kkrepo 的输入项 → rexyn_deploy_plan 生成计划（缺 SSH 私钥会停在 BLOCKED，把 next_steps 列表原样告诉我）→ 补齐后 rexyn_deploy_apply 执行，并用 rexyn_deploy_status 跟进步骤。
5. 收尾：告诉我 kkRepo 访问地址、管理员凭据存放位置、项目仓库命名（proj-<slug>-oci/helm/raw）、以及可复制的 registries.yaml 片段；最后提示我可以去「RexynOps → 制品源」做 S-1。

约束：不要在未确认金额时调用 rexyn_cloud_buy；不要跳过探活直接装；安装脚本失败时保留实例并给出重试路径，不要重新买机器。`;