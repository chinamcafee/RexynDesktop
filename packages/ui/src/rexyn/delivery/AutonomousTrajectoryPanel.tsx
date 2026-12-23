import { CheckCircle2, CircleAlert, Lock, ShieldCheck, UserCheck } from "lucide-react";

export type AutonomousRunViewData = {
  runId: string;
  sessionId: string;
  template: string;
  sourceMode: "independent" | "bound_kkrepo";
  sourceId?: string;
  passed: boolean;
  sameSession: boolean;
  taskRevision: number;
  repoReads: number;
  repoAuths: number;
  resumedInterrupt: boolean;
  permissionTaskId?: string;
  permissionClaimed?: boolean;
  permissionReported?: boolean;
  permissionRejectedOutOfBound?: boolean;
  manualCards: { id: string; kind: string; reason: string }[];
  steps: { key: string; state: string; detail: string; readback: boolean }[];
  receipt: {
    deliveryId: string;
    service: string;
    access: string;
    cost: string;
    grants: string[];
    exit: string;
    sanitized: boolean;
    readbackDigests: string[];
  };
  logs: string[];
};

export function AutonomousTrajectoryPanel({ runs }: { runs: AutonomousRunViewData[] }) {
  return (
    <section aria-label="两次隔离自主交付轨迹" className="space-y-3 rounded-2xl border border-border bg-surface p-3.5">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-ui-sm font-medium text-foreground">
          <ShieldCheck size={15} aria-hidden="true" />
          两次隔离自主交付轨迹
        </div>
        <p className="text-ui-caption text-foreground-subtle">
          同一会话闭合准备、采购模拟、建群、发布与受管访问；仅必要决定进入人工卡；全链日志脱敏。
        </p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {runs.map((run) => (
          <article key={run.runId} className="space-y-2 rounded-xl border border-border bg-background p-3">
            <header className="flex flex-wrap items-center gap-2">
              <span className="text-ui-sm font-medium text-foreground">{run.runId}</span>
              <span className="rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground-subtle">
                {run.template} · {run.sourceMode === "independent" ? "明确独立" : "绑定已有 kkRepo"}
              </span>
              <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-ui-caption text-foreground">
                <CheckCircle2 size={12} aria-hidden="true" />
                {run.passed ? "已闭合" : "未闭合"}
              </span>
            </header>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-ui-caption">
              <div><dt className="text-foreground-subtle">会话</dt><dd className="font-mono break-all text-foreground">{run.sessionId}</dd></div>
              <div><dt className="text-foreground-subtle">任务修订</dt><dd className="tabular-nums text-foreground">{run.taskRevision}</dd></div>
              <div><dt className="text-foreground-subtle">仓库读取 / 授权</dt><dd className="tabular-nums text-foreground">{run.repoReads} / {run.repoAuths}</dd></div>
              <div><dt className="text-foreground-subtle">中断恢复</dt><dd className="text-foreground">{run.resumedInterrupt ? "同任务续办" : "无中断"}</dd></div>
            </dl>
            <div className="rounded-lg border border-border px-2.5 py-2 text-ui-caption">
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <UserCheck size={13} aria-hidden="true" />
                必要人工卡 · {run.manualCards.length}
              </div>
              {run.manualCards.length === 0 ? (
                <p className="mt-0.5 text-foreground-subtle">本次无需本人决定，无额外引导对话。</p>
              ) : (
                <ul className="mt-0.5 space-y-0.5 text-foreground-subtle">
                  {run.manualCards.map((c) => (
                    <li key={c.id}>{c.kind} · {c.reason}</li>
                  ))}
                </ul>
              )}
            </div>
            {run.permissionTaskId ? (
              <div className="rounded-lg border border-border px-2.5 py-2 text-ui-caption">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <Lock size={13} aria-hidden="true" />
                  受限权限任务 {run.permissionTaskId}
                </div>
                <p className="text-foreground-subtle">
                  已领取 {String(run.permissionClaimed)} · 已回报 {String(run.permissionReported)} · 越界动作拒绝 {String(run.permissionRejectedOutOfBound)}
                </p>
              </div>
            ) : null}
            <ol className="space-y-1">
              {run.steps.map((s) => (
                <li key={s.key} className="flex flex-wrap items-center gap-x-2 rounded border border-border/60 px-2 py-1 text-ui-caption">
                  <span className="font-medium text-foreground">{s.key}</span>
                  <span className="text-foreground-subtle">{s.detail}</span>
                  <span className="ml-auto text-foreground-subtle">
                    {s.state === "interrupted" ? "中断后同修订续办" : s.readback ? "独立回读" : s.state}
                  </span>
                </li>
              ))}
            </ol>
            <div className="rounded-lg border border-border bg-surface px-2.5 py-2 text-ui-caption">
              <div className="font-medium text-foreground">最终回执</div>
              <ul className="mt-0.5 grid gap-0.5 text-foreground-subtle">
                <li>服务 · {run.receipt.service}</li>
                <li>访问 · {run.receipt.access}</li>
                <li>费用 · {run.receipt.cost}</li>
                <li>授权 · {run.receipt.grants.join("、")}</li>
                <li>退出 · {run.receipt.exit}</li>
              </ul>
              <p className="mt-1 inline-flex items-center gap-1 text-foreground-subtle">
                {run.receipt.sanitized ? <CheckCircle2 size={12} aria-hidden="true" /> : <CircleAlert size={12} aria-hidden="true" />}
                脱敏 {String(run.receipt.sanitized)} · 回读摘要 {run.receipt.readbackDigests.length} 项 · 无凭据/令牌/验证码
              </p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
