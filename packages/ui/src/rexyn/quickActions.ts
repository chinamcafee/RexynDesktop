import { buildTakeoverPrompt } from "./takeoverPrompt.js";

/**
 * 页面级快捷动作的提示词构造。
 *
 * 单独成文件是为了可被 Node 直接执行验证：这一层没有 React，只有"给定当前云，
 * 三个入口该说什么话"。多云之后最容易出错的也正是这里——把某一朵云写死进
 * 提示词，用户点了就跑到腾讯云去。
 */

export interface OpsVendorContext {
  id: string;
  name: string;
  status: string;
}

export interface OpsQuickAction {
  id: "cloud" | "machine" | "pool";
  label: string;
  hint: string;
  /** 卡片右上角的作用范围；空表示与云无关。 */
  scope?: string;
  prompt: string;
}

const NO_VENDOR_MACHINE =
  "接入一台已有机器：探测可达性、系统与登录方式，登记到机器池并标注可分配给哪个项目。不要假设它来自某朵云；需要补全规格时再问我是哪家。";

const NO_VENDOR_POOL =
  "盘点资源池：先读 /api/cloud/vendors 确认已接管哪些云；如果不止一朵，逐朵盘点再合并，不要只看第一朵。";

/**
 * 构造三个快捷动作。
 *
 * `vendor` 为 null 有两种含义，提示词相同：一朵云都没接管，或者接管了多朵但
 * 用户还没选。两者的正确行为都是"先问"，而不是替用户挑一朵。
 */
/**
 * 本云接入机器。
 *
 * 为什么必须带厂商：接机器要用 SSH 凭据，而凭据是各云自己的。
 * 混在一张跨云清单里接，很容易把 A 云的密钥拿去连 B 云的机器。
 */
export function buildVendorMachinePrompt(vendor: { id: string; name: string }): string {
  return [
    `接入一台属于${vendor.name}的机器（vendor_id=${vendor.id}）。`,
    "",
    `- 先用本云凭据读取实例列表，确认这台机器确实在该账号下；读不到就说明它不属于这朵云，先问我，不要猜。`,
    `- 密钥、实例与机器归属都记在${vendor.name}名下；不要把其它云的同名机器或同 IP 机器认成这一台。`,
    "- 探测 SSH 可达性与系统信息，登记到机器池并标注可分配给哪个部署项目。",
    "- 需要密码或密钥登录时，用 AskUserQuestion 只问一次，不要把整段流程退回给我。",
  ].join("\n");
}

/** 跨云盘点：只出清单，不掺入任何一朵云的接入动作。 */
export function buildPoolPrompt(vendors: Array<{ id: string; name: string }>): string {
  const names = vendors.map((v) => v.name).join("、");
  return [
    vendors.length > 1
      ? `跨云盘点：对每一朵已接管的云（${names}）分别列出实例、未归属资源、重复资源与可回收项，最后合并成一张清单并按云分组标注。`
      : `盘点${names || "当前云"}账号与机器池：列出未归属资源、重复资源与可回收项，给出收编或回收建议。`,
    "",
    "这一步只产出清单与建议，不执行接入、不改动任何云上的资源。",
    "清单要能让下一个人据此决定：哪台机器归哪个部署项目、哪些可以回收。",
  ].join("\n");
}

export function buildQuickActions(vendor: OpsVendorContext | null, count: number): OpsQuickAction[] {
  const cloudPrompt = !vendor
    ? buildTakeoverPrompt(null)
    : vendor.status === "READY"
      ? `核对我的${vendor.name}账号（vendor_id=${vendor.id}）：先调用探活；正常就只报告状态，不要重建；密钥失效则走 api-repair，按控制台事实判断轮换密钥还是重建子账号。只操作这一朵云。`
      : vendor.status === "DEGRADED"
        ? // 降级通常是网络或厂商 API 不可达：这时让用户重新授权是误诊。
          `复核我的${vendor.name}账号（vendor_id=${vendor.id}，当前状态 DEGRADED）：先重新探活一次；如果只是网络或厂商 API 不可达，说明情况并等待恢复，不要重新授权、不要重建子账号；只有探活明确返回鉴权失败才转 api-repair。只操作这一朵云。`
        : vendor.status === "NEEDS_LOGIN"
          ? // 密钥被拒：先判断子账号是否还在，存在就轮换，不存在才重建。
            `修复我的${vendor.name}账号（vendor_id=${vendor.id}，当前状态 NEEDS_LOGIN）：调用 POST /api/cloud/credentials/repair 拿到 api-repair 任务，在控制台确认子账号是否还在——存在就轮换密钥，丢失才重建并补最小权限与财务策略。不要直接重建。只操作这一朵云。`
          : buildTakeoverPrompt({ id: vendor.id, name: vendor.name, status: vendor.status });

  const machinePrompt = vendor
    ? `接入一台已有机器：探测可达性、系统与登录方式，登记到机器池并标注可分配给哪个项目。如果这台机器来自${vendor.name}（vendor_id=${vendor.id}），先用该云账号读取实例信息补全规格与地域；如果它不属于任何云，不要假设云厂商。`
    : NO_VENDOR_MACHINE;

  const cloudScope = vendor ? vendor.name : count > 1 ? "未选择" : "待选择云";
  const poolScope = count > 1 ? "跨云" : vendor ? vendor.name : "待选择云";
  const poolPrompt =
    count > 1
      ? `跨云盘点：对每一朵已接管的云分别列出账户下的实例、未归属资源、重复资源与可回收项，最后合并成一张清单并按云分组标注；不要只盘${vendor ? vendor.name : "第一朵"}。`
      : vendor
        ? `盘点${vendor.name}账号与机器池：列出未归属资源、重复资源与可回收项，给出收编或回收建议。只操作这一朵云。`
        : NO_VENDOR_POOL;

  return [
    {
      id: "cloud",
      label: "接管云账号",
      hint: vendor ? "登录控制台建角色 + 临时凭证" : "多朵云时 Agent 会先问你要哪一朵",
      scope: cloudScope,
      prompt: cloudPrompt,
    },
    {
      id: "machine",
      label: "接入机器",
      hint: "探测已有主机并登记到机器池",
      prompt: machinePrompt,
    },
    {
      id: "pool",
      label: "盘点资源池",
      hint: count > 1 ? "逐朵云盘点，再合并成一张清单" : "找出未归属与可回收资源",
      scope: poolScope,
      prompt: poolPrompt,
    },
  ];
}

/** 补齐权限：把权限差集变成可执行的会话任务。 */
export function buildGrantPrompt(input: {
  vendorName: string;
  vendorId: string;
  identityName: string;
  capability: string;
  missing: string[];
}): string {
  return [
    `给${input.vendorName}的子身份 ${input.identityName} 补权限（vendor_id=${input.vendorId}）。`,
    "",
    `目标能力：${input.capability}`,
    `缺失动作：${input.missing.join("、") || "（无，已经具备）"}`,
    "",
    "- 先调 GET /api/cloud/vendors/<vendor>/permissions?for=<capability> 复核差集；",
    "- 策略文档不要自己拼：调 GET /api/providers/<vendor>/cam-policy?profile=provision 取；",
    "- 授权只能由引导身份执行，且需要已登录的受控控制台会话；没有就先 attach，不要离线改；",
    "- 控制台绑完后，把事实写回来：POST /api/cloud/vendors/<vendor>/grants/apply" +
      "（body：{identity_id, capability, actions, actor:\"bootstrap\"}）——不写回，差集永远不归零；",
    "- 回写响应里 verified=true 才算完成；控制台提示成功不算。",
  ].join("\n");
}
