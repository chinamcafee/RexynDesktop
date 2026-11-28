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