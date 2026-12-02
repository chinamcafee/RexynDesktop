import { useId, useState, type ReactElement, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";

/**
 * 零表单交互原语。
 *
 * 产品铁律：用户不填表。凡是需要"值"的地方，值由 Agent 采集（Vibe 会话、
 * Discover、保险箱、清单），界面只负责**呈现事实**与**让人在少数选项里选**。
 *
 * 因此这里只有四类东西：
 * 1. Fact*：只读事实（可复制），没有可编辑态；
 * 2. Choice*：从系统给出的选项里点一个，不需要任何前置知识；
 * 3. AskDock：唯一的文本入口，它打开的是 Vibe 会话，不是表单；
 * 4. Approval/Phase：把"要花钱/要动手"的事实摊开，让人点同意或不同意。
 */

/* ------------------------------------------------------------------ *
 * 基础元素
 * ------------------------------------------------------------------ */

const TONE_TEXT: Record<string, string> = {
  neutral: "text-foreground-subtle",
  primary: "text-primary",
  success: "text-emerald-600",
  warning: "text-amber-600",
  danger: "text-destructive",
};

const TONE_PILL: Record<string, string> = {
  neutral: "border-border bg-background text-foreground-subtle",
  primary: "border-primary/30 bg-primary/10 text-primary",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
  warning: "border-amber-500/35 bg-amber-500/10 text-amber-600",
  danger: "border-destructive/35 bg-destructive/10 text-destructive",
};

export type Tone = keyof typeof TONE_PILL;

export function StatusPill(props: {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
  className?: string;
}): ReactElement {
  const tone = props.tone ?? "neutral";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium leading-4",
        TONE_PILL[tone],
        props.className,
      )}
    >
      {props.dot ? <span className="size-1.5 rounded-full bg-current" /> : null}
      {props.children}
    </span>
  );
}

export function Eyebrow(props: { children: ReactNode; className?: string }): ReactElement {
  return (
    <div className={cn("text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground-subtle", props.className)}>
      {props.children}
    </div>
  );
}

/** 页面级标题：一个页面只有一个，避免每张卡都抢注意力。 */
export function PageHeader(props: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}): ReactElement {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {props.eyebrow ? <Eyebrow className="mb-1">{props.eyebrow}</Eyebrow> : null}
        <h1 className="text-lg font-semibold tracking-tight text-foreground">{props.title}</h1>
        {props.description ? (
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-foreground-subtle">{props.description}</p>
        ) : null}
      </div>
      {props.actions ? <div className="flex flex-wrap items-center gap-2">{props.actions}</div> : null}
    </header>
  );
}

/** 区块：标题 + 一句说明 + 内容；不做边框堆叠，靠留白分组。 */
export function Section(props: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}): ReactElement {
  return (
    <section className={cn("space-y-3", props.className)}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold tracking-tight text-foreground">{props.title}</h2>
          {props.description ? (
            <p className="mt-0.5 text-[11px] leading-relaxed text-foreground-subtle">{props.description}</p>
          ) : null}
        </div>
        {props.actions ? <div className="flex flex-wrap items-center gap-1.5">{props.actions}</div> : null}
      </div>
      {props.children}
    </section>
  );
}

/**
 * 折叠参考区：默认收起，只留一行摘要。
 *
 * 用于"读一次就够"的信息（厂商差异、能力矩阵、历史任务）。它们必须可查，
 * 但不该和主功能抢首屏；展开后内容仍然完整，不做二次跳转。
 */
