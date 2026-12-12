import { useEffect, useCallback, useRef, useState } from "react";
import type { AccessFocus, AccessSnapshot } from "@/rexyn/access/rexynAccessStore.js";
import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import "@/rexyn/bridge.js";

const problems: Record<string, string> = {
  desktop_required: "需要受管桌面连接。检查 Bridge 版本和设备身份。",
  forbidden: "当前身份未获授权。请核对项目成员和会话权限。",
  target_mismatch: "目标身份不符。请先核对部署记录。",
  stale_revision: "目标或使用者发生变化。请重新核对。",
  network_plan_required: "需要独立的网络授权。",
  capability_not_wired: "当前目标缺少安全执行与回收能力。",
  lease_generation_conflict: "连接已经换代。请刷新后选择。",
  probe_failed: "探测未通过，请检查服务状态。",
  port_busy: "本机端口已占用。请选择弹性端口。",
  host_untrusted: "登录主机身份未核验。",
  untrusted_config: "请核对受信配置与文件权限。",
  control_conflict: "有在途操作或控制权冲突。请先核对。",
  service_identity_required: "需核实服务身份",
  source_conflict: "多个来源不一致",
  target_incomplete: "缺少目标绑定",
  path_unavailable: "连接路径不可用",
};
export function problem(code: string) {
  return problems[code] ?? code;
}
type Payload = Record<string, unknown>;
export async function accessRequest<T>(path: string, body?: Payload, method?: "PATCH"): Promise<T> {
  const host = window.rexyn;
  if (!host) throw Error("当前窗口未连接桌面 Bridge");
  const r = await host.request({
    path: "/api/v2/" + path,
    method: method ?? (body ? "POST" : "GET"),
    body,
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
    throw Error(problems[code] ?? (typeof error?.nextStep === "string" ? error.nextStep : "访问失败，请检查版本与身份"));
  }
  if (!value || typeof value !== "object") throw Error("返回数据不完整，请重新核对");
  return value as T;
}
export async function locateAccess(ref: { entryId?: string; grantRef?: string }) {
  const result = await accessRequest<{ items: AccessFocus[] }>("access/resolve", { ...ref, requestId: crypto.randomUUID() });
  if (result.items.length === 1 && result.items[0]) useAccessNavigation.getState().navigate?.(result.items[0]);
  return result.items;
}
export function useRexynAccess(project: string, env: string) {
  const base = "projects/" + encodeURIComponent(project) + "/environments/" + encodeURIComponent(env) + "/access/";
  const [snapshot, setSnapshot] = useState<AccessSnapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const valid = useRef(true);
  const locked = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const next = await accessRequest<AccessSnapshot>(base + "snapshot");
      if (
        ![next.entries, next.candidates, next.leases, next.plans, next.sessions].every(Array.isArray) ||
        !Number.isSafeInteger(next.eventWatermark)
      )
        throw Error("快照不完整，请刷新");
      if (valid.current && id === sequence.current) {
        setSnapshot((prev) =>
          prev && prev.eventWatermark > next.eventWatermark
            ? prev
            : {
                ...next,
                events: next.events ?? [],
                controls: next.controls ?? {},
              },
        );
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
  }, [base]);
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
    void poll();
    return () => {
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
        return await accessRequest<T>(base + action, { ...input, requestId: id }, method);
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
