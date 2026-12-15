/**
 * RexynOps 可用的工具目录。
 *
 * 这里维护的是「用户能看见并插入」的工具清单，而不是运行时真实注册表：
 * MCP 工具的权威来源在 Bridge（`rexyn-mcp.mjs`），内置工具在 Agent 侧。
 * 面板需要在没有会话、没有连接的情况下也能搜索，所以先落一份静态目录；
 * 名字与 MCP server 保持一致，改工具时两边一起改（或后续换成动态发现）。
 */

export type RexynToolGroup = "mcp" | "builtin";

export interface RexynToolEntry {
  name: string;
  group: RexynToolGroup;
  /** 面板与 chip 的描述；写“它能做什么”，不写实现细节。 */
  description: string;
}

export const REXYN_TOOL_CATALOG: readonly RexynToolEntry[] = [
  {name:"rexyn_access_list",group:"builtin",description:"核对受托会话与可见服务"},
  {name:"rexyn_access_preview",group:"builtin",description:"预检委托范围"},
  {name:"rexyn_access_open",group:"builtin",description:"接入已授权连接"},
  {name:"rexyn_access_inspect",group:"builtin",description:"受限查询"},
  {name:"rexyn_access_status",group:"builtin",description:"查看访问状态"},
  {name:"rexyn_access_release",group:"builtin",description:"释放受托访问"},
  // ---- MCP：制品源与机器 ----
  { name: "rexyn_cloud_tools", group: "mcp", description: "核验内置云工具与支持范围" },
  { name: "rexyn_cloud_identities", group: "mcp", description: "读取已接管云身份" },
  { name: "rexyn_cloud_identity_register", group: "mcp", description: "登记指定身份并核对角色" },
  { name: "rexyn_cloud_discover", group: "mcp", description: "盘点可用区、机型与网络" },
  { name: "rexyn_cloud_grant", group: "mcp", description: "在当前范围核对授权缺口" },
  { name: "rexyn_cloud_grants_sync", group: "mcp", description: "同步实际生效的身份权限" },
  { name: "rexyn_cloud_vendors", group: "mcp", description: "查看云厂商状态、能力矩阵与下一步" },
  { name: "rexyn_cloud_save_key", group: "mcp", description: "保存 SecretId/SecretKey 并立即探活" },
  { name: "rexyn_cloud_attach_console", group: "mcp", description: "把控制台开在右侧浏览器面板，供你登录授权" },
  { name: "rexyn_console_takeover", group: "mcp", description: "取建身份流程：建角色→绑策略→建引导凭据→验证换票" },
  { name: "rexyn_cloud_task_advance", group: "mcp", description: "人工步骤完成后推进控制台任务" },
  { name: "rexyn_cloud_instances", group: "mcp", description: "列出账号下已有实例" },
  { name: "rexyn_cloud_adopt", group: "mcp", description: "把已有实例接管为可 SSH 的机器" },
  { name: "rexyn_cloud_quote", group: "mcp", description: "云服务器报价，不扣费" },
  { name: "rexyn_cloud_approve", group: "mcp", description: "审批一次报价，签发回执" },
  { name: "rexyn_cloud_buy", group: "mcp", description: "按已审批报价购买并登记机器" },
  { name: "rexyn_machine_list", group: "mcp", description: "列出已登记的机器" },
  { name: "rexyn_machine_probe", group: "mcp", description: "探活：SSH 可达性与系统信息" },
  { name: "rexyn_deploy_recipes", group: "mcp", description: "列出可安装的 recipe 与输入项" },
  { name: "rexyn_deploy_plan", group: "mcp", description: "生成部署计划并做前置检查" },
  { name: "rexyn_deploy_approve", group: "mcp", description: "审批部署计划" },
  { name: "rexyn_deploy_apply", group: "mcp", description: "执行部署（可断点续跑）" },
  { name: "rexyn_deploy_status", group: "mcp", description: "查看部署进度与步骤证据" },
  { name: "rexyn_workspace_list", group: "mcp", description: "核对部署项目和环境归属" },
  { name: "rexyn_workspace_orders", group: "mcp", description: "查看原部署的采购回执" },
  { name: "rexyn_order_reconcile", group: "mcp", description: "核对原订单与机器登记，不重新购买" },
  { name: "rexyn_lifecycle_timing", group: "mcp", description: "查看部署与退役的耗时和等待时间" },
  { name: "rexyn_delivery_intake", group: "mcp", description: "在原环境确认计费、预算、地域与 SSH" },
  { name: "rexyn_retirement_plan", group: "mcp", description: "预览部署退役与关联回收" },
  { name: "rexyn_retirement_status", group: "mcp", description: "核对退役进度和保留项" },
  { name: "rexyn_delivery_preflight", group: "mcp", description: "只读检查主机、订单、镜像和安装回执" },
  { name: "rexyn_delivery_start", group: "mcp", description: "发起完整交付或独立阶段" },
  { name: "rexyn_delivery_status", group: "mcp", description: "查询交付进度与核验回执" },
  { name: "rexyn_delivery_resume", group: "mcp", description: "按原范围恢复交付" },
  { name: "rexyn_kkrepo_bootstrap", group: "mcp", description: "单独初始化制品源并验证" },
  { name: "rexyn_artifact_source", group: "mcp", description: "按安装回执核验制品源" },
  // ---- MCP：项目依赖 ----
  { name: "rexyn_project_dependencies", group: "mcp", description: "查看项目依赖：上游、下游、已发布服务" },
  { name: "rexyn_project_providers", group: "mcp", description: "列出某个能力的候选提供方项目" },
  { name: "rexyn_project_bind_dependency", group: "mcp", description: "把项目绑定到选定的提供方" },
  { name: "rexyn_project_publish_service", group: "mcp", description: "发布项目已部署的能力与凭据引用" },
  { name: "rexyn_vault_import", group: "mcp", description: "把本机密钥/文件收进凭据保险箱" },
  { name: "rexyn_vault_record", group: "mcp", description: "把登录凭据记录到凭据保险箱" },
  // ---- 内置：Agent 自带 ----
  { name: "AskUserQuestion", group: "builtin", description: "用选项卡片向用户确认，避免自由文本歧义" },
] as const;

export function classifyToolGroup(name: string): RexynToolGroup {
  return REXYN_TOOL_CATALOG.find((tool) => tool.name === name)?.group ?? "mcp";
}
