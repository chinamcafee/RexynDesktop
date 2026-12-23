import { useMemo, useState } from "react";
import {
  Boxes,
  CheckCircle2,
  CircleSlash,
  Database,
  HardDrive,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";

export type SourceKind = "independent" | "existing_kkrepo" | "compatible_service" | "deferred";
export type SourceOptionData = {
  id: string;
  kind: SourceKind;
  title: string;
  providerProject?: string;
  environment?: string;
  purpose: string;
  version?: string;
  optionalReason?: string;
  hardConstraints?: string[];
  visible: boolean;
  eligible: boolean;
  reason?: string;
  readsRepository?: boolean;
};
export type SlotChoiceData = {
  slot: string;
  purpose: string;
  capability: string;
  required: boolean;
  selectedId?: string;
  confirmed: boolean;
  autoSelected?: boolean;
  repair?: string;
  rebind?: string[];
};
export type ArtifactSourceCardData = {
  projectId: string;
  environmentId: string;
  provider: string;
  autoAuthorized?: boolean;
  revision?: number;
  confirmed?: boolean;
  options: SourceOptionData[];
  slots: SlotChoiceData[];
};

const KIND_META: Record<SourceKind, { label: string; hint: string; icon: typeof Server }> = {
  independent: {
    label: "明确独立",
    hint: "只读取内置清单，不读取任何制品库或仓库凭据",
    icon: Server,
  },
  existing_kkrepo: {
    label: "已有 kkRepo",
    hint: "复用同项目或团队当前可见的私有制品源",
    icon: Database,
  },
  compatible_service: {
    label: "其他兼容服务",
    hint: "版本与协议匹配的其它制品服务，凭据仅以保险库引用传递",
    icon: Boxes,
  },
  deferred: {
    label: "暂挂",
    hint: "暂不选择来源；不会转为公网源，也不会发起采购",
    icon: CircleSlash,
  },
};
const KIND_ORDER: SourceKind[] = ["independent", "existing_kkrepo", "compatible_service", "deferred"];

export function buildDefaultSourceCard(input: {
  projectId: string;
  environmentId: string;
  provider: string;
  slots?: { slot: string; purpose: string; capability?: string; required?: boolean }[];
  candidates?: {
    id: string;
    kind: SourceKind;
    providerProject: string;
    environment: string;
    purpose: string;
    version: string;
    healthy?: boolean;
    compatible?: boolean;
    visibility?: string;
    reason?: string;
  }[];
}): ArtifactSourceCardData {
  const options: SourceOptionData[] = [
    {
      id: "source_independent",
      kind: "independent",
      title: "明确独立（不读取任何制品库）",
      environment: input.environmentId,
      purpose: "按内置清单独立安装，不读取已有制品库",
      version: "builtin",
      hardConstraints: ["不读取已有仓库", "不发送仓库凭据", "按内置清单校验镜像"],
      visible: true,
      eligible: true,
      readsRepository: false,
    },
  ];
  for (const c of input.candidates ?? []) {
    if (c.visibility === "private" && c.providerProject !== input.projectId) continue;
    options.push({
      id: c.id,
      kind: c.kind,
      title: c.kind === "existing_kkrepo" ? `已有 kkRepo（${c.environment}）` : `${c.providerProject} · ${c.version}`,
      providerProject: c.providerProject,
      environment: c.environment,
      purpose: c.purpose,
      version: c.version,
      hardConstraints: ["仅本项目可见", "版本需与依赖槽兼容", "凭据只以保险库引用传递"],
      visible: true,
      eligible: (c.compatible ?? true) && (c.healthy ?? true),
      reason: c.reason ?? (!(c.healthy ?? true) ? "提供方服务异常" : !(c.compatible ?? true) ? "版本或协议不兼容" : "可绑定"),
      readsRepository: true,
    });
  }
  options.push({
    id: "source_deferred",
    kind: "deferred",
    title: "暂挂（先不选制品源）",
    environment: input.environmentId,
    purpose: "等待提供方发布或授权后再进入",
    version: "pending",
    optionalReason: "等待提供方发布或授权",
    hardConstraints: ["不转公网", "不创建采购", "补齐来源后重进"],
    visible: true,
    eligible: true,
    reason: "暂挂不会转为公网源",
  });
  const slots = input.slots ?? [
    { slot: "artifact-primary", purpose: "主应用镜像", capability: "artifact-source", required: true },
  ];
  return {
    projectId: input.projectId,
    environmentId: input.environmentId,
    provider: input.provider,
    autoAuthorized: false,
    revision: 1,
    options,
    slots: slots.map((s) => ({
      slot: s.slot,
      purpose: s.purpose,
      capability: s.capability ?? "artifact-source",
      required: s.required ?? true,
      confirmed: false,
    })),
  };
}

export function ArtifactSourceCardPanel({
  card,
  onChange,
  disabled = false,
  heading = "制品源与依赖槽",
}: {
  card: ArtifactSourceCardData;
  onChange?: (next: ArtifactSourceCardData) => void;
  disabled?: boolean;
  heading?: string;
}) {
  const [activeSlot, setActiveSlot] = useState(card.slots[0]?.slot ?? "");
  const [notice, setNotice] = useState("");
  const slot = card.slots.find((s) => s.slot === activeSlot) ?? card.slots[0];
  const groups = useMemo(
    () =>
      KIND_ORDER.map((kind) => ({
        kind,
        meta: KIND_META[kind],
        options: card.options.filter((o) => o.kind === kind && o.visible),
      })),
    [card.options],
  );
  const selected = card.options.find((o) => o.id === slot?.selectedId);
  const selectedFailed = Boolean(slot?.selectedId && selected && !selected.eligible);

  const choose = (optionId: string) => {
    if (!slot || disabled) return;
    if (slot.confirmed && slot.selectedId !== optionId && !selectedFailed) {
      setNotice("已确认选择受保护；只有来源失效后才能显式换绑或修复。");
      return;
    }
    const option = card.options.find((o) => o.id === optionId);
    if (!option || (!option.eligible && option.kind !== "deferred")) {
      setNotice(option?.reason || "该选项当前不可用");
      return;
    }
    if (option.kind === "deferred" && slot.required) {
      setNotice("必选依赖槽不能以暂挂确认；请选择独立、已有 kkRepo 或兼容服务，或暂挂后补齐再继续。");
      return;
    }
    const slots = card.slots.map((s) =>
      s.slot === slot.slot
        ? {
            ...s,
            selectedId: optionId,
            confirmed: option.kind !== "deferred",
            autoSelected: false,
            repair: undefined,
            rebind: undefined,
          }
        : s,
    );
    const allConfirmed = slots.length > 0 && slots.every((s) => !s.required || s.confirmed);
    const next = { ...card, slots, confirmed: allConfirmed, revision: (card.revision ?? 1) + 1 };
    setNotice(allConfirmed ? "该依赖槽已确认；后台出现的新候选不会改动已确认选择。" : "已选择当前槽位；其它槽位保持独立。");
    onChange?.(next);
  };

  const explicitRebind = () => {
    if (!slot?.selectedId) return;
    const slots = card.slots.map((s) =>
      s.slot === slot.slot ? { ...s, confirmed: false, repair: "请选择新的可用来源后确认" } : s,
    );
    setNotice("已解除失效槽位的锁定，请显式选择新的可用来源。");
    onChange?.({ ...card, slots, confirmed: false, revision: (card.revision ?? 1) + 1 });
  };

  const refresh = () => {
    setNotice("已重新核对来源；已确认槽位保持不变，新候选需手动选择。");
    onChange?.({ ...card, revision: (card.revision ?? 1) + 1 });
  };

  return (
    <section
      aria-label={heading}
      className="space-y-3 rounded-2xl border border-border bg-surface p-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-ui-sm font-medium text-foreground">
            <HardDrive size={15} aria-hidden="true" />
            {heading}
          </div>
          <p className="text-ui-caption leading-relaxed text-foreground-subtle">
            地域与采购前先确认每个依赖槽的来源 · {card.provider} / {card.environmentId}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {card.autoAuthorized ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground-subtle">
              <ShieldCheck size={12} aria-hidden="true" />
              已授权自动选（仅唯一候选）
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground-subtle">
              <Lock size={12} aria-hidden="true" />
              需人工确认
            </span>
          )}
          <Button size="sm" variant="outline" disabled={disabled} onClick={refresh}>
            <RefreshCw size={12} aria-hidden="true" />
            刷新来源
          </Button>
        </div>
      </div>

      {card.slots.length > 1 ? (
        <div role="tablist" aria-label="依赖槽" className="flex flex-wrap gap-1.5">
          {card.slots.map((s) => (
            <button
              key={s.slot}
              type="button"
              role="tab"
              aria-selected={s.slot === slot?.slot}
              className={
                "cursor-pointer rounded-lg border px-2.5 py-1.5 text-ui-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
                (s.slot === slot?.slot
                  ? "border-primary bg-primary/5 text-foreground"
                  : "border-border bg-background text-foreground-subtle hover:text-foreground")
              }
              onClick={() => setActiveSlot(s.slot)}
            >
              {s.purpose} · {s.slot}
              {s.confirmed ? " · 已确认" : ""}
            </button>
          ))}
        </div>
      ) : null}

      {slot ? (
        <div className="space-y-2 rounded-xl border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ui-sm font-medium text-foreground">{slot.purpose}</span>
            <span className="text-ui-caption text-foreground-subtle">
              槽位 {slot.slot} · {slot.required ? "必选" : "可选"}
            </span>
            {slot.confirmed ? (
              <span role="status" className="inline-flex items-center gap-1 text-ui-caption text-foreground">
                <CheckCircle2 size={13} aria-hidden="true" />
                已确认{slot.autoSelected ? "（授权自动预选）" : ""}
              </span>
            ) : (
              <span role="status" className="text-ui-caption text-foreground-subtle">
                待选择
              </span>
            )}
          </div>
          {slot.repair ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 px-2.5 py-2 text-ui-caption text-destructive">
              <TriangleAlert size={14} aria-hidden="true" />
              <span>{slot.repair}</span>
              {slot.confirmed ? (
                <Button size="sm" variant="outline" disabled={disabled} onClick={explicitRebind}>
                  显式换绑
                </Button>
              ) : null}
            </div>
          ) : null}
          {selected?.kind === "independent" ? (
            <p className="text-ui-caption text-foreground-subtle">
              独立安装不会读取仓库，也不会发送仓库凭据。
            </p>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-ui-caption text-foreground-subtle">
          {notice}
        </div>
      ) : null}

      <div className="grid gap-2.5 lg:grid-cols-2">
        {groups.map(({ kind, meta, options }) => {
          const Icon = meta.icon;
          return (
            <fieldset key={kind} className="min-w-0 space-y-1.5 rounded-xl border border-border bg-background p-3">
              <legend className="flex items-center gap-1.5 px-1 text-ui-caption font-medium text-foreground">
                <Icon size={13} aria-hidden="true" />
                {meta.label}
              </legend>
              <p className="text-ui-caption leading-relaxed text-foreground-subtle">{meta.hint}</p>
              {options.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-ui-caption text-foreground-subtle">
                  当前无可选来源；不会自动改用公网或其它项目私有服务。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {options.map((opt) => {
                    const active = slot?.selectedId === opt.id;
                    const unavailable = !opt.eligible && opt.kind !== "deferred";
                    const blocked = unavailable || (opt.kind === "deferred" && Boolean(slot?.required));
                    return (
                      <label
                        key={opt.id}
                        aria-label={`${meta.label}：${opt.title}`}
                        className={
                          "flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors focus-within:ring-2 focus-within:ring-ring " +
                          (active
                            ? "border-primary bg-primary/5"
                            : unavailable
                              ? "cursor-not-allowed border-border/60 opacity-70"
                              : "border-border hover:bg-surface")
                        }
                      >
                        <input
                          type="radio"
                          name={`source-${slot?.slot ?? "slot"}`}
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                          checked={active}
                          disabled={disabled || unavailable || (slot?.confirmed && !selectedFailed) || blocked}
                          onChange={() => choose(opt.id)}
                        />
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="flex flex-wrap items-center gap-1.5 text-ui-sm font-medium text-foreground">
                            <span className="break-words">{opt.title}</span>
                            {active ? (
                              <span className="rounded-full border border-border px-1.5 text-ui-caption text-foreground-subtle">
                                当前
                              </span>
                            ) : null}
                          </span>
                          <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-ui-caption text-foreground-subtle">
                            <span>提供环境 · {opt.environment || "未知"}</span>
                            <span>用途 · {opt.purpose}</span>
                            <span>版本 · {opt.version || "未声明"}</span>
                          </span>
                          {opt.optionalReason ? (
                            <span className="block text-ui-caption text-foreground-subtle">
                              可选原因 · {opt.optionalReason}
                            </span>
                          ) : null}
                          <span className="flex flex-wrap gap-1">
                            {(opt.hardConstraints ?? []).map((c) => (
                              <span
                                key={c}
                                className="rounded border border-border/70 bg-surface px-1.5 py-0.5 text-ui-caption text-foreground-subtle"
                              >
                                硬约束 · {c}
                              </span>
                            ))}
                          </span>
                          {unavailable ? (
                            <span className="block text-ui-caption text-destructive">
                              不可选 · {opt.reason || "当前不可用"}
                            </span>
                          ) : opt.kind === "deferred" && slot?.required ? (
                            <span className="block text-ui-caption text-foreground-subtle">
                              必选槽不可用暂挂确认；可先暂挂但不提交。
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          );
        })}
      </div>
    </section>
  );
}
