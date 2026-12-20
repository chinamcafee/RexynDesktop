import { useCallback, useEffect, useRef, useState } from "react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { bridge, BridgeRequestError, errorText } from "../bridge.js";
import type { DeploymentProject } from "../useDeploymentProjects.js";

export function useRetirementText() {
  const { intl } = useZCodeIntl();
  return useCallback(
    (key: string, values?: Record<string, string | number>) =>
      intl.formatMessage({ id: "rexyn.retirement." + key }, values),
    [intl],
  );
}
export type RetirementMode = "reconcile" | "destroy";
type Scope = { deploymentId: string; projectId: string; environmentId: string };
type Workspace = Scope & {
  name: string;
  provider?: string;
  environment: string;
  revision: string;
  linked: boolean;
};
const effects = [
  "close",
  "unpublish",
  "settle",
  "release",
  "verify_absent",
  "detach",
  "remove",
  "retain",
] as const;
export type RetirementItem = {
  id: string;
  kind: string;
  effect: (typeof effects)[number];
  state: "pending" | "submitted" | "done";
  count?: number;
  reason?: string;
  region?: string;
  identityId?: string;
  vendor?: string;
  parent?: string;
  refund?: { currency: string; amountMinor: number; termEnd: string };
};
export type RetirementPlan = Scope & {
  id: string;
  digest: string;
  version: number;
  state: "review" | "running" | "blocked" | "complete" | "partial" | "rejected";
  batch?: { reasons: string[] } | null;
  history?: { id: string; digest: string; completed: number; updatedAt: string }[];
  completed: number;
  mode: RetirementMode;
  actions: RetirementItem[];
  blockers: string[];
  permissionActions?: string[];
  nextAction?: {
    kind?: string;
    class?: string;
    actor?: string;
    reason?: string;
    taskId?: string;
    version?: number;
    agentTaskId?: string;
    agentTaskVersion?: number;
  };
  guidance?: string;
  consoleSummary?: string;
  consoleRelease?: string[];
  code: string;
  cloudWrite: boolean;
  canRemove: boolean;
  canApprove?: boolean;
  canPause?: boolean;
  reprice?: boolean;
  expiresAt: string;
};
const base = "/api/v2/access/workspace/";
const endpoint = base + "retirements";
type RequestKind = "load" | "planning" | "saving";
type Command =
  | { type: "load"; poll?: boolean; recheck?: RetirementPlan }
  | { type: "plan"; mode: RetirementMode; batch?: boolean }
  | {
      type: "decide";
      plan: RetirementPlan;
      action: "approve" | "reject" | "resume" | "pause";
      name: string;
      acknowledged: boolean;
    };

function validPlan(row: RetirementPlan, scope: Scope) {
  return (
    row?.deploymentId === scope.deploymentId &&
    row.projectId === scope.projectId &&
    row.environmentId === scope.environmentId &&
    typeof row.id === "string" &&
    !!row.id &&
    typeof row.digest === "string" &&
    !!row.digest &&
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    ["review", "running", "blocked", "complete", "partial", "rejected"].includes(row.state) &&
    ["reconcile", "destroy"].includes(row.mode) &&
    typeof row.code === "string" &&
    Number.isFinite(Date.parse(row.expiresAt)) &&
    typeof row.cloudWrite === "boolean" &&
    (row.canApprove === undefined || typeof row.canApprove === "boolean") &&
    (row.canPause === undefined || typeof row.canPause === "boolean") &&
    (!row.batch ||
      (Array.isArray(row.batch.reasons) &&
        row.batch.reasons.every((x) => typeof x === "string") &&
        row.mode === "destroy" &&
        !row.canRemove)) &&
    (row.state !== "partial" || !!row.batch) &&
    (row.history === undefined ||
      (Array.isArray(row.history) &&
        row.history.every((x) => typeof x?.id === "string" && typeof x?.digest === "string"))) &&
    Array.isArray(row.blockers) &&
    row.blockers.every((v) => typeof v === "string") &&
    (row.permissionActions === undefined ||
      (Array.isArray(row.permissionActions) &&
        row.permissionActions.every(
          (action) => typeof action === "string" && /^[A-Za-z0-9_:@.-]{1,128}$/.test(action),
        ))) &&
    Array.isArray(row.actions) &&
    row.actions.length > 0 &&
    row.actions.every(
      (item) =>
        item &&
        typeof item.kind === "string" &&
        typeof item.id === "string" &&
        !!item.id &&
        effects.includes(item.effect) &&
        (!item.refund ||
          (item.kind === "compute" &&
            Number.isSafeInteger(item.refund.amountMinor) &&
            item.refund.amountMinor >= 0 &&
            /^[A-Z]{3}$/.test(item.refund.currency) &&
            Number.isFinite(Date.parse(item.refund.termEnd)))) &&
        ["pending", "submitted", "done"].includes(item.state) &&
        [item.vendor, item.region, item.identityId, item.parent, item.reason].every(
          (v) => v === undefined || typeof v === "string",
        ),
    ) &&
    row.cloudWrite === row.actions.some((a) => a.effect === "release") &&
    (!row.cloudWrite || row.mode === "destroy") &&
    row.completed === row.actions.filter((a) => a.state === "done").length &&
    row.canRemove === (row.state === "complete") &&
    (!row.canRemove || row.completed === row.actions.length)
  );
}

