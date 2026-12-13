import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Empty, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "./ui.js";
import {
  Callout,
  ChoiceDeck,
  Eyebrow,
  FactSheet,
  PhaseRail,
  type Fact,
} from "./workbench/cards.js";

/**
 * 部署应用（第 4 层）。
 *
 * recipe 只是"一串在已有机器上执行的脚本"。页面不认识 kkRepo / k3s / Devtron，
 * 它只按 recipe 声明的输入渲染表单、按拓扑校验机器数量、按步骤展示进度。
 * 新增一个软件 = 新增一个 recipe，这一页不需要改。
 */

interface InputField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  default?: string;
  options?: string[];
  help?: string;
  secret?: boolean;
  advanced?: boolean;
}

interface Topology {
  min_targets: number;
  max_targets: number;
  role_hint?: string[];
}

interface RecipeDescriptor {
  id: string;
  title: string;
  description: string;
  version: string;
  category: string;
  docs?: string;
  topology: Topology;
  inputs: InputField[];
  outputs?: { key: string; label: string; secret?: boolean }[];
  hints?: string[];
  estimated_minutes?: number;
}

interface MachineTarget {
  id: string;
  name: string;
  host: string;
  user: string;
  status: string;
  source: string;
}

interface Check {
  name: string;
  status: string;
  detail: string;
  next_step?: string;
}

interface DeploymentStep {
  id: string;
  title: string;
  status?: string;
  detail?: string;
  next_steps?: string[];
  scope?: string;
  targets?: string[];
  skipped?: boolean;
  reason?: string;
}

interface Deployment {
  id: string;
  recipe_id: string;
  recipe_title: string;
  name: string;
  target_ids: string[];
  inputs?: Record<string, string>;
  steps: DeploymentStep[];
  state: string;
  outputs?: Record<string, string>;
  /** secret 产出的保险箱引用（vault://...）；明文只在保险箱里。 */
  output_refs?: Record<string, string>;
  checks?: Check[];
  ready: boolean;
  last_error?: string;
  created_at?: string;
  updated_at?: string;
}

const STATE_TONE: Record<string, string> = {
  SUCCEEDED: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  RUNNING: "border-primary/40 bg-primary/10 text-primary",
  PLANNED: "border-border bg-background text-foreground-subtle",
  APPROVED: "border-primary/40 bg-primary/10 text-primary",
  FAILED: "border-destructive/40 bg-destructive/10 text-destructive",
  BLOCKED: "border-amber-500/40 bg-amber-500/10 text-amber-600",
  DRAFT: "border-border bg-background text-foreground-subtle",
};

const STEP_TONE: Record<string, string> = {
  DONE: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  RUNNING: "border-primary/40 bg-primary/10 text-primary",
  FAILED: "border-destructive/40 bg-destructive/10 text-destructive",
  SKIPPED: "border-border bg-background text-foreground-subtle",
  PENDING: "border-border bg-background text-foreground-subtle",
};

function badge(label: string, tone?: string): ReactElement {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
        tone ? STATE_TONE[tone] || STEP_TONE[tone] : "border-border bg-background text-foreground-subtle",
      )}
    >
      {label}
    </span>
  );
}

/** 需要人记住的密钥由系统生成，而不是让人想一个再填进来。 */
function generateSecret(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(36).padStart(2, "0")).join("").slice(0, 24);
}

