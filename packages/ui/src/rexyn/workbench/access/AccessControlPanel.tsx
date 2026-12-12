import { Monitor, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import type { AccessSnapshot, Candidate, Control } from "@/rexyn/access/rexynAccessStore.js";
import { problem, type useRexynAccess } from "@/rexyn/access/useRexynAccess.js";
import { StatusPill } from "../cards.js";
import { Fact, label, time, type Confirm } from "./accessPresentation.js";

const fieldLabels: Record<string, string> = {
  binding: "访问绑定",
  identity: "身份",
  permissions: "权限",
  configuration: "配置",
  deployment: "部署",
  version: "资源版本",
};
type Props = {
  entry: Candidate;
  env: string;
  data: AccessSnapshot;
  review: (next: Confirm) => void;
  change: ReturnType<typeof useRexynAccess>["change"];
};

export function AccessControlPanel({ entry, env, data, review, change }: Props) {
  const active = Object.values(data.controls).find((c) => c.state !== "managed");
  const scope = active?.writerScope;
  const participants = scope?.owners ?? entry.writers ?? [];
  const external = Boolean(scope) || entry.controlMode === "external";
  if (!active) {
    if (entry.status !== "enabled") return null;
    if (!entry.controlMode || (external && !data.externalWriters)) {
      return <StatusPill tone="neutral">{external ? "控制器未接入 · 仅观察" : "仅观察"}</StatusPill>;
    }
    const detail = external
      ? [
          env,
          entry.name,
          ...participants.map((w) => w.name + " · " + w.fields.join("、")),
          "暂停冲突写入，核实在途任务后取得最长 15 分钟的人工权限。",
        ].join(" · ")
      : env + " · " + entry.name + "，暂停此环境受管运行的启动与重试。只读观察继续，外部控制器不在本次范围。";
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button
          size="sm"
          variant="outline"
          disabled={data.draining || data.suspended}
          onClick={() =>
            review({
              title: external ? "接管受管字段？" : "暂停自动运行？",
              detail,
              label: "确认接管",
              apply: async () => {
                await change("controls/acquire", { entryId: entry.id, expectedRevision: entry.revision, confirm: true });
              },
            })
          }
        >
          <Monitor size={14} />
          人工接管
        </Button>
        <span className="text-ui-xs text-foreground-subtle">
          {external ? "自动管理 · " + participants.length + " 个写入者" : "本机受管运行"}
        </span>
      </div>
    );
  }
  if (active.entryId !== entry.id) return <StatusPill tone="warning">环境内有控制权限制</StatusPill>;
  const c = active;
  const until = Date.parse(c.liveUntil ?? c.expiresAt);
  const state = c.state === "human" && until <= Date.now() ? "reconciling" : c.state;
  const human = state === "human";
  const canFinish = state === "reconciling" && c.currentRevision && !c.problem && c.inFlight === 0;
  const invoke = (action: string, title: string, impact: string) => {
    review({
      title,
      detail: env + " · " + entry.name + " · " + impact,
      label: action === "detach" ? "确认退出" : "确认",
      apply: async () => {
        await change("controls/" + encodeURIComponent(c.controlId) + "/return", {
          epoch: c.epoch,
          confirm: true,
          action,
          sourceRevision: c.currentRevision,
        });
      },
    });
  };
  return (
    <section className="space-y-2 rounded-lg border border-border bg-background p-3" aria-label="写入控制">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1.5 text-ui-sm font-medium">
          <ShieldCheck size={14} />
          写入控制
        </span>
        <StatusPill tone="warning">{label(state)}</StatusPill>
      </div>
      <dl>
        <Fact name="控制范围">{scope?.resourceId ?? "本机受管运行"}</Fact>
        {participants.map((w) => (
          <Fact key={w.name} name={w.name}>
            {w.fields.join(" · ")}
          </Fact>
        ))}
        <Fact name="控制代次">
          {c.fence ?? c.epoch} · 在途 {c.inFlight ?? 0}
        </Fact>
        {c.observedAt && <Fact name="最近核对">{time(c.observedAt)}</Fact>}
        {human && <Fact name="最晚交还">{time(c.expiresAt)}</Fact>}
        {c.recoveryPlan && <Fact name="恢复计划">{c.recoveryPlan}</Fact>}
      </dl>
      {c.problem && (
        <p role="status" className="text-ui-sm text-foreground-subtle">
          {problem(c.problem)}
        </p>
      )}
      {c.currentRevision && <FieldDiff control={c} />}
      <div className="flex flex-wrap items-center gap-2">
        {state === "detached" && (
          <Button
            size="sm"
            variant="outline"
            disabled={data.draining || data.suspended}
            onClick={() => invoke("rejoin", "重新核对托管范围？", "保留冻结，重新核对资源和权限。再次批准后才恢复管理。")}
          >
            重新纳管
          </Button>
        )}
        {state === "freezing" && (
          <Button
            size="sm"
            disabled={data.draining || data.suspended}
            onClick={() => invoke("continue", "继续人工接管？", "重新核对全部写入者及当前版本。在途清零后才交接权限。")}
          >
            核对停写
          </Button>
        )}
        {(human || state === "freezing") && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => invoke("return", "核对交还范围", "收回当前人工权限，保留冻结并核对资源差异。")}
          >
            {human ? "交还控制" : "取消接管"}
          </Button>
        )}
        {state === "reconciling" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => invoke("check", "核对差异？", "回查控制权和实际版本。已提交的交还按原操作查账。")}
          >
            核对差异
          </Button>
        )}
        {canFinish && (
          <>
            {(!c.pendingAction || c.pendingAction === "adopt") && (
              <Button
                size="sm"
                onClick={() =>
                  invoke(
                    "adopt",
                    "采纳并交还？",
                    "采纳已核对的版本 " + c.currentRevision?.slice(0, 12) + "，恢复本范围的新自动运行。旧计划继续失效。",
                  )
                }
              >
                采纳当前版本
              </Button>
            )}
            {!!c.changes?.length && !c.recoveryPlan && !c.pendingAction && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => invoke("replan", "生成恢复计划？", "只记录恢复目标和差异，保持冻结。实际恢复需新授权。")}
              >
                规划恢复
              </Button>
            )}
            {(!c.pendingAction || c.pendingAction === "detach") && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() =>
                  invoke(
                    "detach",
                    "退出托管？",
                    "停止管理本范围。保留云资源与访问记录，无法证明范围的自动运行将继续受限。",
                  )
                }
              >
                退出托管
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
function FieldDiff({ control }: { control: Control }) {
  const diff = control.changes ?? [];
  return (
    <div className="space-y-1 border-t border-border pt-2 text-ui-sm">
      <div className="flex justify-between gap-2 text-foreground-subtle">
        <span>差异 {diff.length}</span>
        <code className="text-ui-xs">
          {control.initialRevision.slice(0, 8)} → {control.currentRevision?.slice(0, 8)}
        </code>
      </div>
      {diff.map((v) => (
        <div key={v.field} className="flex flex-wrap items-baseline justify-between gap-1">
          <span className="break-all">{fieldLabels[v.field] ?? v.field.replace(/^field\./, "")}</span>
          <code className="break-all text-ui-caption">
            {v.before.slice(0, 9) || "—"} → {v.after.slice(0, 9)}
          </code>
        </div>
      ))}
    </div>
  );
}
