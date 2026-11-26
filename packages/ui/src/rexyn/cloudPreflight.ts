/**
 * 会话开场前的云权限预检。
 *
 * 「部署 kkRepo」这条链路的第一硬前置是腾讯云权限：没有密钥就既不能询价也不能买机，
 * 而登录只能由人在窗口里完成。等模型自己读到这一步再开窗口，中间会先发生一堆没有
 * 产出的调研（读仓库、翻历史会话、核对工具清单）。所以在开会话的同时由界面直接把
 * 控制台窗口打开：用户看到的第一件东西就是登录页，模型进第一轮时窗口已经在等他了。
 *
 * 排队的是 api-access 剧本，不是裸窗口：剧本第一步就是「登录（人工）」，登录完成后
 * 模型调一次 rexyn_cloud_task_advance，剩下的「建子账号 → 授权 → 签发密钥」由桌面
 * 执行器在同一个窗口里跑完，凭据直接进本地凭据库。
 *
 * Bridge 侧对同一厂商 + 同一剧本是幂等的，所以这里不需要先查任务队列：
 * 重复调用只会拿回同一个任务，不会多开窗口。
 */

import { bridge } from "./bridge.js";

/** 与 access.VendorState 同名；只取判断要不要开窗所需的那一个字段。 */
interface VendorState {
  status?: string;
}

/** 这些状态下 API 通道本身可用，开控制台不会让链路更快。 */
const API_USABLE_STATES = new Set(["READY", "DEGRADED"]);

/** 厂商本身不可用（未启用/未编译进包）：开窗也不会改变什么，别打扰用户。 */
const VENDOR_UNUSABLE_STATES = new Set(["BLOCKED"]);

export type CloudAccessPreflight =
  | "api-ready"
  | "console-opened"
  | "console-pending"
  | "unavailable";

export async function ensureVendorConsole(vendorId = "tencent"): Promise<CloudAccessPreflight> {
  try {
    const { vendor } = await bridge<{ vendor?: VendorState }>(
      `/api/cloud/vendors?id=${encodeURIComponent(vendorId)}`,
    );
    if (vendor?.status && API_USABLE_STATES.has(vendor.status)) {
      return "api-ready";
    }
    if (vendor?.status && VENDOR_UNUSABLE_STATES.has(vendor.status)) {
      return "unavailable";
    }

    const { task } = await bridge<{ task?: { status?: string } }>(
      "/api/cloud/console/attach",
      "POST",
      { vendor_id: vendorId, playbook_id: "api-access", actor: "desktop" },
    );
    // 服务端幂等：拿回的若是已经等人工的任务，说明窗口本来就开着。
    return task?.status === "AWAITING_OPERATOR" ? "console-pending" : "console-opened";
  } catch {
    // Bridge 没起、厂商没登记、窗口创建失败——都不能挡住开场会话：
    // 提示词里那条「先解决云权限」会在第一轮再试一次。
    return "unavailable";
  }
}
