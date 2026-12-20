import type { ReactNode, KeyboardEvent } from "react";
import type { Lease } from "@/rexyn/access/rexynAccessStore.js";
import { problem } from "@/rexyn/access/useRexynAccess.js";
const states: Record<string, string> = {
  verified: "已核验",
  pending_review: "待审批",
  delegation_required: "需要委托",
  rejected: "已拒绝",
  releasing: "回收中",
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
  denied: "已拒绝",
  succeeded: "完成",
  revoked: "已撤销",
  expired: "已到期",
  interrupted: "连接中断",
  desktop_offline: "桌面失联",
  suspend: "原连接已随设备暂停回收，请重新预检",
  resume: "恢复后请重新预检",
  clock_changed: "系统时间变化，原连接已回收",
  transport_lost: "通路中断",
  human: "人工接管",
  freezing: "等待停写",
  detached: "已退出托管",
  reconciling: "交还核对",
  managed: "自动管理",
  approved: "已批准",
  held: "使用中",
  external: "外部已有",
  released: "已回收",
  not_owned: "无需回收",
  shared: "共享中",
};
export const actions: Record<string, string> = {
  "tools.list": "查看会话委托",
  "tools.status": "查询委托状态",
  "tools.inspect": "受控查询",
  "tools.open": "申请只读访问",
  "tools.preview": "核对已授权访问",
  "tools.release": "释放委托",
  "leases.drafts": "准备访问草稿",
  "requests.dismiss": "拒绝申请",
  "leases.renew": "连接续期",
  "bindings.launch": "启动客户端",
  "bindings.create": "创建使用者",
  "leases.reconcile": "核对回收",
  "entries.retire": "退役条目",
  "debug.request": "联调请求",
  entries: "登记服务",
  previews: "核对范围",
  "network-plans": "申请临时入站",
  cleanup: "核对回收",
  "access-plans": "提交审批",
  decisions: "审批决定",
  open: "建立连接",
  verify: "核验目标",
  verified: "服务验证",
  leases: "访问授权",
  "leases.close": "关闭请求",
  "tunnels.start": "启动 SSH 隧道",
  "tunnels.stop": "停止 SSH 隧道",
  "leases.bindings": "绑定客户端",
  "bindings.invoke": "受控查询",
  "bindings.detach": "撤销绑定",
  "controls.freeze": "预留控制权",
  "controls.pause": "暂停写入",
  "controls.grant": "确认人工权限",
  "controls.fence": "停用旧写入者",
  "controls.adopt": "采纳现状",
  "controls.rejoin": "重新核对托管",
  "controls.detach": "退出托管",
  "controls.revoke": "收回人工权限",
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
      <dt className="max-w-[48%] shrink-0 break-all text-foreground-subtle">{name}</dt>
      <dd className="break-all text-right">{children}</dd>
    </div>
  );
}
export type Confirm = {
  impact?: { id: string; version: number; generation: number };
  title: string;
  detail: string;
  label: string;
  apply: () => Promise<void>;
};

/** Only for view-selection controls. Never apply keyboard activation to actions. */
export function moveAccessFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLButtonElement))
    return;
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > button[aria-pressed]:enabled"),
  );
  const index = tabs.indexOf(event.target);
  if (index < 0) return;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (index + tabs.length + (event.key === "ArrowLeft" ? -1 : 1)) % tabs.length;
  event.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}
