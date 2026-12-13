import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Loader2,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { bridge, bridgeText, BridgeRequestError, errorText, formatTime } from "./bridge.js";
import type { MachineTarget } from "./machineStatus.js";
import { FactSheet, StatusPill } from "./workbench/cards.js";

const root = "/api/v2/access/workspace/";
const path = root + "recovery/";
interface Diagnosis {
  machineId: string;
  code: string;
  summary: string;
  nextStep: string;
  inventory: string;
  ingress: string;
  port: number;
  probe: string;
  claimed: boolean;
}
interface Preview {
  machineId: string;
  revision: string;
  previewId: string;
  existing: boolean;
  expiresAt: string;
  rule: {
    projectId: string;
    environmentId: string;
    identity: string;
    provider: string;
    instanceId: string;
    region: string;
    accountId: string;
    networkId: string;
    group: string;
    source: string;
    port: number;
    targetIp: string;
  };
}
interface Outcome {
  machineId: string;
  operationId?: string;
  state: string;
  cleanup?: string;
  probe?: string;
  updatedAt?: string;
}
const inventory: Record<string, string> = {
  matched: "地址一致",
  inactive: "未运行",
  missing: "未找到",
  address_changed: "地址已变",
  manual: "手工登记",
};
const ingress: Record<string, string> = {
  no_allow: "未放行",
  allow_listed: "存在允许项",
  source_restricted: "指定来源",
  unsupported: "暂不支持",
};
const probe: Record<string, string> = {
  timeout: "连接超时",
  reachable: "近期成功",
  unprobed: "未探活",
  stale: "结果过期",
  authentication: "认证失败",
  key: "密钥不可用",
  refused: "连接被拒绝",
  no_route: "无路由",
  host_key: "指纹不符",
};
function validPreview(p: Preview, m: MachineTarget) {
  const r = p?.rule;
  return (
    r &&
    p.previewId &&
    p.revision &&
    p.machineId === m.id &&
    typeof p.existing === "boolean" &&
    r.projectId === m.project_id &&
    r.environmentId === m.environment_id &&
    r.provider === m.vendor_id &&
    r.identity === m.identity_id &&
    r.instanceId === m.instance_id &&
    r.region === m.region &&
    r.targetIp === m.host &&
    r.port === m.port &&
    r.source &&
    r.group &&
    r.networkId &&
    r.accountId &&
    Date.parse(p.expiresAt) > Date.now() &&
    Date.parse(p.expiresAt) - Date.now() <= 300000
  );
}
function Approval({ preview: p }: { preview: Preview }) {
  const r = p.rule;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3 text-ui-base">
        <div className="min-w-0 flex-1">
          <span className="text-ui-sm text-foreground-subtle">唯一来源</span>
          <div className="break-all font-mono">{r.source}/32</div>
        </div>
        <ArrowRight className="size-4 text-foreground-subtle" />
        <div className="min-w-0 flex-1">
          <span className="text-ui-sm text-foreground-subtle">目标 · TCP</span>
          <div className="break-all font-mono">
            {r.targetIp}:{r.port}
          </div>
        </div>
      </div>
      <FactSheet
        rows={[
          { label: "项目", value: r.projectId },
          { label: "环境", value: r.environmentId },
          { label: "身份", value: r.identity },
          { label: "实例", value: r.instanceId },
          { label: "地域 / 网络", value: r.region + " / " + r.networkId },
          { label: "安全组", value: r.group },
          { label: "云账号", value: r.accountId },
          { label: "最晚到期", value: formatTime(p.expiresAt) },
        ]}
      />
      <p className="rounded-lg bg-warning-surface p-3 text-ui-sm leading-relaxed text-warning-surface-foreground">
        {p.existing
          ? "已存在匹配规则。只执行一次只读 SSH 探活，保留原规则。"
          : "仅允许上方来源访问指定端口。执行一次只读 SSH 探活后立即回收，独立执行器最晚在到期时清理。"}
      </p>
    </div>
  );
}
function Result({ value }: { value: Outcome }) {
  const done = value.cleanup === "released" || value.cleanup === "unchanged";
  const state =
    value.state === "rejected"
      ? "已拒绝"
      : value.state === "running"
        ? "复测中"
        : value.probe === "passed"
          ? "复测成功"
          : value.probe === "failed"
            ? "复测未通过"
            : "未完成复测";
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-ui-sm"
    >
      {done && value.probe === "passed" ? (
        <CheckCircle2 className="size-4 text-success-surface-foreground" />
      ) : (
        <CircleAlert className="size-4 text-warning-surface-foreground" />
      )}
      <span className="font-medium">{state}</span>
      {value.updatedAt ? (
        <span className="text-foreground-subtle">{formatTime(value.updatedAt)}</span>
      ) : null}
      <StatusPill className="ml-auto" tone={done ? "neutral" : "warning"}>
        {value.cleanup === "released"
          ? "已回收"
          : value.cleanup === "unchanged"
            ? "未改网"
            : "待核销"}
      </StatusPill>
    </div>
  );
}

