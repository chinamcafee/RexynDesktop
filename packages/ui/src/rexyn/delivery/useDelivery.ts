import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { BridgeRequestError, bridge, errorText } from "../bridge.js";

export const phases = ["install", "initialize", "access"] as const;
export type Phase = (typeof phases)[number];
type StageState =
  | "pending"
  | "review"
  | "running"
  | "waiting"
  | "complete"
  | "blocked"
  | "failed"
  | "rejected";
type Scope = { projectId: string; environmentId: string };
type Intent = Scope & {
  sourceDeploymentId: string;
  requirementsId?: string;
  recovery?: { driver: string; minutes: number; steps?: string[]; actions: string[] };
  application: string;
  projectName: string;
  stageName: string;
  mode: Phase | "all";
  region: string;
  vendor: string;
  identityId: string;
  installationId?: string;
  machineId?: string;
  fingerprint?: string;
  keyHash?: string;
  ttl?: number;
  port?: number;
  image?: string;
  imageHash?: string;
  pricing?: { currency: string; projectionHours: number };
  execution?: string;
  requirements?: {
    os: string;
    architecture: string;
    cpu: number;
    memoryMiB: number;
    diskGiB: number;
  };
  manifestHash?: string;
  storage?: {
    account: string;
    bucket: string;
    role: string;
    prefix: string;
    existing?: boolean;
    controlRole?: string;
  };
  compute?: {
    billing?: "POSTPAID" | "PREPAID";
    periodMonths?: number;
    monthlyLimitCents?: number;
    sshMethod?: "local_new" | "cloud_new" | "local_existing" | "password";
    localKeyId?: string;
    zone: string;
    user: string;
    network: string;
    networkCidr?: string;
    subnet?: string;
    subnetCidr?: string;
    imageId: string;
    sshCidr: string;
    diskGB: number;
    instanceType?: string;
    bandwidthMbps: number;
    hourlyLimitCents: number;
  };
};
export interface DeliveryProof {
  registered?: boolean;
  sshVerified?: boolean;
  readerVerified?: boolean;
  published?: boolean;
  liveAccess?: boolean;
  pendingWrite?: boolean;
  requests?: number;
  drivers?: Record<string, number>;
}
export interface Delivery {
  egressEligible?: boolean;
  managedAuthority?: boolean;
  recoverySession?: string;
  sourceSessionId?: string;
  authority?: {
    id?: string;
    version?: number;
    state: string;
    step?: string;
    automatic?: boolean;
    closing?: boolean;
    issue?: string;
    readbackIssue?:string;
  };
  consolePanel?: { session: string; url: string; state: string };
  proof?: DeliveryProof;
  canRequestConsole?: boolean;
  job: {
    id: string;
    digest: string;
    version: number;
    state: StageState;
    intent: Intent;
    console?: {
      step: string;
      state: string;
      expiresAt: string;
      browser: number;
      computer: number;
    };
    tasks: {
      key: string;
      phase: Phase;
      state: StageState;
      code?: string;
      tries: number;
      cloudAction?: string;
      evidence?: {
        driver: string;
        action: string;
        result: string;
        count: number;
        requests?: number;
        digest?: string;
        requestId?: string;
        cloudCode?: string;
        permissionAction?: string;
      }[];
      pendingWrite?: { action: string };
    }[];
    code?: string;
    current?: string;
    updatedAt: string;
    facts: {
      effectiveSSHCidr?: string;
      egress?: {
        digest: string;
        state: "review" | "submitted" | "failed" | "verified";
        before: { source: string; port: number; version: string };
        group?: string;
        after: string;
        expiresAt: string;
        jobVersion: number;
      };
      machineId?: string;
      instanceId?: string;
      instanceType?: string;
      installationId?: string;
      verified: number;
      total: number;
      checks?: string[];
      hourlyCents?: number;
      eligible?: number;
      compared?: number;
      excluded?: number;
      comparedAt?: string;
      projectedCents?: number;
      quoteSet?: string;
      serviceId?: string;
      entryId?: string;
      leaseId?: string;
      localPort?: number;
      leaseExpiresAt?: string;
    };
  };
  providerPlan?: {
    mirror?: string;
    sshPort?: number;
    resources?: {
      Machine: string;
      Group: string;
      Key: string;
      Subnet: string;
      Network: string;
    };
    storage?: {
      managementPolicy: string;
      workloadPolicy: string;
      managementDocument: string;
      workloadDocument: string;
      trust: string;
    };
  };
}
export function currentReview(job: Delivery["job"] | undefined) {
  const c = job?.console;
  return c && c.step === job?.current && job.state === "blocked" ? c : undefined;
}
export function heldReview(job: Delivery["job"] | undefined) {
  const state = currentReview(job)?.state;
  return !!state && ["queued", "claimed", "inspecting"].includes(state);
}
export function pendingReconciliation(row?: Delivery) {
  return (
    row?.proof?.pendingWrite === true ||
    [
      "purchase_unknown",
      "purchase_declined",
      "review_original_order",
      "cloud_readback_required",
    ].includes(row?.job.code ?? "") ||
    !!row?.job.tasks.some((t) => t.pendingWrite)
  );
}
const endpoint = "/api/v2/access/workspace/deliveries";
export function hourlyAmount(cents: number, hours: number) {
  return (cents / (100 * hours)).toFixed(4).replace(/(\.\d{2})00$/, "$1");
}
export function useDeliveryText() {
  const { intl } = useZCodeIntl();
  return useCallback(
    (key: string, args?: Record<string, string | number>) =>
      intl.formatMessage(
        { id: "rexyn.delivery." + key },
        args?.currency === "CNY"
          ? {
              ...args,
              currency: intl.formatMessage({ id: "rexyn.delivery.yuan" }),
            }
          : args,
      ),
    [intl],
  );
}

