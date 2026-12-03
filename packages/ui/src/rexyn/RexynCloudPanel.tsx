import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Boxes, CloudCog, Loader2, MonitorSmartphone, RefreshCw, Server, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "./bridge.js";
import { Empty, Notice } from "./ui.js";
import {
  ChoiceChips,
  ChoiceDeck,
  EmptyAsk,
  MetricStrip,
  PageHeader,
  Section,
  StatusPill,
  type Tone,
} from "./workbench/cards.js";
import { CloudTaskList, type ConsoleTask } from "./workbench/CloudTaskList.js";
import { CloudVendorReference } from "./workbench/CloudVendorReference.js";

/**
 * 接管云：账号状态 + 已有资源盘点。
 *
 * 这里**只做只读事实与本地登记**，不是采购控制台。采购（报价 → 审批 → 购买）由
 * Vibe 会话驱动：会话里有 `rexyn_cloud_quote` / `rexyn_cloud_approve` /
 * `rexyn_cloud_buy` 三个工具，审批卡直接弹在会话之上。面板如果再造一套
 * 采集→报价→审批→购买的状态机，就等于开了第二个操控入口，审批语义、上下文和
 * 会话记录都会分叉——这也是本面板原来的采购区一直和桥接契约对不上、点了没反应
 * 的根本原因。面板只保留一句入口，把采购交回会话。
 */

interface ConsoleMap {
  home: string;
  identity: string;
  api_keys: string;
  compute: string;
  network: string;
  security: string;
  billing: string;
}

interface BillingVocabulary {
  postpaid_label: string;
  postpaid_enum: string;
  prepaid_label: string;
  prepaid_enum: string;
  existing_label: string;
  term_min: number;
  term_max: number;
  renew_note?: string;
}

interface CapabilitySpec {
  capability: string;
  channels: string[];
  requires?: string[];
  note?: string;
}

interface VendorDescriptor {
  id: string;
  display_name: string;
  status: string;
  docs_url?: string;
  console: ConsoleMap;
  billing: BillingVocabulary;
  regions?: string[];
  capabilities: CapabilitySpec[];
  notes?: string[];
}

interface CapabilityStatus {
  capability: string;
  available: boolean;
  channel?: string;
  channels?: string[];
  reason?: string;
}

interface VendorState {
  vendor_id: string;
  display_name: string;
  status: string;
  descriptor: VendorDescriptor;
  api: string;
  console: string;
  account?: { identity: string };
  capabilities: CapabilityStatus[];
  next_steps?: string[];
  last_error?: string;
  /** 最近一次探活结果，跨重启保留。 */
  probe_ok?: boolean;
  probe_reason?: string;
  probe_error?: string;
  probe_at?: string;
  updated_at?: string;
}

interface CloudInstance {
  id: string;
  name: string;
  region: string;
  zone?: string;
  status: string;
  instance_type?: string;
  private_ip?: string;
  public_ip?: string;
  os?: string;
}

const STATUS_TONE: Record<string, Tone> = {
  READY: "success",
  DONE: "success",
  SUCCEEDED: "success",
  NEEDS_CREDENTIAL: "warning",
  NEEDS_LOGIN: "warning",
  DEGRADED: "warning",
  AWAITING_OPERATOR: "warning",
  RUNNING: "primary",
  CLAIMED: "primary",
  PENDING: "primary",
  BLOCKED: "danger",
  FAILED: "danger",
};

const STATUS_LABEL: Record<string, string> = {
  READY: "已就绪",
  NEEDS_CREDENTIAL: "待授权",
  NEEDS_LOGIN: "待登录",
  DEGRADED: "部分可用",
  BLOCKED: "已阻塞",
  DONE: "已完成",
  SUCCEEDED: "成功",
  FAILED: "失败",
  PENDING: "排队中",
  CLAIMED: "已领取",
  RUNNING: "执行中",
  AWAITING_OPERATOR: "等你确认",
};

function toneOf(status: string): Tone {
  return STATUS_TONE[status] ?? "neutral";
}