export function CollapsibleSection(props: {
  title: string;
  description?: string;
  summary?: string[];
  defaultOpen?: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface/50">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
      >
        <span className="text-xs font-semibold text-foreground">{props.title}</span>
        {props.summary?.map((item) => (
          <span key={item} className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-foreground-subtle">
            {item}
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1 text-[10px] text-foreground-subtle">
          {open ? "收起" : "展开"}
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", open && "rotate-180")} />
        </span>
      </button>
      {open ? (
        <div className="border-t border-border/70 px-4 py-3">
          {props.description ? (
            <p className="mb-3 text-[11px] leading-relaxed text-foreground-subtle">{props.description}</p>
          ) : null}
          {props.children}
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * 只读事实
 * ------------------------------------------------------------------ */

export interface Fact {
  label: string;
  value: ReactNode;
  hint?: string;
  mono?: boolean;
  copy?: string;
  tone?: Tone;
}

export function FactSheet(props: { rows: Fact[]; columns?: 1 | 2 | 3 | 4; className?: string }): ReactElement {
  const [copied, setCopied] = useState("");
  const columns = props.columns ?? 2;
  async function copy(key: string, value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(""), 1400);
    } catch {
      // 剪贴板不可用时静默：值本身仍然可选。
    }
  }
  return (
    <dl
      className={cn(
        "grid gap-x-5 gap-y-3",
        columns === 1 && "grid-cols-1",
        columns === 2 && "sm:grid-cols-2",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        columns === 4 && "grid-cols-2 lg:grid-cols-4",
        props.className,
      )}
    >
      {props.rows.map((row) => (
        <div key={row.label} className="min-w-0">
          <dt className="text-[10px] uppercase tracking-wide text-foreground-subtle">{row.label}</dt>
          <dd className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0 break-words text-xs leading-relaxed",
                row.mono && "font-mono text-[11px]",
                row.tone ? TONE_TEXT[row.tone] : "text-foreground",
              )}
              title={typeof row.value === "string" ? row.value : undefined}
            >
              {row.value || "—"}
            </span>
            {row.copy ? (
              <button
                type="button"
                onClick={() => void copy(row.label, row.copy ?? "")}
                className="shrink-0 rounded p-0.5 text-foreground-subtle transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                aria-label={`复制${row.label}`}
                title={copied === row.label ? "已复制" : `复制${row.label}`}
              >
                {copied === row.label ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              </button>
            ) : null}
          </dd>
          {row.hint ? <p className="mt-0.5 text-[10px] leading-relaxed text-foreground-subtle">{row.hint}</p> : null}
        </div>
      ))}
    </dl>
  );
}

export function MetricStrip(props: {
  items: { label: string; value: string; hint?: string; tone?: Tone }[];
  className?: string;
}): ReactElement {
  return (
    <div
      className={cn(
        "grid gap-2",
        props.items.length <= 2
          ? "grid-cols-2"
          : props.items.length === 3
            ? "grid-cols-2 sm:grid-cols-3"
            : "grid-cols-2 lg:grid-cols-4",
        props.className,
      )}
    >
      {props.items.map((item) => (
        <div key={item.label} className="rounded-xl border border-border bg-background px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-foreground-subtle">{item.label}</div>
          <div className={cn("mt-0.5 text-lg font-semibold tabular-nums", item.tone ? TONE_TEXT[item.tone] : "text-foreground")}>
            {item.value}
          </div>
          {item.hint ? (
            <div className="mt-0.5 truncate text-[10px] text-foreground-subtle" title={item.hint}>
              {item.hint}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 仪表盘原语
 * ------------------------------------------------------------------ */

/**
 * 健康分环：数字大、说明小，颜色只表达状态。
 *
 * 环本身不是装饰：它把"100 分里丢了多少"变成一眼可见的长度，比分数的
 * 小数点更容易读。低于 60 时用 danger，60–85 用 warning。
 */
export function ScoreRing(props: {
  value: number;
  max?: number;
  caption?: string;
  tone?: Tone;
  size?: number;
  className?: string;
}): ReactElement {
  const max = props.max && props.max > 0 ? props.max : 100;
  const ratio = Math.max(0, Math.min(1, props.value / max));
  const size = props.size ?? 108;
  const stroke = 9;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const tone = props.tone ?? (ratio >= 0.85 ? "success" : ratio >= 0.6 ? "warning" : "danger");
  return (
    <div className={cn("relative shrink-0", props.className)} style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className={cn("size-full -rotate-90", TONE_TEXT[tone])}
        role="img"
        aria-label={`健康分 ${Math.round(props.value)} / ${max}`}
      >
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-border" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[26px] font-semibold leading-none tabular-nums text-foreground">
          {Math.round(props.value)}
        </span>
        {props.caption ? (
          <span className="mt-1 text-[9px] uppercase tracking-[0.12em] text-foreground-subtle">{props.caption}</span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 趋势图：只画一条线和一个面积，不加坐标轴网格。
 *
 * 仪表盘里的趋势是用来判断"在涨还是在降"的，不是用来读精确值的：
 * 精确值放在标题旁与每个点的 title 里。因此这里刻意保持极简——
 * 三条极淡的水平参考线 + 一条主线 + 末点标记。
 */
export function TrendChart(props: {
  points: { label: string; value: number }[];
  formatValue?: (value: number) => string;
  tone?: Tone;
  height?: number;
  className?: string;
}): ReactElement {
  const gradientId = useId().replace(/[:]/g, "");
  const tone = props.tone ?? "primary";
  const height = props.height ?? 132;
  const format = props.formatValue ?? ((value: number) => String(value));
  const points = props.points;
  const max = Math.max(1, ...points.map((point) => point.value));
  // Round the ceiling so a flat line does not hug the top edge.
  const ceiling = max * 1.15;
  const plot = (value: number): number => 8 + (1 - value / ceiling) * 84;

  if (points.length === 0) {
    return <div className={cn("flex items-center justify-center text-[11px] text-foreground-subtle", props.className)} style={{ height }}>还没有成本数据</div>;
  }

  const coordinates = points.map((point, index) => {
    const x = points.length === 1 ? 50 : (index / (points.length - 1)) * 100;
    return { x, y: plot(point.value), point };
  });
  const line = coordinates.map((entry, index) => `${index === 0 ? "M" : "L"}${entry.x.toFixed(2)},${entry.y.toFixed(2)}`).join(" ");
  const area = `${line} L100,100 L0,100 Z`;
  const last = coordinates[coordinates.length - 1];
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];

  return (
    <div className={cn("relative", props.className)} style={{ height }}>
      <div className={cn("absolute inset-0", TONE_TEXT[tone])}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.26" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[8, 50, 92].map((y) => (
            <line key={y} x1="0" y1={y} x2="100" y2={y} stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          <path d={area} fill={`url(#${gradientId})`} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          {coordinates.map((entry) => (
            <rect key={entry.point.label} x={entry.x - 0.6} y="0" width="1.2" height="100" fill="transparent">
              <title>{`${entry.point.label} · ${format(entry.point.value)}`}</title>
            </rect>
          ))}
        </svg>
      </div>
      {points.length > 1 && last ? (
        <span
          className={cn(
            "pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-current",
            TONE_TEXT[tone],
          )}
          style={{ left: `${last.x}%`, top: `${last.y}%` }}
        />
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between text-[10px] text-foreground-subtle">
        <span>{firstPoint?.label ?? ""}</span>
        <span>{lastPoint?.label ?? ""}</span>
      </div>
      <div className="pointer-events-none absolute left-0 top-0 rounded bg-background/70 px-1 text-[10px] text-foreground-subtle">
        {format(max)}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 选项（不是表单：选项由系统给出）
 * ------------------------------------------------------------------ */

export interface ChoiceOption {
  id: string;
  title: string;
  meta?: string;
  detail?: string;
  badge?: string;
  icon?: ReactNode;
  disabled?: boolean;
  hint?: string;
}

export function ChoiceDeck(props: {
  options: ChoiceOption[];
  value?: string;
  onSelect: (id: string) => void;
  columns?: 1 | 2 | 3 | 4;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}): ReactElement {
  const columns = props.columns ?? 3;
  return (
    <div
      role="group"
      aria-label={props.label}
      className={cn(
        "grid gap-2",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 sm:grid-cols-2",
        columns === 3 && "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3",
        columns === 4 && "grid-cols-2 lg:grid-cols-4",
        props.className,
      )}
    >
      {props.options.map((option) => {
        const selected = props.value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={selected}
            disabled={option.disabled}
            onClick={() => props.onSelect(option.id)}
            className={cn(
              "group relative flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition-all duration-150",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              selected
                ? "border-primary/60 bg-primary/[0.06] ring-1 ring-primary/25"
                : "border-border bg-background hover:-translate-y-px hover:border-primary/35 hover:shadow-sm",
              option.disabled && "cursor-not-allowed opacity-45 hover:translate-y-0 hover:border-border hover:shadow-none",
              props.size === "sm" && "p-2.5",
            )}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {option.icon ? (
                <span className={cn("shrink-0", selected ? "text-primary" : "text-foreground-subtle")}>{option.icon}</span>
              ) : null}
              <span className={cn("min-w-0 truncate font-medium", props.size === "sm" ? "text-[11px]" : "text-xs", selected ? "text-foreground" : "text-foreground")}>
                {option.title}
              </span>
              {option.badge ? (
                <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-[9px] font-semibold text-primary">
                  {option.badge}
                </span>
              ) : null}
              {selected ? <Check className="ml-auto size-3.5 shrink-0 text-primary" /> : null}
            </div>
            {option.meta ? (
              <div className={cn("truncate font-mono text-[10px]", selected ? "text-primary/80" : "text-foreground-subtle")} title={option.meta}>
                {option.meta}
              </div>
            ) : null}
            {option.detail ? <div className="text-[11px] leading-relaxed text-foreground-subtle">{option.detail}</div> : null}
            {option.hint ? <div className="text-[10px] text-foreground-subtle">{option.hint}</div> : null}
          </button>
        );
      })}
    </div>
  );
}

export function ChoiceChips(props: {
  options: { id: string; label: string; hint?: string }[];
  value?: string;
  onSelect: (id: string) => void;
  label?: string;
  className?: string;
}): ReactElement {
  return (
    <div role="group" aria-label={props.label} className={cn("flex flex-wrap gap-1.5", props.className)}>
      {props.options.map((option) => {
        const selected = props.value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={selected}
            onClick={() => props.onSelect(option.id)}
            title={option.hint}
            className={cn(
              "rounded-lg border px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              selected
                ? "border-primary/60 bg-primary/10 font-medium text-primary"
                : "border-border bg-background text-foreground-subtle hover:border-primary/35 hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Stepper(props: {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  suffix?: string;
}): ReactElement {
  const min = props.min ?? 1;
  const max = props.max ?? 20;
  return (
    <div className="inline-flex items-center rounded-lg border border-border bg-background">
      <button
        type="button"
        className="px-2.5 py-1 text-xs text-foreground-subtle transition-colors hover:text-foreground disabled:opacity-40"
        onClick={() => props.onChange(Math.max(min, props.value - 1))}
        disabled={props.value <= min}
        aria-label="减少"
      >
        −
      </button>
      <span className="min-w-8 text-center text-xs tabular-nums text-foreground">
        {props.value}
        {props.suffix ? <span className="ml-0.5 text-[10px] text-foreground-subtle">{props.suffix}</span> : null}
      </span>
      <button
        type="button"
        className="px-2.5 py-1 text-xs text-foreground-subtle transition-colors hover:text-foreground disabled:opacity-40"
        onClick={() => props.onChange(Math.min(max, props.value + 1))}
        disabled={props.value >= max}
        aria-label="增加"
      >
        +
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 状态与引导
 * ------------------------------------------------------------------ */

export function Callout(props: {
  tone?: "info" | "ok" | "warning" | "danger";
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}): ReactElement {
  const tone = props.tone ?? "info";
  const styles: Record<string, string> = {
    info: "border-border bg-background text-foreground-subtle",
    ok: "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-400",
    warning: "border-amber-500/35 bg-amber-500/[0.07] text-amber-700 dark:text-amber-400",
    danger: "border-destructive/35 bg-destructive/[0.06] text-destructive",
  };
  return (
    <div className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed", styles[tone], props.className)}>
      {tone === "warning" || tone === "danger" ? <TriangleAlert className="mt-px size-3.5 shrink-0" /> : null}
      <div className="min-w-0 flex-1">
        {props.title ? <div className="mb-0.5 text-xs font-semibold">{props.title}</div> : null}
        {props.children}
      </div>
      {props.action ? <div className="shrink-0">{props.action}</div> : null}
    </div>
  );
}

export function EmptyAsk(props: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center">
      <div className="flex size-9 items-center justify-center rounded-full bg-surface text-foreground-subtle">
        {props.icon ?? <Sparkles className="size-4" />}
      </div>
      <div className="text-xs font-medium text-foreground">{props.title}</div>
      <p className="max-w-md text-[11px] leading-relaxed text-foreground-subtle">{props.description}</p>
      {props.action ? <div className="mt-1">{props.action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 审批
 * ------------------------------------------------------------------ */

export function ApprovalCard(props: {
  title: string;
  subtitle?: string;
  cost?: string;
  costHint?: string;
  items: { label: string; value: string; tone?: Tone }[];
  impacts?: string[];
  approved?: boolean;
  busy?: boolean;
  approveLabel?: string;
  commitLabel?: string;
  onApprove?: () => void;
  onCommit?: () => void;
  onCancel?: () => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 bg-gradient-to-r from-primary/[0.05] to-transparent px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground">{props.title}</div>
          {props.subtitle ? <p className="mt-0.5 text-[11px] text-foreground-subtle">{props.subtitle}</p> : null}
        </div>
        {props.cost ? (
          <div className="text-right">
            <div className="text-lg font-semibold tabular-nums text-foreground">{props.cost}</div>
            {props.costHint ? <div className="text-[10px] text-foreground-subtle">{props.costHint}</div> : null}
          </div>
        ) : null}
      </div>
      <div className="grid gap-x-5 gap-y-2 px-4 py-3 sm:grid-cols-2">
        {props.items.map((item) => (
          <div key={item.label} className="flex items-baseline justify-between gap-2 border-b border-border/50 pb-1.5 last:border-0">
            <span className="text-[11px] text-foreground-subtle">{item.label}</span>
            <span className={cn("text-right text-[11px] font-medium", item.tone ? TONE_TEXT[item.tone] : "text-foreground")}>
              {item.value}
            </span>
          </div>
        ))}
      </div>
      {props.impacts?.length ? (
        <ul className="space-y-1 px-4 pb-3">
          {props.impacts.map((impact) => (
            <li key={impact} className="flex gap-1.5 text-[11px] leading-relaxed text-foreground-subtle">
              <ChevronRight className="mt-0.5 size-3 shrink-0" />
              {impact}
            </li>
          ))}
        </ul>
      ) : null}
      {props.children ? <div className="px-4 pb-3">{props.children}</div> : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 bg-surface/60 px-4 py-2.5">
        {props.approved ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
            <Check className="size-3.5" /> 已批准 · 单次有效
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {props.onCancel ? (
            <Button variant="ghost" size="sm" onClick={props.onCancel} disabled={props.busy}>
              取消
            </Button>
          ) : null}
          {props.onApprove ? (
            <Button variant="outline" size="sm" onClick={props.onApprove} disabled={props.busy || props.approved}>
              {props.approveLabel ?? "批准这笔支出"}
            </Button>
          ) : null}
          {props.onCommit ? (
            <Button size="sm" onClick={props.onCommit} disabled={props.busy}>
              {props.busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
              {props.commitLabel ?? "执行"}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function PhaseRail(props: {
  phases: { id: string; label: string; state: "done" | "active" | "todo"; detail?: string }[];
}): ReactElement {
  return (
    <ol className="flex flex-wrap items-center gap-1.5">
      {props.phases.map((phase, index) => (
        <li key={phase.id} className="flex items-center gap-1.5">
          <span
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px]",
              phase.state === "done" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
              phase.state === "active" && "border-primary/40 bg-primary/10 font-medium text-primary",
              phase.state === "todo" && "border-border bg-background text-foreground-subtle",
            )}
            title={phase.detail}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                phase.state === "done" && "bg-emerald-500",
                phase.state === "active" && "bg-primary",
                phase.state === "todo" && "bg-foreground-subtle/50",
              )}
            />
            {phase.label}
          </span>
          {index < props.phases.length - 1 ? <ArrowRight className="size-2.5 text-foreground-subtle/50" /> : null}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ *
 * Vibe 入口：唯一的文本输入
 * ------------------------------------------------------------------ */

export interface AskSuggestion {
  id: string;
  label: string;
  prompt: string;
  icon?: ReactNode;
}

export function AskDock(props: {
  title?: string;
  hint?: string;
  placeholder?: string;
  suggestions?: AskSuggestion[];
  onSubmit: (prompt: string) => void;
  busy?: boolean;
  className?: string;
  /** 收紧样式，用在侧栏或卡片内部。 */
  compact?: boolean;
}): ReactElement {
  const [value, setValue] = useState("");
  const inputId = useId();
  function submit(prompt: string): void {
    const text = prompt.trim();
    if (!text || props.busy) return;
    props.onSubmit(text);
    setValue("");
  }
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-border bg-surface",
        !props.compact && "shadow-sm",
        props.className,
      )}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
      <div className={cn("flex flex-col gap-2", props.compact ? "p-2.5" : "p-3.5")}>
        <div className="flex items-center gap-1.5">
          <Sparkles className="size-3.5 text-primary" />
          <span className="text-[11px] font-semibold text-foreground">{props.title ?? "交给 Agent"}</span>
          <span className="ml-auto text-[10px] text-foreground-subtle">{props.hint ?? "用一句话描述目标，Agent 会自己取数、自己补参数"}</span>
        </div>
        {props.suggestions?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {props.suggestions.map((suggestion) => (
              <button
                key={suggestion.id}
                type="button"
                onClick={() => submit(suggestion.prompt)}
                disabled={props.busy}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-foreground-subtle transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
              >
                {suggestion.icon}
                {suggestion.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex items-center gap-2 rounded-xl border border-border/80 bg-background px-2.5 py-1.5 focus-within:border-primary/50">
          <label htmlFor={inputId} className="sr-only">
            {props.title ?? "描述目标"}
          </label>
          <input
            id={inputId}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit(value);
              }
            }}
            placeholder={props.placeholder ?? "例如：把当前项目部署到腾讯云，预算控制在每月 300 元以内"}
            className="min-w-0 flex-1 bg-transparent py-1 text-xs text-foreground outline-none placeholder:text-foreground-subtle/70"
          />
          <Button size="sm" className="h-7 gap-1 px-2.5" onClick={() => submit(value)} disabled={props.busy || !value.trim()}>
            {props.busy ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />}
            发送
          </Button>
        </div>
      </div>
    </div>
  );
}