// 本地只保存弹窗选择和刷新编号。任务进度、审批与结果由 Bridge 持有。
const useDeliverySelection = create<{ active: string; revision: number; cursor: string }>(() => ({
  cursor: "",
  active: "",
  revision: 0,
}));
// 游标只通知重新读取。审批内容和状态继续由各自签名接口提供，不能从通知生成写请求。
export function workspaceChanged(cursor: string) {
  if (cursor !== useDeliverySelection.getState().cursor) useDeliverySelection.setState({ cursor });
}
export function useWorkspaceCursor() {
  return useDeliverySelection((s) => s.cursor);
}
export function focusDelivery(id: string) {
  useDeliverySelection.setState(({ revision }) => ({
    active: id,
    revision: revision + 1,
  }));
}
function useDeliveryList(query: string | undefined) {
  const [result, setResult] = useState<{
    query: string;
    rows: Delivery[];
    retirementFrozen?: boolean;
    error?: string;
  }>();
  const revision = useDeliverySelection((s) => s.revision);
  const cursor = useWorkspaceCursor();
  const [refreshId, setRefresh] = useState(0);
  useEffect(() => {
    if (query === undefined) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await bridge<{
          deliveries?: Delivery[];
          retirementFrozen?: boolean;
        }>(endpoint + query);
        if (!alive) return;
        const rows = (data.deliveries ?? []).filter(({ job }) =>
          Boolean(
            job?.id &&
            job.digest &&
            job.intent?.projectId &&
            job.intent.environmentId &&
            job.facts &&
            Array.isArray(job.tasks),
          ),
        );
        setResult({
          query,
          rows,
          retirementFrozen: data.retirementFrozen === true,
        });
      } catch (cause) {
        if (!alive) return;
        setResult({ query, rows: [], error: errorText(cause) });
      }
      if (alive) timer = setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, revision, refreshId, cursor]);
  const current = result?.query === query ? result : undefined;
  return {
    rows: current?.rows ?? [],
    retirementFrozen: current?.retirementFrozen,
    loading: query !== undefined && !current,
    error: current?.error,
    refresh: () => setRefresh((id) => id + 1),
  };
}
function choiceKey(item: Delivery) {
  const { job, authority } = item;
  return [job.id, job.version, authority?.id, authority?.version].join("-");
}
export function useDeliveryApprovals(sessionId?: string) {
  const active = useDeliverySelection((s) => s.active);
  const { rows, error, loading } = useDeliveryList(
    active
      ? "?id=" + encodeURIComponent(active)
      : sessionId
        ? "?active=1&sessionId=" + encodeURIComponent(sessionId)
        : "?active=1",
  );
  const [deferred, setDeferred] = useState<string[]>([]);
  // 只有原本机会话展示受管过程，只有明确进入审核的版本才打断用户。
  const recovery = sessionId
    ? rows.find(
        (row) =>
          row.recoverySession === sessionId &&
          row.job.state === "blocked" &&
          !!row.authority &&
          row.authority.state !== "stopped",
      )
    : undefined;
  const selection = rows.find((row) =>
    active
      ? row.job.id === active &&
        row.authority?.state !== "stopped" &&
        ["review", "blocked", "failed"].includes(row.job.state)
      : (row.job.state === "review" ||
          (row === recovery && row.authority?.state === "review" && !row.authority.automatic)) &&
        !deferred.includes(choiceKey(row)),
  );
  useEffect(() => {
    if (active && !selection && !loading && !error) focusDelivery("");
  }, [active, selection, loading, error]);
  return {
    selection,
    recovery,
    panel: sessionId
      ? rows.find(
          (item) =>
            !item.authority &&
            item.consolePanel?.session === sessionId &&
            item.job.state === "blocked" &&
            !pendingReconciliation(item),
        )
      : undefined,
    error: active ? error : undefined,
    dismiss: () => {
      if (selection) setDeferred((ids) => [...ids.slice(-48), choiceKey(selection)]);
      focusDelivery("");
    },
  };
}
async function latestDeliveryJob(job: Delivery["job"]): Promise<Delivery["job"] | undefined> {
  const query = new URLSearchParams({
    projectId: job.intent.projectId,
    environmentId: job.intent.environmentId,
    id: job.id,
  });
  const data = await bridge<{ deliveries?: Delivery[] }>(
    "/api/v2/access/workspace/deliveries?" + query,
  );
  return (data.deliveries ?? []).find((row) => row.job?.id === job.id)?.job;
}

