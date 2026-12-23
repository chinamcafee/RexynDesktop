import { useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Lock,
  LogIn,
  RefreshCw,
  ShieldAlert,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";

export type TodoKind =
  | "console_login"
  | "auto_processing"
  | "order_unknown"
  | "inventory_expired"
  | "has_downstream"
  | "retirement_resume";
export type TodoItemData = {
  id: string;
  kind: TodoKind;
  revision: number;
  taskRevision: number;
  owner: string;
  title?: string;
  nextStep: string;
  actionable: boolean;
  needsHuman?: boolean;
  blocked?: boolean;
  completed?: boolean;
  readOnly?: boolean;
  steps?: { member: string; state: string; detail?: string }[];
  upstreamImpact?: string[];
};
export type RetirementDeltaData = { kind: string; id: string; change: string; before?: string; after?: string };
export type RetirementViewData = {
  projectId: string;
  environmentId: string;
  availableFromPhase?: string;
  available: boolean;
  scopeDigest: string;
  revision: number;
  items: string[];
  blockers?: string[];
  requiresConfirm: boolean;
  requiresSecondConfirm?: boolean;
  confirmed: boolean;
  confirmedBy?: string;
  delta?: RetirementDeltaData[];
  retainsObjects?: string[];
  nextStep: string;
  chatDeleted?: boolean;
  recoveryRequired?: boolean;
  recoverySteps?: string[];
  actionable: boolean;
  cloudWrite: boolean;
};
export type UnifiedTodoViewData = {
  projectId: string;
  environmentId: string;
  taskRevision: number;
  deploymentPhase: string;
  activeTab?: string;
  disconnected?: boolean;
  items: TodoItemData[];
  pendingCount: number;
  upstreamImpact?: string[];
  retirement?: RetirementViewData;
  cloudWrite: boolean;
};

const KIND_LABEL: Record<TodoKind, string> = {
  console_login: "控制台登录",
  auto_processing: "自动处理",
  order_unknown: "订单未知",
  inventory_expired: "清单过期",
  has_downstream: "仍有下游",
  retirement_resume: "退役续办",
};

export function UnifiedTodoPanel({
  data,
  onConfirmRetirement,
  onMarkChatDeleted,
}: {
  data: UnifiedTodoViewData;
  onConfirmRetirement?: (
    view: RetirementViewData,
    secondConfirm: boolean,
  ) => void | Promise<void>;
  onMarkChatDeleted?: (view: RetirementViewData) => void | Promise<void>;
}) {
  const [confirming, setConfirming] = useState<"first" | "second" | "">("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const ret = data.retirement;
  const duplicateKinds = data.items.reduce<Record<string, number>>((acc, it) => {
    acc[it.kind] = (acc[it.kind] ?? 0) + 1;
    return acc;
  }, {});

  const confirm = async (second: boolean) => {
    if (!ret || !onConfirmRetirement) return;
    setBusy(true);
    setNotice("");
    try {
      await onConfirmRetirement(ret, second);
      setConfirming("");
      setNotice(second ? "已按当前范围二次确认退役；按差额执行并独立复核。" : "已由当前本人确认退役范围。");
    } finally {
      setBusy(false);
    }
  };
  const deleteChat = async () => {
    if (!ret || !onMarkChatDeleted) return;
    setBusy(true);
    try {
      await onMarkChatDeleted(ret);
      setNotice("已记录删除聊天；资源回收与保留对象不会被跳过，也不会触发云端动作。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="统一进度、待办与退役确认"
      className="space-y-3 rounded-2xl border border-border bg-surface p-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-ui-sm font-medium text-foreground">
            <Clock3 size={15} aria-hidden="true" />
            统一进度、待办与退役确认
          </div>
          <p className="break-words text-ui-caption text-foreground-subtle">
            任务修订 {data.taskRevision} · 阶段 {data.deploymentPhase} · 当前标签 {data.activeTab || "session"}
            {data.disconnected ? " · 已断线（保留同一修订）" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-ui-caption">
          <span className="rounded-full border border-border bg-background px-2 py-0.5 tabular-nums text-foreground">
            待办 {data.pendingCount}
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-foreground-subtle">
            云端写入 {data.cloudWrite ? "是" : "否"}
          </span>
        </div>
      </div>

      {notice ? (
        <div role="status" className="rounded-lg border border-border bg-background px-3 py-1.5 text-ui-caption text-foreground-subtle">
          {notice}
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="text-ui-caption font-medium text-foreground">成员待办分项</div>
        {data.items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-2 text-ui-caption text-foreground-subtle">
            没有待办；所有成员与自动处理均已完成。
          </p>
        ) : (
          <ul className="space-y-1.5">
            {data.items.map((it) => {
              const blocked = Boolean(it.blocked || !it.actionable);
              const Icon =
                it.kind === "console_login"
                  ? LogIn
                  : it.kind === "has_downstream"
                    ? TriangleAlert
                    : it.completed
                      ? CheckCircle2
                      : blocked
                        ? Lock
                        : RefreshCw;
              return (
                <li
                  key={it.id}
                  className={
                    "rounded-xl border px-3 py-2 " +
                    (it.actionable && !it.blocked
                      ? "border-border bg-background"
                      : "border-border/60 bg-background/60 opacity-80")
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon size={14} className="text-foreground-subtle" aria-hidden="true" />
                    <span className="text-ui-sm font-medium text-foreground">
                      {KIND_LABEL[it.kind] ?? it.kind}
                    </span>
                    {it.readOnly ? (
                      <span className="rounded border border-border px-1.5 text-ui-caption text-foreground-subtle">
                        只读对账
                      </span>
                    ) : null}
                    {it.taskRevision < data.taskRevision ? (
                      <span className="rounded border border-destructive/40 px-1.5 text-ui-caption text-destructive">
                        旧版本 {it.taskRevision} · 不可执行
                      </span>
                    ) : null}
                    {!it.actionable ? (
                      <span className="rounded border border-border px-1.5 text-ui-caption text-foreground-subtle">
                        仅当前本人可操作
                      </span>
                    ) : null}
                    {it.needsHuman ? (
                      <span className="rounded border border-border px-1.5 text-ui-caption text-foreground-subtle">
                        需本人
                      </span>
                    ) : null}
                    {it.completed ? (
                      <span className="text-ui-caption text-foreground-subtle">已完成</span>
                    ) : null}
                    {(duplicateKinds[it.kind] ?? 0) > 1 && !it.readOnly ? (
                      <span className="text-ui-caption text-foreground-subtle">同类仅保留一项</span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-ui-caption leading-relaxed text-foreground-subtle">{it.nextStep}</p>
                  {it.steps?.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {it.steps.map((s) => (
                        <span key={s.member} className="rounded border border-border/70 bg-surface px-1.5 py-0.5 text-ui-caption text-foreground-subtle">
                          {s.member} · {s.state}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {data.upstreamImpact?.length ? (
        <div className="rounded-xl border border-border bg-background p-3">
          <div className="flex items-center gap-1.5 text-ui-caption font-medium text-foreground">
            <ArrowUpRight size={13} aria-hidden="true" />
            上游影响
          </div>
          <ul className="mt-1 space-y-0.5 text-ui-caption text-foreground-subtle">
            {data.upstreamImpact.map((u) => (
              <li key={u} className="break-all">{u}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {ret ? (
        <div className="space-y-2 rounded-xl border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-ui-sm font-medium text-foreground">
              <ShieldAlert size={14} aria-hidden="true" />
              退役确认
            </span>
            {ret.confirmed ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground">
                <CheckCircle2 size={12} aria-hidden="true" />
                已确认 {ret.confirmedBy || ""}
              </span>
            ) : (
              <span className="rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground-subtle">
                待确认
              </span>
            )}
            {ret.requiresSecondConfirm ? (
              <span className="rounded-full border border-destructive/40 px-2 py-0.5 text-ui-caption text-destructive">
                范围变化 · 需二次确认
              </span>
            ) : null}
            <span className="ml-auto text-ui-caption text-foreground-subtle">
              任意部署阶段可达（当前 {ret.availableFromPhase || data.deploymentPhase}）
            </span>
          </div>
          <p className="break-all text-ui-caption text-foreground-subtle">
            清理项 {ret.items.length}：{ret.items.join("、") || "无"}
            {ret.retainsObjects?.length ? ` · 保留对象 ${ret.retainsObjects.join("、")}` : ""}
          </p>
          {ret.blockers?.length ? (
            <p role="alert" className="text-ui-caption text-destructive">
              阻断：{ret.blockers.join("、")}
            </p>
          ) : null}
          {ret.delta?.length ? (
            <ul className="space-y-1 rounded-lg border border-destructive/30 px-2.5 py-2 text-ui-caption" aria-label="退役范围差额">
              {ret.delta.map((d) => (
                <li key={d.kind + d.id + d.change} className="flex flex-wrap gap-x-2">
                  <span className="text-destructive">{d.change === "added" ? "新增" : d.change === "removed" ? "移出" : "变更"}</span>
                  <span className="text-foreground">{d.id}</span>
                  {d.before || d.after ? (
                    <span className="text-foreground-subtle">{d.before || "—"} → {d.after || "—"}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-ui-caption leading-relaxed text-foreground-subtle">{ret.nextStep}</p>
          {ret.chatDeleted ? (
            <div role="status" className="rounded-lg border border-border px-2.5 py-2 text-ui-caption text-foreground-subtle">
              聊天已删除；仍需完成资源回收与保留对象核对：
              {(ret.recoverySteps ?? []).join(" → ")}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {!ret.confirmed || ret.requiresSecondConfirm ? (
              <Button
                size="sm"
                disabled={busy || !ret.actionable || ret.chatDeleted}
                onClick={() => {
                  setConfirming(ret.requiresSecondConfirm ? "second" : "first");
                  setNotice("");
                }}
              >
                核对并确认退役
              </Button>
            ) : (
              <span className="text-ui-caption text-foreground-subtle">范围未变化，无需重复确认。</span>
            )}
            {onMarkChatDeleted ? (
              <Button size="sm" variant="outline" disabled={busy || ret.chatDeleted} onClick={() => void deleteChat()}>
                <Trash2 size={12} aria-hidden="true" />
                删除聊天（不跳过回收）
              </Button>
            ) : null}
          </div>
          {confirming && ret.actionable && !ret.chatDeleted ? (
            <div role="dialog" aria-label={confirming === "second" ? "二次确认退役差额" : "确认退役范围"} className="space-y-2 rounded-lg border border-primary/30 bg-surface p-3">
              <div className="text-ui-sm font-medium text-foreground">
                {confirming === "second" ? "请再次确认已变化的退役范围与差额" : "请确认当前退役范围"}
              </div>
              <p className="text-ui-caption text-foreground-subtle">
                {confirming === "second"
                  ? "范围已变化：新增/移出项如上；确认后仅按新范围执行，旧确认不会扩权。"
                  : "确认者必须是当前本人；未变化部分不会重复询问。"}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void confirm(confirming === "second")}>
                  {confirming === "second" ? "二次确认并执行" : "确认当前范围"}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("")}>
                  取消
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
