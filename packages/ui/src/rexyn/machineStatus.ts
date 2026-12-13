import { useEffect, useState } from "react";
import { bridgeText } from "./bridge.js";
import type { Tone } from "./workbench/cards.js";

export interface MachineTarget {
  id: string;
  name: string;
  source: string;
  vendor_id?: string;
  region?: string;
  instance_id?: string;
  host: string;
  port: number;
  user: string;
  auth_kind: string;
  status: string;
  project_id?: string;
  deployment_id?: string;
  identity_id?: string;
  environment_id?: string;
  last_probe_at?: string;
  last_error?: string;
  facts?: Record<string, string>;
}

interface CloudCheck {
  state: string;
  reason?: string;
}
export interface MachineList {
  machines: MachineTarget[];
  cloud_checks?: Record<string, CloudCheck>;
}
export interface ProbeCheck {
  name: string;
  status: string;
  detail: string;
  next_step?: string;
}
export interface ProbeReport {
  ok: boolean;
  checks: ProbeCheck[];
}

export function readReport(id: string, input: unknown): ProbeReport | undefined {
  if (!input || typeof input !== "object") return;
  const body = input as { target_id?: unknown; ok?: unknown; checks?: unknown };
  if (
    body.target_id !== id ||
    typeof body.ok !== "boolean" ||
    !Array.isArray(body.checks) ||
    !body.checks.length
  )
    return;
  const checks: ProbeCheck[] = [];
  for (const raw of body.checks) {
    if (!raw || typeof raw !== "object") return;
    const name = bridgeText(raw.name);
    const status = bridgeText(raw.status);
    if (!name || !["PASS", "FAIL", "WARN"].includes(status)) return;
    checks.push({
      name,
      status,
      detail: bridgeText(raw.detail),
      next_step: bridgeText(raw.next_step) || bridgeText(raw.nextStep),
    });
  }
  if (
    body.ok &&
    (checks.some((item) => item.status === "FAIL") ||
      !checks.some((item) => item.name === "ssh" && item.status === "PASS"))
  )
    return;
  return { ok: body.ok, checks };
}

export type MachineBadge = { label: string; tone: Tone };
type Inventory = { review: boolean; canProbe: boolean; label: string; hint?: string };
export function inventoryOf(machine: MachineTarget, check: CloudCheck | undefined): Inventory {
  if (!machine.instance_id && !["ADOPTED", "PURCHASED"].includes(machine.source)) {
    return { review: false, canProbe: true, label: "手工登记" };
  }
  switch (check?.state) {
    case "matched":
      return { review: false, canProbe: true, label: "云端运行中" };
    case "inactive":
      return { review: false, canProbe: false, label: "实例未运行", hint: "确认实例运行后刷新" };
    case "missing":
      return {
        review: true,
        canProbe: false,
        label: "云端未找到",
        hint: "当前身份在该地域未找到此实例。请核对实例 ID 和可见范围。",
      };
    case "address_changed":
      return {
        review: true,
        canProbe: false,
        label: "地址已变化",
        hint: "登记地址与云端不符。请核对实例并重新接入。",
      };
    default: {
      const reason = check?.reason;
      if (reason === "timeout")
        return {
          review: true,
          canProbe: false,
          label: "核对超时",
          hint: "请检查到云接口的网络连接，然后刷新。",
        };
      if (reason === "identity")
        return {
          review: true,
          canProbe: false,
          label: "身份待核对",
          hint: "请在「身份」核对登记时的云身份和项目归属。",
        };
      if (reason === "authorization")
        return {
          review: true,
          canProbe: false,
          label: "授权待核对",
          hint: "请核对云身份、凭据状态和读取实例的权限。",
        };
      if (reason === "address" || reason === "scope")
        return {
          review: true,
          canProbe: false,
          label: "资料不完整",
          hint: "请核对地域、实例 ID 和 SSH 地址。",
        };
      return {
        review: true,
        canProbe: false,
        label: "未能核对",
        hint: check ? "请检查网络和云账号状态，然后刷新。" : "请更新 Bridge 后刷新机器池。",
      };
    }
  }
}

// 云端清单只能确认登记关系。统计和卡片必须使用同一 SSH 状态，不能把历史成功一直标绿。
export function sshBadge(
  machine: Pick<MachineTarget, "status" | "last_probe_at">,
  now: number,
): MachineBadge {
  const stamp = Date.parse(machine.last_probe_at ?? "");
  const elapsed = now - stamp;
  if (
    (machine.status === "REACHABLE" || machine.status === "READY") &&
    elapsed >= 0 &&
    elapsed < 5 * 60_000
  ) {
    return { label: "SSH 可达", tone: "success" };
  }
  if (machine.status === "UNREACHABLE") return { label: "SSH 不可达", tone: "danger" };
  return { label: "待探活", tone: "neutral" };
}

export function useProbeClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const handle = window.setInterval(tick, 5000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(handle);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return now;
}
