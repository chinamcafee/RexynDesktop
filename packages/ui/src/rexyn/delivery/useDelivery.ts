import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { bridge, errorText } from "../bridge.js";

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
export interface Delivery {
  job: {
    id: string;
    digest: string;
    version: number;
    state: StageState;
    intent: Intent;
    tasks: {
      key: string;
      phase: Phase;
      state: StageState;
      code?: string;
      tries: number;
    }[];
    code?: string;
    current?: string;
    updatedAt: string;
    facts: {
      machineId?: string;
      instanceId?: string;
      instanceType?: string;
      installationId?: string;
      verified: number;
      total: number;
      checks?: string[];
      hourlyCents?: number;
      serviceId?: string;
      entryId?: string;
      leaseId?: string;
      localPort?: number;
      leaseExpiresAt?: string;
    };
  };
  providerPlan?: {
    mirror?: string;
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
const endpoint = "/api/v2/access/workspace/deliveries";
export function useDeliveryText() {
  const { intl } = useZCodeIntl();
  return useCallback(
    (key: string, args?: Record<string, string | number>) =>
      intl.formatMessage({ id: "rexyn.delivery." + key }, args),
    [intl],
  );
}

// 本地只保存弹窗选择和刷新编号。任务进度、审批与结果由 Bridge 持有。
const useDeliverySelection = create<{ active: string; revision: number }>(() => ({
  active: "",
  revision: 0,
}));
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
    error?: string;
  }>();
  const revision = useDeliverySelection((s) => s.revision);
  const [refreshId, setRefresh] = useState(0);
  useEffect(() => {
    if (query === undefined) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await bridge<{ deliveries?: Delivery[] }>(endpoint + query);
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
        setResult({ query, rows });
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
  }, [query, revision, refreshId]);
  const current = result?.query === query ? result : undefined;
  return {
    rows: current?.rows ?? [],
    loading: query !== undefined && !current,
    error: current?.error,
    refresh: () => setRefresh((id) => id + 1),
  };
}
export function useDeliveryApprovals() {
  const active = useDeliverySelection((s) => s.active);
  const { rows, error, loading } = useDeliveryList(
    active ? "?id=" + encodeURIComponent(active) : "?active=1",
  );
  const [deferred, setDeferred] = useState<string[]>([]);
  const selection = rows.find(({ job }) =>
    active
      ? job.id === active && ["review", "blocked", "failed"].includes(job.state)
      : job.state === "review" && !deferred.includes(job.id + "-" + job.version),
  );
  useEffect(() => {
    if (active && !selection && !loading && !error) focusDelivery("");
  }, [active, selection, loading, error]);
  return {
    selection,
    error: active ? error : undefined,
    dismiss: () => {
      if (selection)
        setDeferred((ids) => [...ids.slice(-48), selection.job.id + "-" + selection.job.version]);
      focusDelivery("");
    },
  };
}
export function useDeliveryAction() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (path: string, body: Record<string, unknown>, review: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await bridge<{ job?: Delivery["job"] }>(endpoint + path, "POST", body);
      focusDelivery(review && result.job ? result.job.id : "");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    request: (scope: Scope, mode: Phase) =>
      submit("", { ...scope, mode, application: "kkrepo" }, true),
    decide: (job: Delivery["job"], action: "approve" | "reject" | "pause") =>
      submit(
        "/decide",
        {
          id: job.id,
          version: job.version,
          digest: job.digest,
          projectId: job.intent.projectId,
          environmentId: job.intent.environmentId,
          action,
          confirm: true,
        },
        false,
      ),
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