export function RexynAppDeployPanel(props: { onAsk?: (prompt: string) => void } = {}): ReactElement {
  const [recipes, setRecipes] = useState<RecipeDescriptor[]>([]);
  const [machines, setMachines] = useState<MachineTarget[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [recipeId, setRecipeId] = useState("");
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<Deployment | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const recipe = useMemo(() => recipes.find((item) => item.id === recipeId), [recipes, recipeId]);

  const refreshLists = useCallback(async () => {
    try {
      const [recipePayload, machinePayload, deploymentPayload] = await Promise.all([
        bridge<{ recipes: RecipeDescriptor[] }>("/api/deploy/recipes"),
        bridge<{ machines: MachineTarget[] }>("/api/machines"),
        bridge<{ deployments: Deployment[] }>("/api/deployments"),
      ]);
      setRecipes(recipePayload.recipes || []);
      setMachines(machinePayload.machines || []);
      setDeployments(deploymentPayload.deployments || []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void refreshLists();
  }, [refreshLists]);

  // Recipe change resets values to that recipe's declared defaults. Secrets are
  // generated here, never typed by the operator: a password is a value the
  // system can produce, not a question it should ask.
  useEffect(() => {
    if (!recipe) return;
    const next: Record<string, string> = {};
    for (const field of recipe.inputs) {
      if (field.secret && !field.default) {
        next[field.key] = generateSecret();
      } else {
        next[field.key] = field.default || "";
      }
    }
    setInputs(next);
    setCurrent(null);
    setNotice("");
    setShowAdvanced(false);
  }, [recipe]);

  // Poll while a plan or apply is running. Both run asynchronously because they
  // can take minutes (SSH probe, package install) and the desktop proxy times out
  // long before that.
  const deploymentId = current?.id;
  useEffect(() => {
    if ((busy !== "plan" && busy !== "apply") || !deploymentId) return;
    const timer = window.setInterval(async () => {
      try {
        const payload = await bridge<{ deployment: Deployment }>(
          `/api/deployments?id=${encodeURIComponent(deploymentId)}`,
        );
        setCurrent(payload.deployment);
        if (busy === "plan" && ["PLANNED", "FAILED"].includes(payload.deployment.state)) {
          setBusy("");
          setNotice(payload.deployment.ready ? "检查通过，可以审批。" : "检查未通过，请看 FAIL 项。");
        }
        if (busy === "apply" && ["SUCCEEDED", "FAILED", "BLOCKED"].includes(payload.deployment.state)) {
          setBusy("");
          setNotice(
            payload.deployment.state === "SUCCEEDED"
              ? "部署完成。"
              : payload.deployment.state === "BLOCKED"
                ? "部署停在需要人工输入的步骤。"
                : "部署失败；已完成的步骤会保留，可直接重试。",
          );
          void refreshLists();
        }
      } catch (cause) {
        setError(errorText(cause));
        setBusy("");
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [busy, deploymentId, refreshLists]);

  async function createDeployment() {
    if (!recipe) return;
    setBusy("create");
    setError("");
    setNotice("");
    try {
      const payload = await bridge<{ deployment: Deployment }>("/api/deployments", "POST", {
        recipe_id: recipe.id,
        target_ids: targetIds,
        inputs,
      });
      setCurrent(payload.deployment);
      setNotice("草稿已创建。下一步点「检查」：它会 SSH 探活并按 recipe 要求校验容量。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function plan() {
    if (!current) return;
    setBusy("plan");
    setError("");
    setNotice("");
    try {
      await bridge(`/api/deployments/plan?async=1`, "POST", { deployment_id: current.id });
    } catch (cause) {
      setError(errorText(cause));
      setBusy("");
    }
  }

  async function approve() {
    if (!current) return;
    setBusy("approve");
    setError("");
    try {
      const payload = await bridge<{ deployment: Deployment; error?: { reason?: string } }>(
        "/api/deployments/approve",
        "POST",
        { deployment_id: current.id, actor: "desktop" },
      );
      setCurrent(payload.deployment);
      setNotice("已审批。执行会真正改动机器，确认后再点「执行」。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function apply() {
    if (!current) return;
    if (!window.confirm("执行会在选中机器上运行安装脚本，可能改变系统状态。继续？")) return;
    setBusy("apply");
    setError("");
    setNotice("");
    try {
      await bridge(`/api/deployments/apply?async=1`, "POST", { deployment_id: current.id, actor: "desktop" });
    } catch (cause) {
      setError(errorText(cause));
      setBusy("");
    }
  }

  async function openDeployment(id: string) {
    setBusy("load");
    try {
      const payload = await bridge<{ deployment: Deployment }>(`/api/deployments?id=${encodeURIComponent(id)}`);
      setCurrent(payload.deployment);
      setRecipeId(payload.deployment.recipe_id);
      setTargetIds(payload.deployment.target_ids || []);
      setNotice("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  const advancedInputs = recipe?.inputs.filter((field) => field.advanced) || [];

  return (
    <div className="flex flex-col gap-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel title="选择 recipe" description="recipe 只描述「在已有 Linux 上装什么」，不创建云资源。">
          <div className="grid gap-2 md:grid-cols-2">
            {recipes.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRecipeId(item.id)}
                className={cn(
                  "rounded-xl border p-3 text-left transition",
                  item.id === recipeId ? "border-primary/60 bg-selected" : "border-border bg-surface hover:border-border-strong",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">{item.title}</span>
                  <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">{item.category}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-foreground-subtle">{item.description}</p>
                <div className="mt-1.5 text-[11px] text-foreground-subtle">
                  {item.topology.min_targets === item.topology.max_targets
                    ? `${item.topology.min_targets} 台机器`
                    : `${item.topology.min_targets}–${item.topology.max_targets} 台机器`}
                  {item.estimated_minutes ? ` · 约 ${item.estimated_minutes} 分钟` : ""}
                </div>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title="部署记录" description="点击可查看步骤与恢复执行。">
          {deployments.length === 0 ? (
            <Empty>还没有部署记录。</Empty>
          ) : (
            <div className="max-h-72 space-y-1.5 overflow-y-auto">
              {deployments.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void openDeployment(item.id)}
                  className={cn(
                    "w-full rounded-lg border px-2.5 py-2 text-left",
                    current?.id === item.id ? "border-primary/50 bg-selected" : "border-border bg-background",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">{item.name}</span>
                    {badge(item.state, item.state)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-foreground-subtle">
                    {item.recipe_title} · {formatTime(item.updated_at)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {recipe ? (
        <Panel
          title={`${recipe.title} · 参数与目标`}
          description="参数由 Agent 采集或按 recipe 默认值生成；这里只呈现最终值，不提供输入框。"
          actions={recipe.docs ? <span className="text-[11px] text-foreground-subtle">{recipe.docs}</span> : undefined}
        >
          <div className="flex flex-wrap items-center gap-2">
            <PhaseRail
              phases={[
                { id: "draft", label: "草稿", state: current ? "done" : "active" },
                {
                  id: "plan",
                  label: "检查",
                  state:
                    current?.state === "PLANNED" || current?.state === "APPROVED"
                      ? "done"
                      : current
                        ? "active"
                        : "todo",
                },
                {
                  id: "approve",
                  label: "审批",
                  state: current?.state === "APPROVED" ? "done" : current?.state === "PLANNED" ? "active" : "todo",
                },
                {
                  id: "apply",
                  label: "执行",
                  state: current?.state === "SUCCEEDED" ? "done" : current?.state === "APPROVED" ? "active" : "todo",
                },
              ]}
            />
            <span className="ml-auto text-[10px] text-foreground-subtle">
              需要 {recipe.topology.min_targets}
              {recipe.topology.max_targets !== recipe.topology.min_targets ? `–${recipe.topology.max_targets}` : ""} 台机器
            </span>
          </div>

          <div className="mt-3 rounded-xl border border-border bg-background p-3">
            <Eyebrow className="mb-2">参数（只读）</Eyebrow>
            <FactSheet
              columns={3}
              rows={recipe.inputs
                .filter((field) => !field.advanced)
                .map<Fact>((field) => {
                  const value = inputs[field.key] || "";
                  return {
                    label: field.label + (field.required ? " *" : ""),
                    value: field.secret ? (value ? "已生成 · 将写入保险箱" : "待采集") : value || "待采集",
                    hint: field.help,
                    mono: !field.secret && Boolean(value),
                    tone: field.required && !value ? "warning" : undefined,
                  };
                })}
            />
            {advancedInputs.length ? (
              <div className="mt-3 border-t border-border/60 pt-2">
                <button
                  type="button"
                  className="text-[11px] text-primary hover:underline"
                  onClick={() => setShowAdvanced((value) => !value)}
                >
                  {showAdvanced ? "收起高级参数" : `高级参数（${advancedInputs.length}，由 Agent 决定）`}
                </button>
                {showAdvanced ? (
                  <FactSheet
                    className="mt-2"
                    columns={3}
                    rows={advancedInputs.map<Fact>((field) => ({
                      label: field.label,
                      value: field.secret ? (inputs[field.key] ? "已生成" : "待采集") : inputs[field.key] || "默认",
                      hint: field.help,
                      mono: true,
                    }))}
                  />
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs text-foreground-subtle">目标机器</span>
              <span className="text-[10px] text-foreground-subtle">按点选顺序，第一台是 leader</span>
            </div>
            {machines.length === 0 ? (
              <Callout
                tone="warning"
                title="还没有可用的机器"
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      props.onAsk?.(
                        "接管一台已有机器：先探测可达性，再登记为 SSH 目标并标注所属项目与环境。",
                      )
                    }
                  >
                    让 Agent 接入
                  </Button>
                }
              >
                设备清单为空。可以让 Agent 从云实例收编，或直接接入一台已有主机。
              </Callout>
            ) : (
              <ChoiceDeck
                label="选择目标机器"
                columns={3}
                size="sm"
                value=""
                onSelect={(id) => {
                  const index = targetIds.indexOf(id);
                  setTargetIds(index >= 0 ? targetIds.filter((item) => item !== id) : [...targetIds, id]);
                }}
                options={machines.map((machine) => {
                  const index = targetIds.indexOf(machine.id);
                  return {
                    id: machine.id,
                    title: machine.name,
                    meta: `${machine.host} · ${machine.user}`,
                    badge: index >= 0 ? (index === 0 ? "leader" : `#${index + 1}`) : undefined,
                    detail: machine.status === "READY" ? "探活通过" : machine.status,
                  };
                })}
              />
            )}
          </div>
          {recipe.hints?.length ? (
            <ul className="mt-3 list-disc space-y-1 rounded-lg border border-border bg-background px-4 py-2 text-[11px] text-foreground-subtle">
              {recipe.hints.map((hint) => (
                <li key={hint}>{hint}</li>
              ))}
            </ul>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!targetIds.length}
              onClick={() =>
                props.onAsk?.(
                  `用 ${recipe.title} 部署到 ${targetIds
                    .map((id) => machines.find((machine) => machine.id === id)?.name || id)
                    .join("、")}。参数按 recipe 默认值与已生成值执行；缺什么你自己补，不要问我。先出计划与影响面，等我审批后再执行。`,
                )
              }
            >
              交给 Agent 部署
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void createDeployment()}
              disabled={busy === "create" || targetIds.length === 0}
            >
              用默认值建草稿
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void plan()}
              disabled={!current || busy === "plan" || busy === "create"}
            >
              检查
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void approve()}
              disabled={!current || current.state !== "PLANNED" || !current.ready || busy === "approve"}
            >
              审批
            </Button>
            <Button
              size="sm"
              onClick={() => void apply()}
              disabled={
                !current ||
                !["APPROVED", "FAILED", "BLOCKED"].includes(current.state) ||
                busy === "apply"
              }
            >
              执行
            </Button>
            {busy === "plan" || busy === "apply" ? (
              <span className="text-[11px] text-foreground-subtle">
                {busy === "plan" ? "正在探活与校验…" : "正在机器上执行脚本…"}
              </span>
            ) : null}
          </div>

        </Panel>
      ) : null}

      {current ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {current.state === "SUCCEEDED" ? (
            <div className="xl:col-span-2">
              <DeploymentCompletion deployment={current} />
            </div>
          ) : null}
          <Panel
            title="执行计划与步骤"
            description={current.ready ? "检查通过。" : "有检查项未通过，执行会被拒绝。"}
            actions={badge(current.state, current.state)}
          >
            {current.checks?.length ? (
              <div className="mb-2 space-y-1">
                {current.checks.map((check, index) => (
                  <div key={`${check.name}-${index}`} className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="min-w-0 truncate text-foreground-subtle" title={check.detail}>
                      {check.name}：{check.detail}
                    </span>
                    {badge(check.status, check.status === "PASS" ? "SUCCEEDED" : check.status === "FAIL" ? "FAILED" : undefined)}
                  </div>
                ))}
              </div>
            ) : null}
            <div className="space-y-1.5">
              {current.steps.map((step) => (
                <div key={step.id} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-foreground">{step.title}</span>
                    {badge(step.status || (step.skipped ? "SKIPPED" : "PENDING"), step.status || (step.skipped ? "SKIPPED" : "PENDING"))}
                  </div>
                  {step.detail ? <p className="mt-0.5 text-[11px] text-foreground-subtle">{step.detail}</p> : null}
                  {step.reason ? <p className="mt-0.5 text-[11px] text-amber-700">{step.reason}</p> : null}
                  {step.next_steps?.length ? (
                    <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">
                      {step.next_steps.map((next) => (
                        <li key={next}>{next}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
            {current.last_error ? <Notice tone="error">{current.last_error}</Notice> : null}
          </Panel>

          <Panel
            title="产出"
            description="secret 类产出不再写入部署记录：明文只在凭据保险箱（本机）里，这里只保留引用。"
          >
            {(current.outputs && Object.keys(current.outputs).length) ||
            Object.keys(current.output_refs ?? {}).length ? (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>键</th>
                    <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>值</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(current.outputs ?? ({} as Record<string, string>)).map(([key, value]) => (
                    <tr key={key}>
                      <td className={cn(TABLE_CELL, "px-2 py-1")}>{key}</td>
                      <td className={cn(TABLE_CELL, "px-2 py-1 break-all")}>{value}</td>
                    </tr>
                  ))}
                  {Object.entries(current.output_refs ?? ({} as Record<string, string>)).map(([key, ref]) => (
                    <tr key={`ref-${key}`}>
                      <td className={cn(TABLE_CELL, "px-2 py-1")}>{key}</td>
                      <td className={cn(TABLE_CELL, "px-2 py-1 break-all font-mono text-[11px] text-foreground-subtle")}>
                        {ref}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>执行完成后这里会显示 recipe 声明的产出。</Empty>
            )}
          </Panel>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 部署完成总结。
 *
 * 需求来自一次真实试用：kkRepo 装完后，登录地址、用户名、密码、API Token 散落
 * 在对话、机器文件和部署记录三处，用户只能追问「用户名密码是什么」。这里把四
 * 项固定成一块「专属区域」，部署成功即出现。
 *
 * 数据驱动而不是写死 recipe：只有产出里确实有这几项时才渲染，因此别的 recipe
 * 不会看到一块空的 kkRepo 卡片。secret 产出在接口层已打码，这里如实显示「已隐藏」
 * 并指出机器上的 0600 汇总文件，不假装能展示明文。
 */
const SUMMARY_FIELDS: { key: string; label: string }[] = [
  { key: "endpoint", label: "登录地址" },
  { key: "admin_user", label: "用户名" },
  { key: "admin_password", label: "密码" },
  { key: "admin_token", label: "API Token" },
];

const MASK_MARK = "******";

function DeploymentCompletion(props: { deployment: Deployment }): ReactElement | null {
  const outputs = props.deployment.outputs ?? {};
  const outputRefs = props.deployment.output_refs ?? {};
  // 至少要有一个登录信息才值得占一块区域；四项齐全才算完整。
  const available = SUMMARY_FIELDS.filter((field) => (outputs[field.key] ?? "") !== "" || Boolean(outputRefs[field.key]));
  if (available.length === 0) return null;
  const complete = available.length === SUMMARY_FIELDS.length;
  const summaryPath = outputs.summary_path || "/opt/kkrepo/conf/deploy-summary.txt";
  const sealed = available.filter((field) => Boolean(outputRefs[field.key])).length;

  return (
    <Panel
      title="部署完成总结"
      description={
        complete
          ? sealed > 0
            ? "密码与 Token 已存入本机凭据保险箱（明文不再写进部署记录）。"
            : "登录这套 kkRepo 需要的全部信息；密码与 Token 只在机器上保留明文。"
          : "本次部署是旧版 recipe，缺少下面标记的产出；重新部署一次即可补齐。"
      }
      actions={badge("SUCCEEDED", "SUCCEEDED")}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {SUMMARY_FIELDS.map((row) => {
          const value = outputs[row.key] ?? "";
          const inVault = Boolean(outputRefs[row.key]);
          const missing = value === "" && !inVault;
          const masked = !missing && !inVault && value.includes(MASK_MARK);
          return (
            <div
              key={row.key}
              className={cn(
                "rounded-lg border px-3 py-2",
                missing ? "border-dashed border-border bg-transparent" : "border-border bg-background",
              )}
            >
              <div className="text-[11px] text-foreground-subtle">{row.label}</div>
              <div className="mt-0.5 flex items-center gap-2">
                <span
                  className={cn(
                    "min-w-0 flex-1 break-all font-mono text-xs",
                    missing || masked || inVault ? "text-foreground-subtle" : "text-foreground",
                  )}
                >
                  {missing
                    ? "未产出（旧版 recipe，请重新部署）"
                    : inVault
                      ? "已存入凭据保险箱"
                      : masked
                        ? "已隐藏（见下方文件）"
                        : value}
                </span>
                {missing || masked || inVault ? null : <CopyValue value={value} />}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-foreground-subtle">
        {sealed > 0 ? (
          <>
            明文在「RexynOps → 凭据保险箱 → 本机」下，按条目「查看内容」并留读取审计。机器的{" "}
            <span className="font-mono">{summaryPath}</span>（0600）仍是第二份副本。
          </>
        ) : (
          <>
            明文凭据写在机器的 <span className="font-mono">{summaryPath}</span>（0600）。在部署终端里执行{" "}
            <span className="font-mono">sudo cat {summaryPath}</span> 即可取回，不要把它贴回对话。
          </>
        )}
      </p>
    </Panel>
  );
}

function CopyValue(props: { value: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] text-foreground-subtle transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(props.value)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1_500);
          })
          .catch(() => setCopied(false));
      }}
    >
      {copied ? "已复制" : "复制"}
    </button>
  );
}
