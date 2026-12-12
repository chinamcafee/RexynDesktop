import { ArrowUpRight, Clock3, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import type { Lease, AccessSnapshot, Binding, Candidate } from "@/rexyn/access/rexynAccessStore.js";
import type { useRexynAccess } from "@/rexyn/access/useRexynAccess.js";
import { Fact, type Confirm, label, time, status } from "./accessPresentation.js";
import { StatusPill } from "../cards.js";
export function AccessBindingsPanel({
  project,
  env,
  entry,
  data,
  onStartAccessVibe,
  closeLease,
  setClose,
  execute,
  prepare,
  review,
  change,
  tell,
}: {
  project: string;
  env: { id: string; name: string };
  entry: Candidate;
  data: AccessSnapshot;
  onStartAccessVibe?: import("@/rexyn/access/rexynAccessStore.js").StartAccessVibe;
  closeLease: string;
  setClose: (next: string) => void;
  execute: (job: () => Promise<void>) => void;
  prepare: (entry: Candidate, lease: Lease) => Promise<void>;
  review: (dialog: Confirm) => void;
  change: ReturnType<typeof useRexynAccess>["change"];
  tell: (message: string, bindingId?: string) => void;
}) {
  return (
    <>
      {data.leases
        .filter((l) => l.entryId === entry.id)
        .map((l) => {
          const allowClose = closeLease === l.leaseId;
          const scope = {
            generation: l.generation,
            expectedVersion: l.version,
          };
          const bindings = Object.values(l.bindings ?? {});
          const clients = data.draining || data.suspended ? [] : (data.desktopClients ?? []);
          const traces =
            l.purpose === "debug"
              ? data.events
                  .filter((e) => e.action === "debug.request" && e.leaseId === l.leaseId)
                  .slice(-4)
                  .reverse()
              : [];
          const attach = async (kind: string, sessionId?: string) => {
            const b = await change<Binding>("leases/" + l.leaseId + "/bindings", {
              ...scope,
              clientKind: kind,
              sessionId,
              allowClose: kind === "agent" && allowClose,
              confirm: true,
            });
            if (kind === "agent") {
              setClose("");
              tell("已委托 · " + b.sessionId, b.bindingId);
              return;
            }
            try {
              await change("bindings/" + b.bindingId + "/launch", {
                generation: l.generation,
                expectedVersion: b.version,
                clientKind: kind,
              });
              tell("客户端已启动", b.bindingId);
            } catch (err) {
              await change("bindings/" + b.bindingId + "/detach", {
                generation: l.generation,
                expectedVersion: b.version,
                confirm: true,
              });
              throw err;
            }
          };
          return (
            <div key={l.leaseId} className="space-y-3 rounded-lg border border-border bg-background p-3">
              <div className="flex flex-wrap items-center justify-between gap-2" role="status">
                <StatusPill tone={l.state === "ready" ? "success" : "warning"} className="text-ui-sm text-foreground">
                  {status(l)}
                </StatusPill>
                <span className="inline-flex items-center gap-1 text-ui-caption tabular-nums text-foreground-subtle">
                  <Clock3 size={13} />至 {time(l.expiresAt)}
                </span>
              </div>
              {l.state === "ready" && Date.parse(l.expiresAt) > Date.now() ? (
                <>
                  <dl>
                    <Fact name="本机端口">{l.localPort}</Fact>
                    <Fact name="最后核验">{l.verifiedAt ? time(l.verifiedAt) : "待核验"}</Fact>
                    {l.purpose === "debug" ? (
                      <>
                        <Fact name="本机联调地址">http://127.0.0.1:{l.localPort}</Fact>
                        <Fact name="必需请求头">Authorization · X-Rexyn-Trace</Fact>
                      </>
                    ) : null}
                  </dl>
                  {traces.length ? (
                    <div className="space-y-1 text-ui-caption">
                      <h4 className="font-medium">联调请求</h4>
                      {traces.map((trace) => (
                        <div key={trace.seq} className="flex flex-wrap justify-between gap-1">
                          <span>
                            {time(trace.occurredAt)} · {trace.operationId.slice(-8)}
                          </span>
                          <span>{label(trace.state)}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {entry.protocol === "kubernetes" ? (
                      <>
                        <Button
                          size="sm"
                          disabled={!clients.includes("terminal")}
                          title={clients.includes("terminal") ? undefined : "未检测到可隔离的终端"}
                          onClick={() => execute(() => attach("terminal"))}
                        >
                          打开终端
                        </Button>
                        <Button
                          size="sm"
                          disabled={!clients.includes("ide")}
                          title={clients.includes("ide") ? undefined : "未检测到可隔离的 IDE"}
                          variant="outline"
                          onClick={() => execute(() => attach("ide"))}
                        >
                          打开 IDE
                        </Button>
                      </>
                    ) : ["mysql", "postgres"].includes(entry.protocol) ? (
                      <Button
                        size="sm"
                        disabled={l.verifiedLevel !== "service" || !clients.includes("database")}
                        title="仅在受限角色核验且本机有 DBeaver 时可用"
                        onClick={() => execute(() => attach("database"))}
                      >
                        打开 DBeaver
                      </Button>
                    ) : l.verifiedLevel === "service" &&
                      l.purpose !== "debug" &&
                      clients.includes("browser") &&
                      !["tcp", "redis"].includes(entry.protocol) ? (
                      <Button size="sm" onClick={() => execute(() => attach("browser"))}>
                        <ArrowUpRight />
                        打开浏览器
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      disabled={data.draining || data.suspended}
                      variant="outline"
                      onClick={() => execute(() => prepare(entry, l))}
                    >
                      续期
                    </Button>
                  </div>
                  <h4 className="text-ui-sm font-medium">使用者 · {bindings.length}</h4>
                  {bindings.map((b) => (
                    <div key={b.bindingId} className="flex flex-wrap items-center justify-between gap-1 text-ui-caption">
                      <span className="break-all">
                        {b.sessionId ??
                          (
                            { browser: "浏览器", terminal: "终端", database: "数据客户端", ide: "IDE" } as Record<
                              string,
                              string
                            >
                          )[b.clientKind] ??
                          b.clientKind}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          review({
                            title: "撤销此绑定？",
                            detail: env.name + " · " + entry.name + "，仅断开本使用者及其现有连接。其他绑定继续有效。",
                            label: "撤销绑定",
                            apply: async () => {
                              await change("bindings/" + b.bindingId + "/detach", {
                                generation: l.generation,
                                expectedVersion: b.version,
                                confirm: true,
                              });
                            },
                          })
                        }
                      >
                        撤销绑定
                      </Button>
                    </div>
                  ))}
                  {!data.draining &&
                  !data.suspended &&
                  l.purpose !== "debug" &&
                  data.sessions.some((id) => !bindings.some((b) => b.sessionId === id)) ? (
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-ui-caption">
                        <input
                          type="checkbox"
                          checked={allowClose}
                          onChange={(e) => setClose(e.target.checked ? l.leaseId : "")}
                        />
                        允许会话结束此连接
                      </label>
                      {data.sessions
                        .filter((id) => !bindings.some((b) => b.sessionId === id))
                        .map((id) => (
                          <Button
                            key={id}
                            variant="outline"
                            className="h-auto whitespace-normal text-ui-caption"
                            onClick={() =>
                              review({
                                title: "委托只读查询？",
                                detail:
                                  env.name +
                                  " · " +
                                  entry.name +
                                  " · " +
                                  id +
                                  (allowClose ? " · 允许结束本连接" : " · 仅查询"),
                                label: "确认委托",
                                apply: () => attach("agent", id),
                              })
                            }
                          >
                            委托 {id}
                          </Button>
                        ))}
                    </div>
                  ) : null}
                  {onStartAccessVibe && !data.draining && !data.suspended && l.purpose !== "debug" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        execute(async () => {
                          const draft = await change<{
                            previewId: string;
                            entryId: string;
                            leaseId: string;
                            generation: number;
                            expiresAt: string;
                          }>("leases/" + l.leaseId + "/drafts", {
                            confirm: true,
                            generation: l.generation,
                            expectedVersion: l.version,
                          });
                          if (
                            draft.entryId !== entry.id ||
                            draft.leaseId !== l.leaseId ||
                            draft.generation !== l.generation ||
                            !draft.previewId ||
                            !Number.isFinite(Date.parse(draft.expiresAt))
                          )
                            throw Error("连接已变，请重新预检");
                          try {
                            await onStartAccessVibe({
                              projectId: project,
                              environmentId: env.id,
                              entryId: entry.id,
                              handoffId: draft.previewId,
                              leaseId: l.leaseId,
                              generation: l.generation,
                              expiresAt: draft.expiresAt,
                            });
                          } catch {
                            await change("requests/" + draft.previewId + "/dismiss", { confirm: true }).catch(
                              () => undefined,
                            );
                            throw Error("本地会话草稿未创建，未授予访问权限。");
                          }
                        })
                      }
                    >
                      交给 Vibe
                    </Button>
                  ) : null}
                </>
              ) : null}
              {l.state === "cleanup_pending" || l.cleanup.clients === "unknown" ? (
                <div>
                  <dl>
                    {Object.entries(l.cleanup).map(([key, val]) => (
                      <Fact
                        name={
                          key === "local"
                            ? "本机连接"
                            : key === "network"
                              ? "网络规则"
                              : key === "clients"
                                ? "客户端配置"
                                : "临时凭据"
                        }
                        key={key}
                      >
                        {label(val)}
                      </Fact>
                    ))}
                  </dl>
                  <dl>
                    <Fact name="责任方">
                      {l.cleanup.network === "unknown" ? "规则执行器与本机 Bridge" : "本机 Bridge"}
                    </Fact>
                    <Fact name="下一步">核对归属并回收本代残留</Fact>
                  </dl>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      review({
                        title: "核对回收结果？",
                        label: "核对并回收",
                        detail: env.name + " · " + entry.name + "，只回收确认归属本次连接的临时材料和网络规则。",
                        apply: async () => {
                          await change("leases/" + l.leaseId + "/reconcile", { ...scope, confirm: true });
                        },
                      })
                    }
                  >
                    重试清理
                  </Button>
                </div>
              ) : null}
              {l.state !== "cleanup_pending" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  onClick={() =>
                    review({
                      impact: { id: l.leaseId, version: l.version, generation: l.generation },
                      title: "结束连接？",
                      label: "确认结束",
                      detail:
                        env.name +
                        " · " +
                        entry.name +
                        (bindings.length
                          ? "，将断开 " +
                            bindings.length +
                            " 个绑定及该连接的全部流。涉及 " +
                            [
                              ...new Set(
                                bindings.map(
                                  (b) =>
                                    ({
                                      agent: "会话",
                                      ide: "IDE",
                                      terminal: "终端",
                                      browser: "浏览器",
                                      database: "数据库",
                                      socket: "本地端口",
                                    })[b.clientKind] ?? "客户端",
                                ),
                              ),
                            ].join("、") +
                            "。"
                          : "，将关闭本机入口与存量连接。") +
                        (l.cleanup.network === "held" ? "核对并回收独占临时授权。" : "既有云规则保留。"),
                      apply: async () => {
                        await change("leases/" + l.leaseId + "/close", { ...scope, confirm: true });
                      },
                    })
                  }
                >
                  <Unplug />
                  结束连接
                </Button>
              )}
            </div>
          );
        })}
    </>
  );
}