// “重新核对”原本只 GET 已失效的草稿，每次都会拿回同一摘要。
// 只有明确未签成的预览可以重算，未知响应和已受理任务只读回执。
const previewConflicts = new Set([
  "retirement_changed",
  "retirement_source_changed",
  "retirement_inventory_changed",
  "retirement_expired",
  "retirement_access_changed",
  "retirement_cloud_changed",
  "retirement_ledger_changed",
  "retirement_decision_changed",
  "retirement_blocked",
]);
function unchanged(a: RetirementPlan, b: RetirementPlan) {
  return a.id === b.id && a.version === b.version && a.digest === b.digest;
}
function refreshPreview(scope: Scope, p: RetirementPlan) {
  return bridge<RetirementPlan>(endpoint, "POST", {
    ...scope,
    mode: p.mode,
    ...(p.batch ? { batch: true } : {}),
    recheck: { id: p.id, digest: p.digest, version: p.version },
  });
}

// 旧侧栏只能重试删除。新入口先从同一部署来源读回范围，审批与续办只引用
// Bridge 已保存的清单。轮询不会创建计划，响应丢失时只能重新读取。
export function useRetirement(project: DeploymentProject) {
  const { id, name, environment, provider } = project;
  const t = useRetirementText();
  const [plan, setPlan] = useState<RetirementPlan>();
  const [busy, setBusy] = useState<RequestKind>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const stale = useRef<RetirementPlan | undefined>(undefined);
  const sequence = useRef<symbol | undefined>(undefined);
  const waiting = useRef(false);
  const origin = useRef<Scope | undefined>(undefined);
  const run = useCallback(
    async (command: Command): Promise<boolean> => {
      if (waiting.current) return false;
      const seq = Symbol("retirement");
      sequence.current = seq;
      waiting.current = true;
      const poll = command.type === "load" && command.poll;
      if (!poll)
        setBusy(command.type === "load" ? "load" : command.type === "plan" ? "planning" : "saving");
      setFailure("");
      setNotice("");
      try {
        if (!origin.current || (command.type === "load" && !poll)) {
          const result = await bridge<{ deployments?: Workspace[] }>(base + "deployments");
          if (seq !== sequence.current) return false;
          const matches = result.deployments?.filter((x) => x?.deploymentId === id) ?? [];
          const target = matches[0];
          if (
            !target ||
            matches.length !== 1 ||
            target.name !== name ||
            target.environment !== environment ||
            (target.provider ?? "") !== (provider ?? "") ||
            !target.revision
          )
            throw new Error(t("invalid"));
          if (!target.linked || !target.environmentId || !target.projectId)
            throw new Error(t("unlinked"));
          origin.current = {
            deploymentId: id,
            projectId: target.projectId,
            environmentId: target.environmentId,
          };
        }
        const scope = origin.current;
        let result: RetirementPlan | { state: "idle" };
        const read = () =>
          bridge<RetirementPlan | { state: "idle" }>(endpoint + "?" + new URLSearchParams(scope));
        let recovered = false;
        if (command.type === "load") {
          const previous = command.recheck;
          if (previous && previous.state === "review" && validPlan(previous, scope)) {
            result = await refreshPreview(scope, previous);
            if (seq !== sequence.current) return false;
            if (
              validPlan(result, scope) &&
              result.state === "review" &&
              !unchanged(result, previous)
            )
              setNotice(t("replanned"));
          } else result = await read();
        } else if (command.type === "plan") {
          result = await bridge<RetirementPlan>(endpoint, "POST", {
            ...scope,
            mode: command.mode,
            ...(command.batch ? { batch: true } : {}),
          });
        } else {
          const p = command.plan;
          if (
            !validPlan(p, scope) ||
            command.name !== name ||
            (command.action === "pause" && (!p.canPause || p.cloudWrite || p.state !== "review")) ||
            (command.action !== "reject" && p.cloudWrite && !command.acknowledged)
          )
            throw new Error(t("invalid"));
          try {
            result = await bridge<RetirementPlan>(endpoint + "/decide", "POST", {
              ...scope,
              id: p.id,
              digest: p.digest,
              version: p.version,
              action: command.action,
              confirm: true,
              confirmName: name,
              destroy: p.cloudWrite,
            });
          } catch (error) {
            if (seq !== sequence.current) return false;
            const conflict = error instanceof BridgeRequestError && error.status === 409;
            const refresh =
              command.action === "approve" &&
              p.state === "review" &&
              conflict &&
              previewConflicts.has(error.code);
            if (refresh) stale.current = p;
            // 重核只替换未消费的原清单。回执可能丢失时先确认原签名有没有生效，不再提交决定。
            if (
              !refresh &&
              error instanceof BridgeRequestError &&
              error.status > 0 &&
              error.status < 500 &&
              error.status !== 409
            )
              throw error;
            result = await (refresh ? refreshPreview(scope, p) : read());
            if (seq !== sequence.current) return false;
            if (result.state === "idle" || !validPlan(result, scope) || unchanged(result, p))
              throw error;
            recovered = true;
            if (result.state === "review")
              setNotice(t("replanned") + (refresh ? " · " + errorText(error) : ""));
          }
        }
        if (seq !== sequence.current) return false;
        if (result?.state === "idle" && command.type === "load" && !poll) {
          setPlan(undefined);
          return true;
        }
        if (
          result?.state === "idle" ||
          !validPlan(result, scope) ||
          (!recovered &&
            command.type === "decide" &&
            (command.action === "pause"
              ? result.state !== "review" || result.mode !== command.plan.mode
              : result.id !== command.plan.id || result.digest !== command.plan.digest))
        ) {
          throw new Error(t("invalid"));
        }
        stale.current = undefined;
        setPlan(result.state === "rejected" ? undefined : result);
        return true;
      } catch (error) {
        if (seq === sequence.current) {
          setPlan(undefined);
          setFailure(errorText(error));
        }
        return false;
      } finally {
        if (seq === sequence.current) {
          waiting.current = false;
          setBusy(undefined);
        }
      }
    },
    [id, name, environment, provider, t],
  );
  useEffect(() => {
    origin.current = undefined;
    stale.current = undefined;
    setPlan(undefined);
    void run({ type: "load" });
    return () => {
      sequence.current = undefined;
      waiting.current = false;
      origin.current = undefined;
    };
  }, [run]);
  useEffect(() => {
    // 运行中按原节拍查询；因已有临时授权收尾而暂停（authority_*）或等待
    // 权限补齐（review + permission_required）时也轻量查询：权限获批并生效后
    // 内核会自动重算同一范围并启动回收，这里负责显示自动推进后的新状态。
    const waitingPermission =
      plan?.state === "review" && Boolean(plan.blockers?.includes("permission_required"));
    if (
      plan?.state !== "running" &&
      !(plan?.state === "blocked" && plan.code?.startsWith("authority_")) &&
      !waitingPermission
    )
      return;
    const timer = window.setTimeout(
      () => void run({ type: "load", poll: true }),
      plan.state === "running" ? 1200 : 2500,
    );
    return () => window.clearTimeout(timer);
  }, [plan, run]);
  const retry = useCallback(() => run({ type: "load", recheck: stale.current }), [run]);
  return { plan, busy, failure, run, retry, notice };
}