export function useDeliveryAction() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (
    path: string,
    body: Record<string, unknown>,
    review: boolean,
  ): Promise<boolean> => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const url = path === "/console" ? "/api/v2/workspace/deliveries/console" : endpoint + path;
      const result = await bridge<{ job?: Delivery["job"] }>(url, "POST", body);
      focusDelivery(review && result.job ? result.job.id : "");
      return true;
    } catch (cause) {
      setError(errorText(cause));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    egress: (job: Delivery["job"], action: "preview" | "approve" | "recheck") =>
      submit(
        "/egress",
        {
          id: job.id,
          version: job.version,
          digest: job.digest,
          projectId: job.intent.projectId,
          environmentId: job.intent.environmentId,
          action,
          egressDigest: job.facts.egress?.digest,
          confirm: action === "approve",
        },
        true,
      ),
    reviewConsole: (job: Delivery["job"]) =>
      submit(
        "/console",
        {
          id: job.id,
          version: job.version,
          digest: job.digest,
          projectId: job.intent.projectId,
          environmentId: job.intent.environmentId,
        },
        false,
      ),
    request: (scope: Scope, mode: Phase) =>
      submit("", { ...scope, mode, application: "kkrepo" }, true),
    decide: async (
      job: Delivery["job"],
      action: "approve" | "reject" | "pause",
      delegateRecovery?: boolean,
    ): Promise<boolean> => {
      if (pending.current) return false;
      pending.current = true;
      setBusy(true);
      setError("");
      let current = job;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await bridge(endpoint + "/decide", "POST", {
              id: current.id,
              version: current.version,
              digest: current.digest,
              projectId: current.intent.projectId,
              environmentId: current.intent.environmentId,
              action,
              ...(action === "approve" && delegateRecovery !== undefined
                ? { delegateRecovery }
                : {}),
              confirm: true,
            });
            return true;
          } catch (cause) {
            if (
              action !== "approve" ||
              !(cause instanceof BridgeRequestError) ||
              cause.code !== "delivery_stale" ||
              attempt === 2
            ) {
              throw cause;
            }
            // 版本或摘要已变化（应用升级对齐驱动、审批被重新发起等）：
            // 自动读取最新交付，用新版本重试「授权并继续」，不把旧版本
            // 错误留在面板上反复拦截。
            const latest = await latestDeliveryJob(current);
            if (!latest || latest.state !== "review") throw cause;
            if (latest.version === current.version && latest.digest === current.digest) throw cause;
            current = latest;
          }
        }
        return false;
      } catch (cause) {
        setError(errorText(cause));
        return false;
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
  };
}
export function useProjectDelivery(projectId: string, environmentId?: string) {
  const results = useDeliveryList(
    environmentId ? "?" + new URLSearchParams({ projectId, environmentId }) : undefined,
  );
  return {
    ...results,
    rows: results.rows.filter(
      ({ job }) =>
        job.intent.projectId === projectId &&
        job.intent.environmentId === environmentId &&
        job.intent.application === "kkrepo",
    ),
  };
}