export function MachineDiagnosis({
  machine: m,
  disabled,
  refresh,
}: {
  machine: MachineTarget;
  disabled?: boolean;
  refresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [worker, setWorker] = useState(false);
  const [enrolled, setEnrolled] = useState(false);
  const [diagnosis, setDiagnosis] = useState<Diagnosis>();
  const [preview, setPreview] = useState<Preview>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [now, setNow] = useState(Date.now);
  const active = useRef(false);
  const epoch = useRef(0);
  const id = m.id;
  const detail = async () =>
    bridge<Diagnosis>("/api/v2/workspace/diagnosis?machineId=" + encodeURIComponent(id));
  const status = useCallback(
    () => bridge<Outcome>(path + "status?machineId=" + encodeURIComponent(id)),
    [id],
  );
  const unsettled = outcome?.state === "running" || outcome?.cleanup === "pending";
  useEffect(() => {
    if (!preview) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [preview]);
  useEffect(
    () => () => {
      epoch.current++;
    },
    [],
  );
  useEffect(() => {
    if (!open || !unsettled || busy || error) return;
    let live = true;
    const timer = window.setTimeout(
      () =>
        void status()
          .then((result) => {
            if (live && result.machineId === id && result.operationId === outcome?.operationId)
              setOutcome(result);
          })
          .catch((e) => {
            if (live) setError(errorText(e));
          }),
      2500,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [open, unsettled, busy, error, id, outcome, status]);
  async function action(kind: "read" | "preview" | "worker" | "approve" | "reject" | "reconcile") {
    if (active.current) return;
    active.current = true;
    const ticket = ++epoch.current;
    const same = () => ticket === epoch.current;
    const deciding = kind === "approve" || kind === "reject";
    setBusy(kind);
    setError("");
    setWorker(false);
    setEnrolled(false);
    try {
      if (kind === "read") {
        setPreview(undefined);
        const result = await detail();
        if (!same()) return;
        if (result?.machineId !== id || result.port !== m.port || !bridgeText(result.summary))
          throw Error("诊断结果与目标不符，请刷新");
        setDiagnosis(result);
        if (m.deployment_id || result.claimed) {
          const last = await status();
          if (same() && last.machineId === id) setOutcome(last);
        }
      } else if (kind === "worker") {
        const reply = await bridge<{ state: string }>(root + "worker", "POST", {});
        if (reply.state !== "enrolled") throw Error("执行器登记待核对");
        setEnrolled(true);
      } else if (kind === "preview") {
        const result = await bridge<Preview>(path + "preview", "POST", { machineId: id });
        if (!same()) return;
        if (!validPreview(result, m)) throw Error("预览与机器登记不一致，请刷新机器池");
        setNow(Date.now());
        setPreview(result);
      } else {
        if (deciding && (!preview || !validPreview(preview, m)))
          throw Error("预览已失效，请重新诊断");
        const result =
          deciding && preview
            ? await bridge<Outcome>(path + "decide", "POST", {
                machineId: id,
                previewId: preview.previewId,
                revision: preview.revision,
                decision: kind,
              })
            : await bridge<Outcome>(path + "reconcile", "POST", { machineId: id });
        if (!same()) return;
        if (
          result?.machineId !== id ||
          !result.operationId ||
          (deciding && result.operationId !== preview?.previewId)
        )
          throw Error("复测回执待核对");
        setPreview(undefined);
        setOutcome(result);
        if (deciding) await refresh();
      }
    } catch (e) {
      if (!same()) return;
      if (deciding) {
        setPreview(undefined);
        const last = await status().catch(() => undefined);
        if (!same()) return;
        if (last?.machineId === id) setOutcome(last);
      }
      setError(errorText(e));
      setWorker(e instanceof BridgeRequestError && e.code === "worker_required");
    } finally {
      if (same()) {
        setBusy("");
        active.current = false;
      }
    }
  }
  const expired = preview && Date.parse(preview.expiresAt) <= now;
  const toggle = (value: boolean) => {
    if (active.current) return;
    setOpen(value);
    if (value) {
      setDiagnosis(undefined);
      setOutcome(undefined);
      void action("read");
    } else {
      epoch.current++;
      setPreview(undefined);
    }
  };
  const canRequest =
    diagnosis?.claimed &&
    ["ingress_missing", "source_restricted"].includes(diagnosis.code) &&
    !unsettled;
  const isBusy = Boolean(busy);
  return (
    <Dialog open={open} onOpenChange={toggle}>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || isBusy}
        onClick={() => toggle(true)}
      >
        <Stethoscope className="size-3.5" />
        诊断
      </Button>
      <DialogContent
        className="max-h-[88vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto"
        showCloseButton={!isBusy}
      >
        <DialogHeader>
          <DialogTitle>{preview ? "短时复测审批" : "连接诊断"}</DialogTitle>
          <DialogDescription className="break-all">
            {m.name} · {m.instance_id || m.host} · TCP {m.port}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <Approval preview={preview} />
        ) : diagnosis ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {[
                ["云端实例", inventory[diagnosis.inventory] ?? "待核对"],
                ["入站规则", ingress[diagnosis.ingress] ?? "证据不足"],
                ["常规探活", probe[diagnosis.probe] ?? "未通过"],
              ].map(([name, value]) => (
                <div
                  key={name}
                  className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2"
                >
                  <div className="text-ui-sm text-foreground-subtle">{name}</div>
                  <div className="mt-1 text-ui-base font-medium">{value}</div>
                </div>
              ))}
            </div>
            <div>
              <h3 className="text-ui-base font-medium">{bridgeText(diagnosis.summary)}</h3>
              <p className="mt-1 text-ui-sm text-foreground-subtle">
                {bridgeText(diagnosis.nextStep)}
              </p>
            </div>
            {outcome && outcome.state !== "none" ? <Result value={outcome} /> : null}
          </div>
        ) : null}
        {enrolled ? (
          <div role="status" className="text-ui-sm text-success-surface-foreground">
            执行器已登记，请重新预览
          </div>
        ) : null}
        {error || expired ? (
          <div
            role="alert"
            className="rounded-lg bg-destructive-surface p-3 text-ui-sm text-destructive-surface-foreground"
          >
            {error || "预览已到期，请重新诊断"}
          </div>
        ) : null}
        {isBusy ? (
          <div role="status" className="flex items-center gap-2 text-ui-sm">
            <Loader2 className="size-4 motion-safe:animate-spin" />
            {busy === "approve"
              ? "核对授权、复测并回收中…"
              : busy === "read"
                ? "正在读取只读证据…"
                : "正在核对…"}
          </div>
        ) : null}
        <DialogFooter className="flex-wrap">
          {preview && !expired ? (
            <>
              <Button variant="outline" disabled={isBusy} onClick={() => void action("reject")}>
                拒绝
              </Button>
              <Button disabled={isBusy} onClick={() => void action("approve")}>
                <ShieldCheck className="size-4" />
                批准并复测
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={isBusy} onClick={() => void action("read")}>
                重新诊断
              </Button>
              {worker ? (
                <Button variant="outline" disabled={isBusy} onClick={() => void action("worker")}>
                  选择执行器配置
                </Button>
              ) : null}
              {unsettled ? (
                <Button
                  disabled={isBusy || outcome?.state === "running"}
                  onClick={() => void action("reconcile")}
                >
                  核对回收
                </Button>
              ) : canRequest ? (
                <Button disabled={isBusy} onClick={() => void action("preview")}>
                  预览短时复测
                </Button>
              ) : (
                <Button disabled={isBusy} onClick={() => toggle(false)}>
                  关闭
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
