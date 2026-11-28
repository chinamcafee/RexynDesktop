import { useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import type { DeploymentProject } from "@/rexyn/RexynProjectSections.js";
import { CLOUD_PROVIDERS, cloudProviderStatusLabel, getCloudProvider } from "@/rexyn/providers.js";

function bridgeRequest<T>(path: string, method: "PATCH", body?: unknown): Promise<T> {
  const rexyn = (window as Window & {
    rexyn?: {
      request(input: { path: string; method?: string; body?: unknown }): Promise<{
        status: number;
        body: string;
        error?: string;
      }>;
    };
  }).rexyn;
  if (!rexyn) return Promise.reject(new Error("RexynBridge preload 未连接"));
  return rexyn.request({ path, method, body }).then((response) => {
    if (response.status < 200 || response.status >= 300) {
      let message = response.body;
      try {
        const parsed = JSON.parse(response.body) as { error?: string };
        message = parsed.error ?? message;
      } catch {
        // Keep raw body.
      }
      throw new Error(response.error || message || `Bridge 返回 ${response.status}`);
    }
    return JSON.parse(response.body) as T;
  });
}

/**
 * 编辑项目元数据。计算资源的形态、数量与增删属于 Vibe 编排，
 * 不再通过表单创建或修改，避免表单重新变成一套并行部署系统。
 */
export function RexynProjectDialog({
  project,
  onClose,
  onSaved,
}: {
  project: DeploymentProject;
  onClose: () => void;
  onSaved: (project: DeploymentProject) => void;
}): ReactElement {
  const [name, setName] = useState(project.name);
  const [environment, setEnvironment] = useState(project.environment);
  const [provider, setProvider] = useState(project.provider ?? "");
  const [profile, setProfile] = useState(project.profile ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const save = async (): Promise<void> => {
    if (!name.trim()) {
      setError("项目名称不能为空");
      return;
    }
    if (!provider) {
      setError("请选择云厂商");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await bridgeRequest<{ project: DeploymentProject }>(
        `/api/projects?id=${encodeURIComponent(project.id)}`,
        "PATCH",
        {
          name: name.trim(),
          environment,
          provider,
          profile: profile.trim(),
        },
      );
      onSaved(result.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="presentation"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-black/40"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rexyn-project-dialog-title"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border bg-background px-5 py-4">
          <div>
            <h2 id="rexyn-project-dialog-title" className="text-sm font-semibold text-foreground">
              编辑部署项目
            </h2>
            <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
              这里只维护项目元数据；计算资源由 Vibe 按需添加和增删，可混合 HA K3s、单机 K3s、Docker 与裸机 Linux。
            </p>
          </div>
          <Button variant="ghost" size="sm" aria-label="关闭编辑部署项目窗口" onClick={onClose}>
            关闭
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-4">
          {error ? (
            <div role="alert" className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          ) : null}
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-foreground-subtle">
              项目名称
              <input
                className="h-8 rounded-md border border-border bg-background px-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
              />
            </label>
            <label className="grid gap-1 text-xs text-foreground-subtle">
              环境
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
                value={environment}
                onChange={(event) => setEnvironment(event.target.value)}
              >
                <option value="dev">dev</option>
                <option value="test">test</option>
                <option value="staging">staging</option>
                <option value="prod">prod</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs text-foreground-subtle">
              云厂商
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
              >
                <option value="" disabled>未选择云厂商</option>
                {CLOUD_PROVIDERS.map((item) => (
                  <option key={item.id} value={item.id} disabled={item.status !== "available"}>
                    {item.label}（{cloudProviderStatusLabel(item.status)}）
                  </option>
                ))}
              </select>
            </label>
            <p className="-mt-2 text-[11px] leading-relaxed text-foreground-subtle">
              {getCloudProvider(provider).note}
            </p>
            <label className="grid gap-1 text-xs text-foreground-subtle">
              部署 Profile（可选）
              <input
                className="h-8 rounded-md border border-border bg-background px-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
                value={profile}
                onChange={(event) => setProfile(event.target.value)}
                placeholder="由你提供的 profile 文件或名称"
              />
            </label>
            <p className="-mt-2 text-[11px] leading-relaxed text-foreground-subtle">
              Profile 由你的仓库或工作区提供，留空则稍后配置；Rexyn 不预置任何应用或组件。
            </p>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-border bg-background px-5 py-3">
          <span className="text-[11px] text-foreground-subtle">
            资源组合变化请在 Vibe 中继续
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              {busy ? "保存中…" : "保存修改"}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}