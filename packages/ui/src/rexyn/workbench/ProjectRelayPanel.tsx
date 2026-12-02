import { useCallback, useEffect, useState, type ReactElement } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "../ui.js";
import { AskDock, FactSheet } from "./cards.js";

/**
 * 中继面板：默认关闭、按项目开启；只有密文离开本机。
 */

interface RelaySettings {
  projectId: string;
  enabled: boolean;
  bucket?: string;
  prefix?: string;
  quotaBytes: number;
  maxFileMb: number;
}

interface Device {
  id: string;
  userId: string;
  name: string;
  fingerprint: string;
  status: string;
  createdAt: string;
}

interface Bundle {
  id: string;
  targetDevice: string;
  state: string;
  bytes: number;
  createdAt: string;
  expiresAt: string;
}

interface RotationJob {
  id: string;
  fromVersion: number;
  toVersion: number;
  state: string;
  entriesTotal: number;
  entriesDone: number;
  error?: string;
}

interface Snapshot {
  id: string;
  seq: number;
  fileCount: number;
  totalBytes: number;
  createdAt: string;
}

export function ProjectRelayPanel(props: {
  projectId: string;
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const [settings, setSettings] = useState<RelaySettings | null>(null);
  const [usage, setUsage] = useState(0);
  const [devices, setDevices] = useState<Device[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [jobs, setJobs] = useState<RotationJob[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  // 工作区就是项目本身；需要别的目录时由 Agent 在对话里切换，不让人手填 ID。
  const workspaceId = props.projectId;
  const [policy, setPolicy] = useState<{ enabled: boolean; quotaGb: number } | null>(null);
  const [identity, setIdentity] = useState<{ deviceId: string; publicKey: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const base = `/api/v2/projects/${encodeURIComponent(props.projectId)}`;

  const reload = useCallback(async () => {
    setError("");
    try {
      const [relayPayload, devicePayload, bundlePayload, jobPayload, policyPayload, snapshotPayload] =
        await Promise.all([
          bridge<{ settings: RelaySettings; usageBytes: number }>(`${base}/relay`),
          bridge<{ devices: Device[] }>(`${base}/devices`).catch(() => ({ devices: [] })),
          bridge<{ bundles: Bundle[] }>(`${base}/relay/bundles`).catch(() => ({ bundles: [] })),
          bridge<{ jobs: RotationJob[] }>(`${base}/keys/rotate`).catch(() => ({ jobs: [] })),
          bridge<{ policy: { enabled: boolean; quotaGb: number } }>(
            `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/policy`,
          ).catch(() => ({ policy: { enabled: false, quotaGb: 2 } })),
          bridge<{ snapshots: Snapshot[] }>(
            `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/snapshots`,
          ).catch(() => ({ snapshots: [] })),
        ]);
      setSettings(relayPayload.settings);
      setUsage(relayPayload.usageBytes ?? 0);
      setDevices(devicePayload.devices ?? []);
      setBundles(bundlePayload.bundles ?? []);
      setJobs(jobPayload.jobs ?? []);
      setPolicy(policyPayload.policy);
      setSnapshots(snapshotPayload.snapshots ?? []);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [base, workspaceId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const toggleRelay = useCallback(
    async (enabled: boolean) => {
      setBusy("settings");
      setError("");
      try {
        await bridge(`${base}/relay`, "PUT", {
          enabled,
          bucket: settings?.bucket ?? "",
          prefix: settings?.prefix ?? "",
          quotaBytes: settings?.quotaBytes ?? 0,
          maxFileMb: settings?.maxFileMb ?? 64,
        });
        setNotice(enabled ? "中继已开启：数据会以密文离开本机。" : "中继已关闭：不会再有任何上传。");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [base, reload, settings],
  );

  useEffect(() => {
    bridge<{ deviceId: string; publicKey: string }>("/local/handoff/identity")
      .then((value) => setIdentity({ deviceId: value.deviceId, publicKey: value.publicKey }))
      .catch(() => setIdentity(null));
  }, []);

  // 设备身份来自本机密钥文件；名称与指纹由系统推导，人不需要知道公钥长什么样。
  const registerThisDevice = useCallback(async () => {
    setBusy("device");
    setError("");
    try {
      const current =
        identity ?? (await bridge<{ deviceId: string; publicKey: string }>("/local/handoff/identity"));
      await bridge(`${base}/devices`, "POST", {
        name: `本机 · ${current.deviceId.slice(0, 8)}`,
        publicKey: current.publicKey,
        fingerprint: "",
      });
      setNotice("本机已登记为接收设备；撤销后不能再作为交接目标。");
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [base, identity, reload]);

  const revokeDevice = useCallback(
    async (id: string) => {
      setBusy("revoke:" + id);
      try {
        await bridge(`${base}/devices/${encodeURIComponent(id)}`, "DELETE");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [base, reload],
  );

  const revokeBundle = useCallback(
    async (id: string) => {
      setBusy("bundle:" + id);
      try {
        await bridge(`/api/v2/relay/bundles/${encodeURIComponent(id)}/revoke`, "POST");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const startRotation = useCallback(async () => {
    if (!window.confirm("轮换会重加密项目里的全部密钥；旧设备的新数据将解不开。确认发起？")) return;
    setBusy("rotate");
    setError("");
    try {
      await bridge(`${base}/keys/rotate`, "POST");
      setNotice("轮换任务已创建；实际重加密在持有项目密钥的设备上执行。");
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [base, reload]);

  const toggleSnapshots = useCallback(
    async (enabled: boolean) => {
      setBusy("policy");
      try {
        await bridge(`/api/v2/workspaces/${encodeURIComponent(workspaceId)}/policy`, "PUT", {
          enabled,
          quotaGb: policy?.quotaGb ?? 2,
        });
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [policy?.quotaGb, reload, workspaceId],
  );

  const quota = settings?.quotaBytes ?? 0;
  const percent = quota > 0 ? Math.min(100, Math.round((usage / quota) * 100)) : 0;

  return (
    <div className="space-y-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="中继"
        description="默认关闭。开启后只有密文离开本机；服务端不解密，也无法重建明文。"
        actions={
          <Button
            type="button"
            size="sm"
            variant={settings?.enabled ? "outline" : "default"}
            disabled={busy === "settings"}
            onClick={() => void toggleRelay(!settings?.enabled)}
          >
            {settings?.enabled ? "关闭中继" : "开启中继"}
          </Button>
        }
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-[10px] text-foreground-subtle">状态</div>
            <div className="mt-0.5 text-xs font-medium text-foreground">{settings?.enabled ? "已开启" : "已关闭"}</div>
          </div>
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-[10px] text-foreground-subtle">配额使用</div>
            <div className="mt-0.5 text-xs font-medium text-foreground">
              {Math.round(usage / 1024 / 1024)} MB / {Math.round(quota / 1024 / 1024)} MB（{percent}%）
            </div>
          </div>
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-[10px] text-foreground-subtle">存储</div>
            <div className="mt-0.5 truncate text-xs font-medium text-foreground">
              {settings?.bucket ? `COS · ${settings.bucket}` : "本机目录（离线可用）"}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="接收设备" description="设备用 X25519 公钥接收项目密钥；身份从本机密钥文件读取，撤销后不再是有效的交接目标。">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 rounded-xl border border-border bg-background p-3">
            <FactSheet
              columns={2}
              rows={[
                {
                  label: "本机设备",
                  value: identity ? identity.deviceId : "未读取到设备身份",
                  mono: true,
                  copy: identity?.deviceId,
                  tone: identity ? undefined : "warning",
                },
                {
                  label: "公钥",
                  value: identity ? `${identity.publicKey.slice(0, 20)}…` : "—",
                  mono: true,
                  copy: identity?.publicKey,
                },
              ]}
            />
            <p className="mt-2 text-[10px] leading-relaxed text-foreground-subtle">
              登记只写公钥；私钥永远留在本机。多设备时，每台设备各自登记一次。
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy === "device" || !identity}
            onClick={() => void registerThisDevice()}
          >
            登记本机
          </Button>
        </div>
        <div className="mt-3 divide-y divide-border rounded-lg border border-border">
          {devices.length === 0 ? (
            <Empty>还没有登记设备。</Empty>
          ) : (
            devices.map((device) => (
              <div key={device.id} className="flex items-center gap-2 px-3 py-2">
                <KeyRound className="size-3.5 text-foreground-subtle" />
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                  {device.name} · <span className="font-mono text-[10px] text-foreground-subtle">{device.fingerprint}</span>
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {device.status === "active" ? "有效" : "已撤销"}
                </Badge>
                {device.status === "active" ? (
                  <Button type="button" variant="ghost" size="sm" disabled={busy === "revoke:" + device.id} onClick={() => void revokeDevice(device.id)}>
                    撤销
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </Panel>

      <Panel title="交接包" description="每个包只对一个设备可解密；7 天过期，取出即标记 fetched。">
        {bundles.length === 0 ? (
          <Empty>没有交接包。桌面端发起交接后会出现在这里。</Empty>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>包</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>目标设备</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>大小</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>过期</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>操作</th>
              </tr>
            </thead>
            <tbody>
              {bundles.slice(0, 20).map((bundle) => (
                <tr key={bundle.id}>
                  <td className={cn(TABLE_CELL, "px-2 py-1 font-mono text-[10px]")}>{bundle.id}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 font-mono text-[10px]")}>{bundle.targetDevice}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{bundle.state}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{Math.round(bundle.bytes / 1024)} KB</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{formatTime(bundle.expiresAt)}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1")}>
                    {bundle.state === "pending" || bundle.state === "fetched" ? (
                      <Button type="button" variant="ghost" size="sm" disabled={busy === "bundle:" + bundle.id} onClick={() => void revokeBundle(bundle.id)}>
                        撤销
                      </Button>
                    ) : (
                      <span className="text-[10px] text-foreground-subtle">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel
        title="密钥轮换"
        description="独立动作，不由移除成员触发。失败时旧版本继续有效，不会出现一半新一半旧。"
        actions={
          <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy === "rotate"} onClick={() => void startRotation()}>
            <RefreshCw className="size-3.5" />
            发起轮换
          </Button>
        }
      >
        {jobs.length === 0 ? (
          <Empty>没有轮换记录。</Empty>
        ) : (
          <div className="space-y-1.5">
            {jobs.map((job) => (
              <div key={job.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                <span className="font-mono text-[10px] text-foreground-subtle">{job.id}</span>
                <span className="text-[11px] text-foreground">
                  v{job.fromVersion} → v{job.toVersion}
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {job.state}
                </Badge>
                <span className="ml-auto text-[10px] text-foreground-subtle">
                  {job.entriesDone}/{job.entriesTotal} 块
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="工作区快照"
        description="默认关闭；关闭时不会扫描、不会上传。开启后按块增量同步，只传变化的块。"
        actions={<span className="max-w-52 truncate font-mono text-[10px] text-foreground-subtle">{workspaceId}</span>}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={policy?.enabled ? "outline" : "default"} disabled={busy === "policy"} onClick={() => void toggleSnapshots(!policy?.enabled)}>
            {policy?.enabled ? "关闭快照" : "开启快照"}
          </Button>
          <span className="text-[11px] text-foreground-subtle">
            {policy?.enabled ? `已开启 · 配额 ${policy.quotaGb} GB` : "未开启：任何扫描与上传都会被拒绝"}
          </span>
        </div>
        {snapshots.length > 0 ? (
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>序号</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>文件</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>大小</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>时间</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.slice(0, 10).map((snapshot) => (
                <tr key={snapshot.id}>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>#{snapshot.seq}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{snapshot.fileCount}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{Math.round(snapshot.totalBytes / 1024)} KB</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{formatTime(snapshot.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Panel>

      <AskDock
        title="用一句话管理中继"
        hint="开启、配额、轮换都可以交给 Agent"
        suggestions={[
          {
            id: "rotate",
            label: "检查密钥状态",
            prompt: "检查当前项目的项目密钥与设备授权：谁会解不开新数据、上次轮换是什么时候、是否该轮换。",
          },
          {
            id: "quota",
            label: "评估配额",
            prompt: "评估当前中继配额是否够用：按最近 30 天的快照与交接包大小给出建议，不要把配额设成无限。",
          },
        ]}
        onSubmit={(prompt) => props.onAsk?.(prompt)}
      />
    </div>
  );
}