function labelOf(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/** 从镜像名推断登录用户：这是事实推导，不是让用户选。 */
function sshUserForImage(image: string): string {
  const value = image.toLowerCase();
  if (value.includes("ubuntu")) return "ubuntu";
  if (value.includes("centos")) return "root";
  if (value.includes("debian")) return "admin";
  if (value.includes("rocky") || value.includes("alma")) return "root";
  return "root";
}

/** 账号卡的一句话状态：必须区分"没有密钥""未验证""失效""不可达"。 */
function credentialCopy(state: VendorState): string {
  if (state.status === "READY") {
    return "密钥可用，探活通过。采购、部署与日常操作都不需要你再提供凭据。";
  }
  if (state.status === "NEEDS_LOGIN") {
    return "密钥已被云厂商拒绝（删除 / 禁用 / 轮换）。让 Agent 打开控制台确认子账号是否还在：存在就轮换密钥，丢失就重建子账号。";
  }
  if (state.status === "DEGRADED") {
    if (state.probe_error) {
      return "厂商 API 暂时不可达，密钥本身未必失效；网络恢复后会自动复核。";
    }
    return "密钥已保存，应用重启后还没复核过。点「验证 API」确认它是否仍然有效。";
  }
  return "还没有可用的 API 密钥。Agent 会在控制台创建子账号、授予最小策略并写入保险箱。";
}

function credentialPrompt(state: VendorState): string {
  const name = state.display_name;
  if (state.status === "NEEDS_LOGIN") {
    return `我的${name} API 密钥已被云厂商拒绝。请先调用 POST /api/cloud/credentials/repair（vendor_id=${state.vendor_id}），拿到 api-repair 任务后在右侧浏览器打开控制台；我完成登录与 MFA 后，你按剧本判断子账号是否还在——存在就轮换密钥，丢失就重建子账号并补最小权限与财务策略，最后保存并探活。不要问我要选哪一种。`;
  }
  return `用浏览器接管 ${name}：打开控制台让我完成登录，然后由你创建最小权限子账号、开启编程访问，创建 API 密钥并写入保险箱；完成后调用 /api/v2/cloud/verify 自检。`;
}

export function RexynCloudPanel(props: { onAsk?: (prompt: string) => void }): ReactElement {
  const [vendors, setVendors] = useState<VendorState[]>([]);
  const [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<ConsoleTask[]>([]);
  const [instances, setInstances] = useState<CloudInstance[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [region, setRegion] = useState("");

  const refresh = useCallback(async () => {
    try {
      const payload = await bridge<{ vendors: VendorState[] }>("/api/cloud/vendors");
      setVendors(payload.vendors || []);
      setError("");
      const first = payload.vendors?.[0];
      setSelected((current) => current || first?.vendor_id || "");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      const payload = await bridge<{ tasks: ConsoleTask[] }>("/api/cloud/console/tasks");
      setTasks(payload.tasks || []);
    } catch {
      // 轮询失败不覆盖正在展示的真实错误。
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshTasks();
  }, [refresh, refreshTasks]);

  const current = useMemo(() => vendors.find((vendor) => vendor.vendor_id === selected), [vendors, selected]);

  // 地域只用于「读取实例」：厂商描述里带静态地域表，不依赖 discover。
  const regions = current?.descriptor.regions?.length ? current.descriptor.regions : [];
  const activeRegion = region && regions.includes(region) ? region : regions[0] || "";

  const activeTasks = tasks.filter((task) =>
    ["PENDING", "CLAIMED", "RUNNING", "AWAITING_OPERATOR"].includes(task.status),
  );
  useEffect(() => {
    if (!activeTasks.length) return;
    const timer = window.setInterval(() => {
      void refreshTasks();
      void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeTasks.length, refresh, refreshTasks]);

  /* ---------- 控制台任务 ---------- */

  async function attachConsole(): Promise<void> {
    setBusy("attach");
    setError("");
    try {
      const result = await bridge<{ task?: { status?: string } }>("/api/cloud/console/attach", "POST", {
        vendor_id: selected,
      });
      setNotice(
        result.task?.status === "DONE"
          ? "控制台已是登录状态，页面已开在右侧「浏览器」面板。"
          : "已打开控制台。登录与 MFA 由你完成；之后 Agent 会在同一个标签页里创建子账号与密钥。",
      );
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function verifyKey(): Promise<void> {
    setBusy("verify");
    setError("");
    setNotice("");
    try {
      const result = await bridge<{ ok: boolean; error?: string }>("/api/cloud/verify", "POST", {
        vendor_id: selected,
      });
      setNotice(result.ok ? "探活通过，密钥可用。" : result.error || "探活未通过，密钥可能已失效。");
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function advance(task: ConsoleTask): Promise<void> {
    setBusy(task.id);
    try {
      await bridge("/api/cloud/console/tasks/advance", "POST", {
        task_id: task.id,
        note: "操作员确认已完成",
      });
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  /* ---------- 实例收编 ---------- */

  async function browseInstances(): Promise<void> {
    setBusy("instances");
    setError("");
    try {
      const payload = await bridge<{ instances: CloudInstance[] }>(
        `/api/cloud/instances?vendor_id=${encodeURIComponent(selected)}&region=${encodeURIComponent(activeRegion)}`,
      );
      setInstances(payload.instances || []);
      setNotice(payload.instances?.length ? "" : "该账号当前地域没有实例。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function adopt(): Promise<void> {
    if (!picked.size) return;
    setBusy("adopt");
    setError("");
    try {
      const first = instances.find((instance) => picked.has(instance.id));
      const payload = await bridge<{ machines?: unknown[]; missing?: string[] }>(
        "/api/cloud/instances/adopt",
        "POST",
        {
          vendor_id: selected,
          region: first?.region || activeRegion,
          instance_ids: Array.from(picked),
          user: sshUserForImage(first?.os || ""),
        },
      );
      setNotice(`已登记 ${payload.machines?.length || 0} 台机器；SSH 凭据会在部署时由项目保险箱注入。`);
      setPicked(new Set());
      if (payload.missing?.length) setError(`未登记：${payload.missing.join("、")}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="接管云"
        title="云账号与计算资源"
        description="这里只做账号状态与已有资源盘点；采购、审批与部署都在会话里完成。"
        actions={
          <>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void refresh()} disabled={busy === "refresh"}>
              <RefreshCw className={cn("size-3.5", busy === "refresh" && "animate-spin")} /> 刷新
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void attachConsole()} disabled={busy === "attach"}>
              <MonitorSmartphone className="size-3.5" /> 打开控制台
            </Button>
          </>
        }
      />

      {notice ? <Notice tone="ok">{notice}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {vendors.length > 1 ? (
        <ChoiceDeck
          label="选择云厂商"
          columns={3}
          value={selected}
          onSelect={setSelected}
          options={vendors.map((vendor) => ({
            id: vendor.vendor_id,
            title: vendor.display_name,
            meta: vendor.account?.identity || vendor.api,
            badge: vendor.status === "READY" ? "已接管" : undefined,
            detail: vendor.last_error,
            icon: <CloudCog className="size-3.5" />,
          }))}
        />
      ) : null}

      {!current ? (
        <EmptyAsk
          icon={<CloudCog className="size-4" />}
          title="还没有接管任何云"
          description="在对话里说一句“接管腾讯云”，Agent 会打开控制台、引导你登录，并自己完成子账号与密钥的创建。"
          action={
            <Button size="sm" onClick={() => props.onAsk?.("接管我的腾讯云账号：打开控制台让我登录，然后由你创建最小权限子账号、开启编程访问并把密钥写入保险箱。")}>
              <Sparkles className="mr-1 size-3.5" /> 接管腾讯云
            </Button>
          }
        />
      ) : null}

      {current ? (
        <>
          <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-primary/[0.06] via-transparent to-transparent p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-primary">
                  <CloudCog className="size-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">{current.display_name}</h2>
                    <StatusPill tone={toneOf(current.status)} dot>
                      {labelOf(current.status)}
                    </StatusPill>
                    {current.account?.identity ? (
                      <span className="font-mono text-[10px] text-foreground-subtle">{current.account.identity}</span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
                    {credentialCopy(current)}
                  </p>
                  {current.last_error ? (
                    // 后端 nextStep 是给 Agent/排查用的长文案；界面只留第一句，
                    // 完整内容放 title，避免把一段操作手册塞进账号卡。
                    <p
                      className="mt-1 truncate text-[10px] text-foreground-subtle"
                      title={current.last_error}
                    >
                      {current.last_error.split("（")[0]}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {current.status === "READY" || current.status === "DEGRADED" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => void verifyKey()}
                    disabled={busy === "verify"}
                  >
                    {busy === "verify" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-3.5" />
                    )}
                    验证 API
                  </Button>
                ) : null}
                {current.status === "READY" ? null : (
                  <Button
                    variant="default"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => props.onAsk?.(credentialPrompt(current))}
                  >
                    <Sparkles className="size-3.5" />
                    {current.status === "NEEDS_LOGIN" ? "让 Agent 修复密钥" : "让 Agent 创建密钥"}
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-3">
              <MetricStrip
                items={[
                  { label: "能力", value: `${current.capabilities.filter((item) => item.available).length}/${current.capabilities.length}`, hint: "可用 / 全部" },
                  { label: "控制台任务", value: String(activeTasks.length), hint: activeTasks.length ? "进行中" : "无进行中" },
                  { label: "计费口径", value: current.descriptor.billing.postpaid_label || "按量", hint: "报价按此口径" },
                ]}
              />
            </div>
          </div>

          <Section
            title="购买云服务器"
            description="采购只在会话里发生：Agent 读实时可售清单、报价，审批卡直接弹在会话之上。"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-surface/40 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-foreground">需要新机器时，在会话里说一句就行</p>
                <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
                  报价 → 审批 → 购买由 Agent 串起来：金额先读给你听，扣费前你在审批卡上点一次；
                  买完的机器自动登记，出现在下方「接管已有实例」。
                </p>
              </div>
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  props.onAsk?.(
                    "我要购买云服务器：先用 API 读取可售地域、可用区、规格与镜像并报给我，再生成报价；金额读给我确认后用审批卡让我批准，批准后再执行购买并自动登记机器。",
                  )
                }
              >
                <Sparkles className="size-3.5" /> 在会话里购买
              </Button>
            </div>
          </Section>

          <Section
            title="接管已有实例"
            description="不购买任何东西：从账号里读取实例，登记成带归属的 SSH 目标。"
            actions={
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void browseInstances()} disabled={busy === "instances"}>
                <RefreshCw className={cn("size-3.5", busy === "instances" && "animate-spin")} /> 读取实例
              </Button>
            }
          >
            {regions.length ? (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-foreground-subtle">地域</span>
                <ChoiceChips
                  value={activeRegion}
                  onSelect={(next) => {
                    setRegion(next);
                    setInstances([]);
                    setPicked(new Set());
                  }}
                  options={regions.map((id) => ({ id, label: id }))}
                />
              </div>
            ) : null}
            {instances.length === 0 ? (
              <Empty>还没有读取实例。点右上角「读取实例」。</Empty>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {instances.map((instance) => {
                    const active = picked.has(instance.id);
                    return (
                      <button
                        key={instance.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setPicked((currentSet) => {
                            const next = new Set(currentSet);
                            if (next.has(instance.id)) next.delete(instance.id);
                            else next.add(instance.id);
                            return next;
                          })
                        }
                        className={cn(
                          "flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition-all",
                          active ? "border-primary/60 bg-primary/[0.06]" : "border-border bg-background hover:-translate-y-px hover:border-primary/35",
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <Server className={cn("size-3.5", active ? "text-primary" : "text-foreground-subtle")} />
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">{instance.name || instance.id}</span>
                          <StatusPill tone={instance.status === "RUNNING" ? "success" : "warning"} className="ml-auto">
                            {instance.status === "RUNNING" ? "运行中" : instance.status}
                          </StatusPill>
                        </div>
                        <div className="font-mono text-[10px] text-foreground-subtle">
                          {instance.instance_type || "—"} · {instance.zone || instance.region}
                        </div>
                        <div className="font-mono text-[10px] text-foreground-subtle">
                          {instance.public_ip || instance.private_ip || "无地址"} · {sshUserForImage(instance.os || "")}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <Button size="sm" onClick={() => void adopt()} disabled={!picked.size || busy === "adopt"}>
                    {busy === "adopt" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Boxes className="mr-1 size-3.5" />}
                    登记选中的 {picked.size || 0} 台
                  </Button>
                  <span className="text-[10px] text-foreground-subtle">登录用户按镜像自动推导；密钥由保险箱在部署时注入。</span>
                </div>
              </>
            )}
          </Section>

          <CloudVendorReference vendor={current} />
          {/* 控制台任务排在功能之后：它是过程信息，不该抢占"买机器/收编"的首屏。 */}
          <CloudTaskList tasks={tasks} busy={busy} onAdvance={advance} />

          
        </>
      ) : null}
    </div>
  );
}
