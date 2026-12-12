import { useEffect, useCallback, useRef, useState } from "react";
import type { AccessFocus, AccessSnapshot } from "@/rexyn/access/rexynAccessStore.js";
import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import "@/rexyn/bridge.js";

const problems: Record<string, string> = {
  delegation_expired: "委托已失效，请重新核对实际会话。",
  preview_expired: "预览已到期，请重新预检。",
  lease_expired: "连接已到期，请重新预检。",
  cursor_expired: "记录已更新，请重新读取。",
  credential_lost: "凭据已失效",
  verification_lost: "目标核验已失效",
  resource_mismatch: "资源与当前项目或环境不符",
  service_auth_required: "缺少受限访问身份",
  source_unavailable: "受信目录暂不可用",
  not_approved: "缺少本次访问的有效批准。",
  request_conflict: "同一操作的参数已变化，请核对记录。",
  unsupported_protocol: "当前协议仅支持查看",
  desktop_required: "需要受管桌面连接。检查 Bridge 版本和设备身份。",
  forbidden: "当前身份未获授权。请核对项目成员和会话权限。",
  target_mismatch: "目标身份不符。请先核对部署记录。",
  stale_revision: "目标或使用者发生变化。请重新核对。",
  network_unknown: "规则状态待核对。请在待清理中核对归属，勿重复提交。",
  network_plan_required: "需要独立的网络授权。",
  capability_not_wired: "当前目标缺少安全执行与回收能力。",
  lease_generation_conflict: "连接已经换代。请刷新后选择。",
  probe_failed: "探测未通过，请检查服务状态。",
  port_busy: "本机端口已占用。请选择弹性端口。",
  host_untrusted: "登录主机身份未核验。",
  untrusted_config: "请核对受信配置与文件权限。",
  writer_unconfirmed: "写入者回执待核对，自动写入仍冻结。",
  writer_in_flight: "等待在途操作结束。",
  writer_expired: "人工写入已到期，请核对差异。",
  control_conflict: "有在途操作或控制权冲突。请先核对。",
  service_identity_required: "需核实服务身份",
  source_conflict: "多个来源不一致",
  target_incomplete: "缺少目标绑定",
  debug_unavailable: "请核对回环来源、路由前缀与短期测试身份。",
  device_suspended: "设备处于休眠状态，等待桌面恢复。",
  draining: "当前只允许回查、撤销和核销。",
  service_denied: "服务拒绝访问。请核对只读身份。",
  service_unavailable: "服务声明已变更，请核对绑定。",
  vault_reference_invalid: "保险箱条目或归属无法核验",
  client_limit: "已到使用者数量上限，请先撤销闲置绑定。",
  path_unavailable: "连接路径不可用",
};
export function problem(code: string) {
  return Object.hasOwn(problems, code) ? problems[code] : "状态待核对";
}
type Payload = Record<string, unknown>;
export async function accessRequest<T>(path: string, body?: Payload, method?: "PATCH"): Promise<T> {
  const host = window.rexyn;
  if (!host) throw Error("当前窗口未连接桌面 Bridge");
  const r = await host
    .request({
      path: "/api/v2/" + path,
      method: method ?? (body ? "POST" : "GET"),
      body,
    })
    .catch(() => {
      throw Error(body ? "操作结果待核对，请刷新记录" : "无法连接本机 Bridge，请检查桌面连接");
    });
  if (!r.status) throw Error("操作结果待核对，请刷新记录");
  let value;
  try {
    value = JSON.parse(r.body);
  } catch {
    throw Error("当前 Bridge 未提供访问能力，请检查版本");
  }
  if (r.status < 200 || r.status >= 300) {
    const error = value?.error ?? value;
    const code = error?.code;
    // 后端响应可能来自旧版本或中间代理。仅映射已知错误，不能把 message/nextStep 原文放进页面。
    if (typeof code === "string" && Object.hasOwn(problems, code)) throw Error(problems[code]);
    if (body && r.status >= 500) throw Error("操作结果待核对，请刷新记录");
    if (r.status === 404 && !body) throw Error("当前 Bridge 未提供访问能力，请检查版本");
    throw Error("访问失败，请检查版本与身份");
  }
  if (!value || typeof value !== "object") throw Error("返回数据不完整，请重新核对");
  return value as T;
}
export async function locateAccess(ref: { grantRef: string }, projectId: string) {
  const result = await accessRequest<{ items: AccessFocus[] }>("access/resolve", {
    ...ref,
    requestId: crypto.randomUUID(),
  });
  const hit = result.items?.[0];
  if (
    !Array.isArray(result.items) ||
    result.items.length !== 1 ||
    !hit ||
    hit.approvalId !== ref.grantRef ||
    hit.projectId !== projectId ||
    !hit.environmentId ||
    !hit.entryId
  )
    throw Error("无法核验待办范围");
  return hit;
}
export function useRexynAccess(project: string, env: string) {
  const base = "projects/" + encodeURIComponent(project) + "/environments/" + encodeURIComponent(env) + "/access/";
  const [snapshot, setSnapshot] = useState<AccessSnapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const watermark = useRef(0);
  const valid = useRef(true);
  const locked = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const [next, capabilities] = await Promise.all([
        accessRequest<AccessSnapshot>(base + "snapshot"),
        accessRequest<{
          desktop?: boolean;
          externalWriters?: boolean;
          desktopClients?: string[];
          version: number;
          suspended?: boolean;
          draining?: boolean;
        }>("access/capabilities"),
      ]);
      if (capabilities.version !== 1) throw Error("旧版 Bridge 不支持当前访问协议，请升级后重试");
      if (capabilities.desktop !== true) throw Error("需要受管桌面连接，请核对设备身份");
      if (next.projectId !== project || next.environmentId !== env) throw Error("项目或环境不匹配，请重新选择");
      if (
        ![next.entries, next.candidates, next.leases, next.plans, next.sessions].every(Array.isArray) ||
        !Number.isSafeInteger(next.eventWatermark) ||
        next.eventWatermark < 0 ||
        (next.events != null && !Array.isArray(next.events)) ||
        ![...next.entries, ...next.candidates].every(
          (v) => v && typeof v.id === "string" && v.id && typeof v.name === "string" && typeof v.protocol === "string",
        ) ||
        !next.leases.every(
          (l) =>
            l &&
            l.entryId &&
            l.leaseId &&
            Number.isSafeInteger(l.generation) &&
            Number.isSafeInteger(l.version) &&
            Number.isFinite(Date.parse(l.expiresAt)),
        ) ||
        !next.plans.every((p) => p && p.previewId && p.id && p.scope && Number.isFinite(Date.parse(p.expiresAt)))
      )
        throw Error("快照不完整，请刷新");
      if (valid.current && id === sequence.current) {
        if (watermark.current > next.eventWatermark) throw Error("快照水位已回退，请重新打开当前环境");
        watermark.current = next.eventWatermark;
        setSnapshot({
          ...next,
          externalWriters: capabilities.externalWriters === true,
          desktopClients: Array.isArray(capabilities.desktopClients) ? capabilities.desktopClients : [],
          draining: capabilities.draining === true,
          suspended: capabilities.suspended === true,
          events: next.events ?? [],
          controls: next.controls ?? {},
        });
        setError("");
      }
    } catch (e) {
      if (valid.current && id === sequence.current) {
        setSnapshot(undefined);
        setError((e as Error).message);
      }
    } finally {
      if (valid.current && id === sequence.current) setLoading(false);
    }
  }, [base, project, env]);
  useEffect(() => {
    valid.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    const poll = async () => {
      await refresh();
      if (!done) timer = setTimeout(() => void poll(), document.hidden ? 12000 : 3500);
    };
    const wake = () => {
      setSnapshot(undefined);
      setLoading(true);
      void refresh();
    };
    window.addEventListener("focus", wake);
    const unsubscribe = useAccessNavigation.subscribe((next, prev) => {
      if (next.revision !== prev.revision && !locked.current) void refresh();
    });
    void poll();
    return () => {
      unsubscribe();
      done = true;
      valid.current = false;

      clearTimeout(timer);
      window.removeEventListener("focus", wake);
    };
  }, [refresh]);
  const change = useCallback(
    async <T>(action: string, input: Payload, method?: "PATCH") => {
      const id = crypto.randomUUID();
      try {
        const response = await accessRequest<T>(base + action, { ...input, requestId: id }, method);
        useAccessNavigation.getState().invalidate();
        return response;
      } catch (e) {
        if ((e as Error).message.includes("结果待核对")) {
          const known = await accessRequest<{ state: string }>(base + "operations?requestId=" + id).catch(() => null);
          throw Error(known ? "已查到原操作，请核对最新记录" : "结果未知，请先对账，不要重复提交");
        }
        throw e;
      }
    },
    [base],
  );
  const run = useCallback(
    async (fn: () => Promise<void>) => {
      if (locked.current) return;
      locked.current = true;
      setBusy(true);
      let failure = "";
      try {
        await fn();
      } catch (e) {
        failure = (e as Error).message;
      } finally {
        await refresh();
        locked.current = false;
        if (valid.current) {
          setBusy(false);
          if (failure) setError(failure);
        }
      }
    },
    [refresh],
  );
  return { snapshot, error, loading, busy, run, change, refresh };
}
