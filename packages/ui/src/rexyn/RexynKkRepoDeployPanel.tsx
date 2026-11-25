import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * From-zero kkRepo deployment panel.
 *
 * It drives the same REST endpoints the Vibe tools use, so a chat-driven
 * deployment and a click-driven one produce identical records. The three
 * billing modes are first-class because "use a machine I already pay for" must
 * never be confused with a purchase.
 */

interface DeployStep {
  id: string;
  title: string;
  status: string;
  detail?: string;
  next_steps?: string[];
  evidence?: Record<string, unknown>;
}

interface EnvDeployment {
  id: string;
  kind: string;
  name: string;
  project_id?: string;
  region: string;
  zone?: string;
  billing: string;
  period_months?: number;
  instance_type?: string;
  image_id?: string;
  existing_instance_id?: string;
  database_mode?: string;
  database_host?: string;
  database_port?: number;
  vpc_id?: string;
  subnet_name?: string;
  security_group_name?: string;
  ssh_key_path?: string;
  ssh_user?: string;
  steps: DeployStep[];
  state: string;
  cost_cents: number;
  cost_note?: string;
  endpoint?: string;
  public_ip?: string;
  artifact_store_id?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

interface Discovery {
  zones?: { zone: string; zone_name?: string }[];
  instance_types?: { instance_type: string; cpu: number; memory_gb: number; sellable: boolean }[];
  images?: { image_id: string; image_name: string }[];
  vpcs?: { vpc_id: string; vpc_name: string; cidr_block?: string }[];
  errors?: Record<string, string>;
}

const BILLING = [
  ["POSTPAID", "按量计费", "按小时计费，随时可退；适合试用与短期环境"],
  ["PREPAID", "包年包月", "一次性购买 1–36 个月，单价更低；不可随时退"],
  ["EXISTING", "使用已有实例", "复用账号中已购买的 CVM，不产生新费用"],
] as const;

const DB_MODES = [
  ["VM_LOCAL", "随管理 VM 安装 MySQL 8.4", "默认；不额外计费，数据与 VM 同生命周期"],
  ["EXISTING", "使用已有 MySQL", "复用现有实例；需提供内网地址与账号"],
  ["TENCENTDB", "TencentDB for MySQL", "报价可查；自动开通待验证，建议先在控制台创建"],
] as const;

function money(cents: number): string {
  if (!cents) return "—";
  return `¥${(cents / 100).toFixed(2)}`;
}

function stateTone(state: string): string {
  if (state === "SUCCEEDED") return "text-success";
  if (state === "FAILED") return "text-destructive";
  if (state === "BLOCKED") return "text-warning";
  if (state === "RUNNING") return "text-foreground";
  return "text-foreground-subtle";
}

function stepTone(status: string): string {
  if (status === "DONE") return "bg-success/15 text-success";
  if (status === "FAILED") return "bg-destructive/15 text-destructive";
  if (status === "BLOCKED") return "bg-warning/15 text-warning";
  if (status === "RUNNING") return "bg-selected text-foreground";
  return "bg-background text-foreground-subtle";
}

const inputClass =
  "h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-foreground/40";

export function RexynKkRepoDeployPanel(): ReactElement {
  const [deployments, setDeployments] = useState<EnvDeployment[]>([]);
  const [selected, setSelected] = useState<EnvDeployment | null>(null);
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [formOpen, setFormOpen] = useState(false);

  const [form, setForm] = useState({
    name: "",
    region: "ap-guangzhou",
    zone: "",
    billing: "POSTPAID",
    period_months: 1,
    instance_type: "",
    image_id: "",
    existing_instance_id: "",
    vpc_id: "",
    subnet_name: "",
    security_group_name: "",
    operator_cidr: "",
    database_mode: "VM_LOCAL",
    database_host: "",
    database_port: 3306,
    database_user: "",
    database_name: "kkrepo",
    ssh_user: "ubuntu",
    ssh_key_path: "",
    budget_cents: 0,
  });

  const set = (key: keyof typeof form, value: string | number) =>
    setForm((current) => ({ ...current, [key]: value }));

  const refresh = useCallback(async () => {
    try {
      const payload = await bridge<{ deployments: EnvDeployment[] }>("/api/kkrepo/deployments");
      setDeployments(payload.deployments ?? []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function loadDiscovery() {
    setBusy("discovery");
    setError("");
    setNotice("");
    try {
      const payload = await bridge<{ discovery: Discovery }>(
        `/api/providers/discover?provider=tencent&region=${encodeURIComponent(form.region)}&zone=${encodeURIComponent(form.zone)}&image_keyword=ubuntu`,
      );
      setDiscovery(payload.discovery);
      const firstVpc = payload.discovery?.vpcs?.[0]?.vpc_id;
      if (firstVpc && !form.vpc_id) set("vpc_id", firstVpc);
      const firstImage = payload.discovery?.images?.[0]?.image_id;
      if (firstImage && !form.image_id) set("image_id", firstImage);
      setNotice("已读取账号内的可用区/规格/镜像/VPC（只读，不产生费用）");
      if (payload.discovery?.errors && Object.keys(payload.discovery.errors).length > 0) {
        setNotice(`部分清单读取失败：${Object.entries(payload.discovery.errors).map(([k, v]) => `${k}: ${v}`).join("；")}`);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function createAndPlan() {
    setBusy("plan");
    setError("");
    setNotice("");
    try {
      const created = await bridge<{ deployment: EnvDeployment }>("/api/kkrepo/deployments", "POST", {
        name: form.name,
        region: form.region,
        zone: form.zone,
        billing: form.billing,
        period_months: form.period_months,
        instance_type: form.instance_type,
        image_id: form.image_id,
        existing_instance_id: form.existing_instance_id,
        vpc_id: form.vpc_id,
        subnet_name: form.subnet_name,
        security_group_name: form.security_group_name,
        operator_cidr: form.operator_cidr,
        ssh_user: form.ssh_user,
        ssh_key_path: form.ssh_key_path,
        budget_cents: form.budget_cents,
        database: {
          mode: form.database_mode,
          host: form.database_host,
          port: form.database_port,
          username: form.database_user,
          database: form.database_name,
        },
        created_by: "desktop",
      });
      const planned = await bridge<{ deployment: EnvDeployment }>("/api/kkrepo/deployments/plan", "POST", {
        deployment_id: created.deployment.id,
      });
      setSelected(planned.deployment);
      setFormOpen(false);
      setNotice(`报价完成：${money(planned.deployment.cost_cents)}。确认后点"审批"，再点"执行"。`);
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function replan(deployment: EnvDeployment) {
    setBusy("replan");
    setError("");
    try {
      const payload = await bridge<{ deployment: EnvDeployment }>("/api/kkrepo/deployments/plan", "POST", {
        deployment_id: deployment.id,
      });
      setSelected(payload.deployment);
      setNotice("已重新报价，确认后点「审批」。");
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function approve(deployment: EnvDeployment) {
    setBusy("approve");
    setError("");
    try {
      const payload = await bridge<{ deployment: EnvDeployment }>("/api/kkrepo/deployments/approve", "POST", {
        deployment_id: deployment.id,
        actor: "desktop",
      });
      setSelected(payload.deployment);
      setNotice("已审批。执行会真实购买/复用资源并安装 kkRepo。");
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function apply(deployment: EnvDeployment) {
    setBusy("apply");
    setError("");
    try {
      const payload = await bridge<{ deployment: EnvDeployment }>("/api/kkrepo/deployments/apply", "POST", {
        deployment_id: deployment.id,
        actor: "desktop",
      });
      setSelected(payload.deployment);
      setNotice("执行完成");
      await refresh();
    } catch (cause) {
      // A blocked install still created billable resources; the deployment is in
      // the error body, so keep it on screen instead of dropping the context.
      const text = errorText(cause);
      setError(text);
      try {
        const payload = await bridge<{ deployment: EnvDeployment }>(`/api/kkrepo/deployments?id=${encodeURIComponent(deployment.id)}`);
        setSelected(payload.deployment);
      } catch {
        // keep the previous record
      }
      await refresh();
    } finally {
      setBusy("");
    }
  }

  const current = selected;
  const zoneOptions = discovery?.zones?.map((zone) => zone.zone) ?? [];
  const imageOptions = discovery?.images ?? [];
  const vpcOptions = discovery?.vpcs ?? [];
  const typeOptions = (discovery?.instance_types ?? []).filter((item) => item.sellable).slice(0, 60);

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title="从零部署 kkRepo"
        description="三种计费方式共用同一条链路：网络与安全组 → 计算资源 → 数据库 → 安装 kkRepo → 接入 S-1。每一步都留证据，失败可续跑。"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={Boolean(busy)}>
              刷新
            </Button>
            <Button size="sm" onClick={() => setFormOpen((open) => !open)}>
              {formOpen ? "收起" : "新建部署"}
            </Button>
          </>
        }
      >
        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <div className="mt-2 text-xs text-foreground-subtle">{notice}</div> : null}

        {formOpen ? (
          <div className="mt-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="名称" hint="不要包含 Rexyn">
                <input className={inputClass} value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="trial-kkrepo" />
              </Field>
              <Field label="地域">
                <input className={inputClass} value={form.region} onChange={(event) => set("region", event.target.value)} />
              </Field>
              <Field label="可用区">
                {zoneOptions.length ? (
                  <select className={inputClass} value={form.zone} onChange={(event) => set("zone", event.target.value)}>
                    <option value="">选择可用区</option>
                    {zoneOptions.map((zone) => (
                      <option key={zone} value={zone}>{zone}</option>
                    ))}
                  </select>
                ) : (
                  <input className={inputClass} value={form.zone} onChange={(event) => set("zone", event.target.value)} placeholder="ap-guangzhou-3" />
                )}
              </Field>
              <Field label="账号清单">
                <Button variant="ghost" size="sm" onClick={() => void loadDiscovery()} disabled={busy === "discovery"}>
                  {busy === "discovery" ? "读取中…" : "读取规格/镜像/VPC"}
                </Button>
              </Field>
            </div>

            <div className="rounded-lg border border-border p-3">
              <div className="text-xs font-medium text-foreground">计算资源</div>
              <div className="mt-2 grid grid-cols-1 gap-2 xl:grid-cols-3">
                {BILLING.map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => set("billing", value)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-xs",
                      form.billing === value ? "border-foreground/40 bg-selected" : "border-border bg-background",
                    )}
                  >
                    <div className="font-medium text-foreground">{label}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">{hint}</div>
                  </button>
                ))}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
                {form.billing === "PREPAID" ? (
                  <Field label="购买时长（月）">
                    <input
                      type="number" min={1} max={36} className={inputClass} value={form.period_months}
                      onChange={(event) => set("period_months", Number(event.target.value))}
                    />
                  </Field>
                ) : null}
                {form.billing === "EXISTING" ? (
                  <Field label="已有实例 ID" hint="从「读取规格」的实例列表或控制台复制">
                    <input className={inputClass} value={form.existing_instance_id}
                      onChange={(event) => set("existing_instance_id", event.target.value)} placeholder="ins-xxxx" />
                  </Field>
                ) : (
                  <>
                    <Field label="实例规格">
                      {typeOptions.length ? (
                        <select className={inputClass} value={form.instance_type} onChange={(event) => set("instance_type", event.target.value)}>
                          <option value="">选择规格</option>
                          {typeOptions.map((item) => (
                            <option key={item.instance_type} value={item.instance_type}>
                              {item.instance_type}（{item.cpu}C{item.memory_gb}G）
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input className={inputClass} value={form.instance_type}
                          onChange={(event) => set("instance_type", event.target.value)} placeholder="S5.MEDIUM4" />
                      )}
                    </Field>
                    <Field label="镜像">
                      {imageOptions.length ? (
                        <select className={inputClass} value={form.image_id} onChange={(event) => set("image_id", event.target.value)}>
                          <option value="">选择镜像</option>
                          {imageOptions.map((item) => (
                            <option key={item.image_id} value={item.image_id}>{item.image_name || item.image_id}</option>
                          ))}
                        </select>
                      ) : (
                        <input className={inputClass} value={form.image_id}
                          onChange={(event) => set("image_id", event.target.value)} placeholder="img-xxxx" />
                      )}
                    </Field>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="VPC">
                {vpcOptions.length ? (
                  <select className={inputClass} value={form.vpc_id} onChange={(event) => set("vpc_id", event.target.value)}>
                    <option value="">选择 VPC</option>
                    {vpcOptions.map((vpc) => (
                      <option key={vpc.vpc_id} value={vpc.vpc_id}>{vpc.vpc_name || vpc.vpc_id} {vpc.cidr_block ?? ""}</option>
                    ))}
                  </select>
                ) : (
                  <input className={inputClass} value={form.vpc_id} onChange={(event) => set("vpc_id", event.target.value)} placeholder="vpc-xxxx" />
                )}
              </Field>
              <Field label="子网名" hint="不存在则在同 VPC 内自动分配 /24">
                <input className={inputClass} value={form.subnet_name} onChange={(event) => set("subnet_name", event.target.value)} placeholder="kkrepo-subnet" />
              </Field>
              <Field label="安全组名">
                <input className={inputClass} value={form.security_group_name}
                  onChange={(event) => set("security_group_name", event.target.value)} placeholder="kkrepo-sg" />
              </Field>
              <Field label="运维来源 CIDR" hint="留空会放开 0.0.0.0/0，仅限试用">
                <input className={inputClass} value={form.operator_cidr}
                  onChange={(event) => set("operator_cidr", event.target.value)} placeholder="203.0.113.7/32" />
              </Field>
            </div>

            <div className="rounded-lg border border-border p-3">
              <div className="text-xs font-medium text-foreground">数据库</div>
              <div className="mt-2 grid grid-cols-1 gap-2 xl:grid-cols-3">
                {DB_MODES.map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => set("database_mode", value)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-xs",
                      form.database_mode === value ? "border-foreground/40 bg-selected" : "border-border bg-background",
                    )}
                  >
                    <div className="font-medium text-foreground">{label}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">{hint}</div>
                  </button>
                ))}
              </div>
              {form.database_mode === "EXISTING" ? (
                <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  <Field label="主机"><input className={inputClass} value={form.database_host} onChange={(event) => set("database_host", event.target.value)} placeholder="10.0.0.12" /></Field>
                  <Field label="端口"><input type="number" className={inputClass} value={form.database_port} onChange={(event) => set("database_port", Number(event.target.value))} /></Field>
                  <Field label="账号"><input className={inputClass} value={form.database_user} onChange={(event) => set("database_user", event.target.value)} placeholder="kkrepo" /></Field>
                  <Field label="库名"><input className={inputClass} value={form.database_name} onChange={(event) => set("database_name", event.target.value)} /></Field>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="SSH 用户"><input className={inputClass} value={form.ssh_user} onChange={(event) => set("ssh_user", event.target.value)} /></Field>
              <Field label="SSH 私钥路径" hint="不填则安装步骤会停在 BLOCKED 并给出脚本">
                <input className={inputClass} value={form.ssh_key_path} onChange={(event) => set("ssh_key_path", event.target.value)} placeholder="~/.ssh/tencent.pem" />
              </Field>
              <Field label="预算上限（分）" hint="留 0 表示以报价为上限">
                <input type="number" min={0} className={inputClass} value={form.budget_cents}
                  onChange={(event) => set("budget_cents", Number(event.target.value))} />
              </Field>
              <div className="flex items-end">
                <Button onClick={() => void createAndPlan()} disabled={!form.name || busy === "plan"}>
                  {busy === "plan" ? "报价中…" : "保存并报价"}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Panel>

      <Panel title="部署记录" description="一条记录 = 一次从零装机；失败可续跑，已购买的资源 id 会保留在步骤证据里。">
        {deployments.length === 0 ? (
          <Empty>还没有部署记录。点右上角「新建部署」开始。</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th className={TABLE_HEAD}>名称</th>
                  <th className={TABLE_HEAD}>计费</th>
                  <th className={TABLE_HEAD}>地域</th>
                  <th className={TABLE_HEAD}>报价</th>
                  <th className={TABLE_HEAD}>状态</th>
                  <th className={TABLE_HEAD}>更新时间</th>
                  <th className={TABLE_HEAD}>操作</th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((deployment) => (
                  <tr key={deployment.id}>
                    <td className={TABLE_CELL}>{deployment.name}<div className="text-[11px] text-foreground-subtle">{deployment.id}</div></td>
                    <td className={TABLE_CELL}>{deployment.billing}{deployment.period_months ? ` · ${deployment.period_months} 月` : ""}</td>
                    <td className={TABLE_CELL}>{deployment.region}{deployment.zone ? ` / ${deployment.zone}` : ""}</td>
                    <td className={TABLE_CELL}>{money(deployment.cost_cents)}</td>
                    <td className={TABLE_CELL}><span className={stateTone(deployment.state)}>{deployment.state}</span></td>
                    <td className={TABLE_CELL}>{formatTime(deployment.updated_at)}</td>
                    <td className={TABLE_CELL}>
                      <Button variant="ghost" size="sm" onClick={() => setSelected(deployment)}>查看</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {current ? (
        <Panel
          title={`${current.name} · ${current.state}`}
          description={current.cost_note || "尚未报价"}
          actions={
            <>
              {current.state === "PLANNED" ? (
                <Button size="sm" onClick={() => void approve(current)} disabled={busy === "approve"}>
                  {busy === "approve" ? "审批中…" : "审批"}
                </Button>
              ) : null}
              {current.state === "APPROVED" ? (
                <Button size="sm" onClick={() => void apply(current)} disabled={busy === "apply"}>
                  {busy === "apply" ? "执行中…" : "执行"}
                </Button>
              ) : null}
              {current.state === "BLOCKED" ? (
                <Button variant="ghost" size="sm" onClick={() => void apply(current)} disabled={busy === "apply"}>
                  继续执行
                </Button>
              ) : null}
              {current.state === "FAILED" ? (
                <Button variant="ghost" size="sm" onClick={() => void replan(current)} disabled={busy === "replan"}>
                  重新报价
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>关闭</Button>
            </>
          }
        >
          <div className="mb-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-lg border border-border p-3">
              <div className="text-[11px] uppercase tracking-wide text-foreground-subtle">报价</div>
              <div className="mt-1 text-lg font-semibold">{money(current.cost_cents)}</div>
              <div className="mt-1 text-[11px] text-foreground-subtle">{current.billing}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-[11px] uppercase tracking-wide text-foreground-subtle">端点</div>
              <div className="mt-1 break-all text-xs">{current.endpoint || "部署后生成"}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-[11px] uppercase tracking-wide text-foreground-subtle">制品源</div>
              <div className="mt-1 break-all text-xs">{current.artifact_store_id || "—"}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-[11px] uppercase tracking-wide text-foreground-subtle">公网 IP</div>
              <div className="mt-1 text-xs">{current.public_ip || "—"}</div>
            </div>
          </div>

          {current.last_error ? <Notice tone="error">{current.last_error}</Notice> : null}

          <div className="mt-3 flex flex-col gap-2">
            {current.steps.map((step) => (
              <div key={step.id} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-foreground">{step.title}</div>
                  <span className={cn("rounded px-2 py-0.5 text-[11px]", stepTone(step.status))}>{step.status}</span>
                </div>
                {step.detail ? <div className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">{step.detail}</div> : null}
                {step.next_steps && step.next_steps.length > 0 ? (
                  <ul className="mt-2 list-disc pl-4 text-[11px] text-foreground-subtle">
                    {step.next_steps.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
