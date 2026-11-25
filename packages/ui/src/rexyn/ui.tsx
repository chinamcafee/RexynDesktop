import type { ReactElement, ReactNode } from "react";
import { cn } from "@/components/lib/utils.js";

/**
 * Small layout primitives shared by the RexynOps panels.
 *
 * They exist so the three panels moved out of the former standalone console read
 * as part of this page: same border, same surface, same label scale. Anything
 * that needs a real control still uses the design-system components.
 */

export function Panel(props: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}): ReactElement {
  return (
    <section className={cn("rounded-xl border border-border bg-surface p-4", props.className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{props.title}</h2>
          {props.description ? (
            <p className="mt-1 text-xs leading-relaxed text-foreground-subtle">{props.description}</p>
          ) : null}
        </div>
        {props.actions ? <div className="flex flex-wrap items-center gap-2">{props.actions}</div> : null}
      </div>
      {props.children}
    </section>
  );
}

export function Stat(props: { label: string; value: string; hint: string; tone?: "default" | "warning" | "danger" }): ReactElement {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="text-[11px] uppercase tracking-wide text-foreground-subtle">{props.label}</div>
      <div
        className={cn(
          "mt-1.5 text-2xl font-semibold tabular-nums",
          props.tone === "warning" && "text-warning",
          props.tone === "danger" && "text-destructive",
          (!props.tone || props.tone === "default") && "text-foreground",
        )}
      >
        {props.value}
      </div>
      <div className="mt-1 truncate text-xs text-foreground-subtle" title={props.hint}>
        {props.hint}
      </div>
    </div>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }): ReactElement {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs text-foreground-subtle">{props.label}</span>
      {props.children}
      {props.hint ? <span className="text-[11px] text-foreground-subtle">{props.hint}</span> : null}
    </label>
  );
}

export function Empty(props: { children: ReactNode }): ReactElement {
  return <div className="py-10 text-center text-xs text-foreground-subtle">{props.children}</div>;
}

export function Notice(props: { tone?: "ok" | "error"; children: ReactNode }): ReactElement {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-xs",
        props.tone === "error"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-border bg-background text-foreground-subtle",
      )}
    >
      {props.children}
    </div>
  );
}

export const TABLE_HEAD = "text-left text-[11px] font-medium uppercase tracking-wide text-foreground-subtle";
export const TABLE_CELL = "border-b border-border/60 py-2 pr-3 align-top text-xs text-foreground";
