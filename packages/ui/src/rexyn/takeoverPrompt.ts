/**
 * 「接管云」的会话预填词。
 *
 * 为什么按厂商分别写：两家云对同一个概念的叫法不同（RAM 角色 / CAM 角色），
 * 控制台入口、策略名、临时凭证接口也不一样。用一句通用话术，Agent 会在
 * 第一步就把"创建子账号并开启编程访问"当成目标——那正是我们已经废弃的旧模型。
 *
 * 三条贯穿所有厂商的约束写进每一份提示词，而不是靠 Agent 自己想起来：
 *   1. 只建「角色 + 临时凭证」，不建带业务权限的永久子身份；
 *   2. 先取流程（rexyn_console_takeover）再动手，不凭记忆拼步骤；
 *   3. 最后必须验证换票，没验证不算完成。
 */

export interface TakeoverVendor {
  id: string;
  name: string;
  status?: string;
}

interface VendorBrief {
  /** 控制台入口，用户在这里登录。 */
  consolePath: string;
  /** 角色叫法。 */
  role: string;
  /** 引导用户的叫法与"只授什么策略"。 */
  bootstrap: string;
  /** 角色该绑的最小权限策略。 */
  rolePolicy: string;
}

const VENDOR_BRIEFS: Record<string, VendorBrief> = {
  aliyun: {
    consolePath: "RAM 控制台（ram.console.aliyun.com）",
    role: "RAM 角色",
    bootstrap: "RAM 用户，只授 AliyunSTSAssumeRoleAccess（只能扮演角色）",
    rolePolicy: "AliyunECSReadOnlyAccess（只读起步，采购写权限按需再加）",
  },
  tencent: {
    consolePath: "访问管理控制台（console.cloud.tencent.com/cam）",
    role: "CAM 角色",
    bootstrap: "CAM 子用户，只授「角色扮演」相关策略，不给任何业务权限",
    rolePolicy: "QcloudECSReadOnlyAccess（只读起步）",
  },
};

const SHARED_RULES = [
  "先调用 rexyn_console_takeover 拿到该厂商的建身份流程，按返回的步骤顺序执行，不要凭记忆拼步骤。",
  "通道用 $control-browser（Browser Use）优先；只有在找不到元素 / 不可交互 / 被遮挡 / 超时 / 快照过期时切 Computer Use 兜底（cuaClick / cuaType），Computer Use 也失败就停下来问我。",
  "提交与「发送验证码」各只允许点一次：连点会触发风控锁定，失败就停下来等我。",
  "需要短信验证码时：你点「发送验证码」，然后只问我那 6 位数字，我提供后你回填并提交。",
  "图形验证码你自己解：抓图 → 用当前配置的多模态模型识别 → 回填；不认可可换一张再试一次，两次不过就问我。",
  "绝不创建带业务权限的永久子身份，也不建主账号密钥。",
  "最后一步必须验证换票（AssumeRole 一次并确认拿到的是角色身份）；没验证通过就不要说「已接管」。",
];

/**
 * 接管会话要启用的能力。**必须与提示词文本里出现的名字一致**：
 * chips 是按这份清单渲染的，文本提到却没进清单的名字会退化成纯文本，
 * 看起来就像"样式丢了"。
 */
export interface TakeoverCapabilities {
  skills: readonly string[];
  tools: readonly string[];
}

const BASE_SKILLS = ["control-browser", "human-verification", "rexyn-compute-provision"] as const;
const BASE_TOOLS = [
  "AskUserQuestion",
  "rexyn_console_takeover",
  "rexyn_cloud_attach_console",
  "rexyn_cloud_task_advance",
  "rexyn_cloud_vendors",
  "rexyn_cloud_save_key",
] as const;

/**
 * 按厂商给能力。目前两家的工具面相同，差异集中在"用哪套词汇/入口"，
 * 所以这里先共用基础集；将来某家需要额外能力（例如独立的财务策略工具），
 * 在这里加一条覆盖即可，界面与会话都不需要改。
 */
export function buildTakeoverCapabilities(vendor: TakeoverVendor | null): TakeoverCapabilities {
  const overrides: Record<string, Partial<TakeoverCapabilities>> = {
    // 预留位：阿里云/腾讯云若需要各自专属技能，在这里声明
  };
  const override = vendor ? overrides[vendor.id] : undefined;
  return {
    skills: override?.skills ?? BASE_SKILLS,
    tools: override?.tools ?? BASE_TOOLS,
  };
}

export function buildTakeoverPrompt(vendor: TakeoverVendor | null): string {
  if (!vendor) {
    return [
      "我要接管一朵公有云账号，但当前还没有选中具体是哪一朵。",
      "先问我选腾讯云还是阿里云（本次只接管一朵），再按下面的规则继续：",
      ...SHARED_RULES.map((rule) => `- ${rule}`),
    ].join("\n");
  }

  const brief = VENDOR_BRIEFS[vendor.id];
  const statusHint =
    vendor.status === "READY"
      ? "我的账号当前已有可用凭据：如果探活正常，只需迁移到角色 + 临时凭证，不要重建角色。"
      : vendor.status === "NEEDS_LOGIN"
        ? "我的旧凭据已被拒绝：按角色 + 临时凭证重建，不要沿用旧的长期密钥。"
        : "我的账号还没有可用凭据。";

  if (!brief) {
    return [
      `接管我的${vendor.name}账号（vendor_id=${vendor.id}）。${statusHint}`,
      "",
      "目标：创建一个承载最小权限的角色，再建一把只能换取临时凭证的引导凭据；不建带业务权限的永久子身份。",
      "",
      ...SHARED_RULES.map((rule) => `- ${rule}`),
    ].join("\n");
  }

  return [
    `接管我的${vendor.name}账号（vendor_id=${vendor.id}）。${statusHint}`,
    "",
    "步骤：",
    `- 先调用 rexyn_cloud_attach_console 把${brief.consolePath}开在右侧「浏览器」面板，我在那里完成登录与 MFA；登录态留在该标签页，之后你在同一个标签页里继续，不要新开窗口。`,
    `- 然后调用 rexyn_console_takeover 取流程，按顺序执行：建 ${brief.role}（绑 ${brief.rolePolicy}）→ 建引导 ${brief.bootstrap} → 建密钥 → 收起多余权限 → 验证换票。`,
    "",
    "硬约束：",
    ...SHARED_RULES.map((rule) => `- ${rule}`),
    "",
    "做完之后报告：角色标识、引导凭据的来源、换票验证结果，以及我还有哪些权限被收窄了。",
  ].join("\n");
}
