import { useCallback, useEffect, useState } from "react";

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
  applications: DeploymentApplication[];
}

interface RexynBridgeResponse {
  status: number;
  body: string;
  error?: string;
}

type RexynBridgeWindow = Window & {
  rexyn?: {
    request(input: { path: string; method?: "GET" | "POST" }): Promise<RexynBridgeResponse>;
  };
};

function getRexynBridge() {
  return (window as RexynBridgeWindow).rexyn;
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

  const reload = useCallback(async () => {
    const rexyn = getRexynBridge();
    if (!rexyn) {
      setAvailable(false);
      setProjects([]);
      setApplications([]);
      return;
    }
    setAvailable(true);
    try {
      const response: RexynBridgeResponse = await rexyn.request({
        path: "/api/projects",
        method: "GET",
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(response.error || response.body || `Bridge 返回 ${response.status}`);
      }
      const payload = JSON.parse(response.body) as Partial<DeploymentProjectsPayload>;
      setProjects(payload.projects ?? []);
      setApplications(payload.applications ?? []);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void reload();
    // 本地 Bridge 很轻；Vibe 工具刚创建的项目必须在下一个短周期内出现在共用列表。
    const timer = window.setInterval(() => void reload(), 5_000);
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [reload]);

  useEffect(() => {
    if (refreshToken !== undefined) void reload();
  }, [refreshToken, reload]);

  return { projects, applications, error, available, reload };
}