export function retirementHelp(code: string) {
  switch (code) {
    case "cloud_still_present":
      return "live";
    case "cloud_unknown":
    case "inventory_conflict":
    case "inventory_incomplete":
    case "release_pending":
    case "cloud_changed":
      return "cloud";
    case "identity_required":
    case "principal_changed":
    case "permission_required":
    case "identity_verification_required":
      return "identity";
    case "access_busy":
    case "access_changed":
    case "access_recovery":
    case "control_conflict":
    case "access_cleanup":
      return "access";
    case "driver_unavailable":
    case "driver_changed":
    case "operation_unavailable":
    case "provider_unavailable":
      return "driver";
    case "execution_busy":
      return "busy";
    case "write_unconfirmed":
      return "write";
    case "purchase_unknown":
    case "order_conflict":
      return "pendingOrder";
    case "order_pending":
    case "installation_busy":
      return "order";
    case "refund_review":
    case "refund_changed":
    case "refund_unavailable":
    case "not_returnable":
      return "refund";
    case "authority_attention":
    case "authority_storage":
    case "authority_cleanup":
      return "authority";
    case "billing_scope":
    case "stop_required":
    case "protected_assets":
      return "protected";
    case "material_changed":
    case "credential_changed":
    case "workspace_changed":
    case "machine_changed":
    case "installation_changed":
      return "material";
    case "interrupted":
    case "approval_expired":
      return "interrupted";
    case "deployment_bound":
      return "deployment";
    default:
      return code.includes("shared") || code === "asset_referenced" ? "shared" : "source";
  }
}
