import { useCallback, useEffect, useRef, useState } from "react";

import { useWorkspaceCursor } from "./delivery/useDelivery.js";
import { bindDeploymentTimes } from "./sessionTiming.js";
import { bridge, errorText } from "./bridge.js";

export const DEPLOYMENT_REMOVED = "rexyn:deployment-removed";

export interface DeploymentProject {
  id: string;
  application_id?: string;
  name: string;
  environment: string;
  cluster_id?: string;
  profile?: string;
  provider?: string;
  workspace_path?: string;
  source_session_id?: string;
  source_workspace_path?: string;
  resources?: DeploymentResource[];
  workspaceComputeCount?: number;
  retirementState?:
    | "partial"
    | "review"
    | "running"
    | "blocked"
    | "complete"
    | "check_order"
    | "recheck"
    | "pause";
  status: string;
}

export interface DeploymentResource {
  id: string;
  kind: string;
  name: string;
  provider: string;
  region?: string;
  status: string;
  cloud_plan_id?: string;
  cluster_id?: string;
  public_ips?: string[];
  resource_ids?: string[];
}

export interface DeploymentApplication {
  id: string;
  name: string;
  profile?: string;
}

export interface DeploymentProjectsPayload {
  projects: DeploymentProject[];
  workspaceComputeCounts?: Record<string, number>;
  retirementStates?: Record<string, DeploymentProject["retirementState"]>;
  applications: DeploymentApplication[];
}

function getRexynBridge() {
  return window.rexyn;
}

/**
 * 部署项目是 Vibe 任务与 RexynOps 面板共用的项目事实源。
 * Sidebar 和 Ops 页面必须读同一份列表，不能各自维护一套“当前项目”。
 */
export function useDeploymentProjects(refreshToken?: number) {
  const [projects, setProjects] = useState<DeploymentProject[]>([]);
  const [applications, setApplications] = useState<DeploymentApplication[]>([]);
  const [error, setError] = useState("");
  const [available, setAvailable] = useState(
    () => typeof window !== "undefined" && Boolean(getRexynBridge()),
  );

  const cursor = useWorkspaceCursor();
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    const rexyn = getRexynBridge();
    if (!rexyn) {
      setAvailable(false);
      setProjects([]);
      setApplications([]);
      return;
    }
    setAvailable(true);
    try {
      const payload = await bridge<Partial<DeploymentProjectsPayload>>("/api/projects");
      // 旧轮询的回包不能把刚删除的登记放回侧栏。
      if (request !== generation.current) return;
      bindDeploymentTimes(payload.projects ?? []);
      setProjects(
        (payload.projects ?? []).map((project) => ({
          ...project,
          retirementState: payload.retirementStates?.[project.id],
          workspaceComputeCount: payload.workspaceComputeCounts?.[project.id],
        })),
      );
      setApplications(payload.applications ?? []);
      setError("");
    } catch (cause) {
      if (request === generation.current) setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void reload();
    // 任务提交触发刷新，独立创建的项目和旧版 Bridge 继续使用低频回读。
    const timer = window.setInterval(() => void reload(), 5_000);
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [reload, cursor]);

  useEffect(() => {
    if (refreshToken !== undefined) void reload();
  }, [refreshToken, reload]);

  return { projects, applications, error, available, reload };
}
