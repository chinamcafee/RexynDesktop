import type { ReactNode } from "react";
import type { Lease } from "@/rexyn/access/rexynAccessStore.js";
import { problem } from "@/rexyn/access/useRexynAccess.js";
const states: Record<string, string> = {
  opening: "建立中",
  verifying: "验证中",
  ready: "可用",
  unknown: "待核对",
  closed: "已关闭",
  closing: "回收中",
  cleanup_pending: "待清理",
  stale: "目标有变",
  disabled: "已停用",
  retired: "已退役",
  enabled: "未连接",
  failed: "失败",
  succeeded: "完成",
  revoked: "已撤销",
  expired: "已到期",
  interrupted: "连接中断",
  desktop_offline: "桌面失联",
  transport_lost: "通路中断",
  human: "人工接管",
  reconciling: "交还核对",
  managed: "自动管理",
  approved: "已批准",
  held: "使用中",
  released: "已回收",
  not_owned: "无需回收",
  shared: "共享中",
};
export const actions: Record<string, string> = {
  entries: "登记服务",
  previews: "核对范围",
  "access-plans": "提交审批",
  decisions: "审批决定",
  open: "建立连接",
  verify: "核验目标",
  verified: "服务验证",
  leases: "访问授权",
  "leases.close": "关闭请求",
  "leases.bindings": "绑定客户端",
  "bindings.invoke": "受控查询",
  "bindings.detach": "撤销绑定",
  "controls.acquire": "申请接管",
  "controls.return": "交还控制",
  closed_by_operator: "结束连接",
};
export function label(state: string) {
  return states[state] ?? problem(state);
}
export function time(v: string) {
  return new Date(v).toLocaleTimeString("zh-CN", { hour12: false });
}
export function status(l: Lease) {
  if (l.state === "ready" && Date.parse(l.expiresAt) <= Date.now()) return "已到期";
  if (l.state === "ready" && l.verifiedLevel === "transport") return "仅端口可达";
  return label(l.state);
}
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 text-ui-sm">
      <dt className="shrink-0 text-foreground-subtle">{name}</dt>
      <dd className="break-all text-right">{children}</dd>
    </div>
  );
}
export type Confirm = {
  title: string;
  detail: string;
  label: string;
  apply: () => Promise<void>;
};
