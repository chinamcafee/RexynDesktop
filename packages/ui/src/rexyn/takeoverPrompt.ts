/** 当前注册表和云包负责提供身份词汇、角色、控制台入口与授权建议。 */
export interface TakeoverVendor {
  id: string;
  name: string;
  status?: string;
}
export interface TakeoverCapabilities {
  skills: readonly string[];
  tools: readonly string[];
}

export function buildTakeoverCapabilities(_vendor: TakeoverVendor | null): TakeoverCapabilities {
  return {
    skills: ["control-browser", "human-verification", "rexyn-compute-provision"],
    tools: [
      "AskUserQuestion",
      "rexyn_console_takeover",
      "rexyn_cloud_attach_console",
      "rexyn_cloud_task_advance",
      "rexyn_cloud_vendors",
      "rexyn_cloud_tools",
      "rexyn_cloud_identities",
      "rexyn_cloud_identity_register",
      "rexyn_cloud_grant",
      "rexyn_cloud_grants_sync",
    ],
  };
}
export function buildTakeoverPrompt(vendor: TakeoverVendor | null): string {
  return [
    vendor
      ? `接管或核对我的${vendor.name}账号（vendor_id=${vendor.id}）。只使用本次选择的云。`
      : "先加载当前注册的云厂商目录，用 AskUserQuestion 让我选定一朵云。不能擅自选用第一个账号。",
    "使用 rexyn_cloud_vendors、rexyn_cloud_tools 和 rexyn_cloud_identities 核对云、现有身份与支持能力。在原会话用 rexyn_console_takeover 取得本云流程、角色名称和控制台入口。只读能力仅核实已有身份。",
    "如需登录，用 rexyn_cloud_attach_console 打开内置浏览器。本人在页面完成验证后用 rexyn_cloud_task_advance 请求复核，不在聊天中传递验证码、令牌或密钥。",
    "按 $rexyn-compute-provision 和 $control-browser 检查当前受管网页。仅处理已批准的目标和最小授权，输入结果未知先回读，不切换通道重放。",
    "只使用角色与临时票据。引导身份只允许换票，不创建主账号密钥。已有身份不重复登记。由受管工具校验换票后的实际主体与权限，报告已核验结果及具体缺口。",
  ].join("\n");
}
