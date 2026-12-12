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
  onAsk,
  allowClose,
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
  onAsk?: (prompt: string) => void;
  allowClose: boolean;
  setClose: (next: boolean) => void;
  execute: (job: () => Promise<void>) => void;
  prepare: (entry: Candidate, lease: Lease) => Promise<void>;
  review: (dialog: Confirm) => void;
  change: ReturnType<typeof useRexynAccess>["change"];
  tell: (message: string) => void;
}) {
  return (
    <>
      {data.leases
        .filter((l) => l.entryId === entry.id)
        .map((l) => {
          const scope = {
            generation: l.generation,
            expectedVersion: l.version,
          };
          const bindings = Object.values(l.bindings ?? {});
          const attach = async (kind: string, sessionId?: string) => {
            const b = await change<Binding>("leases/" + l.leaseId + "/bindings", {
              ...scope,
              clientKind: kind,
              sessionId,
              allowClose: kind === "agent" && allowClose,
              confirm: true,
            });
            if (kind === "agent") {
              tell("已委托 · " + b.sessionId);
              return;
            }
            try {
              await change("bindings/" + b.bindingId + "/launch", {
                generation: l.generation,
                expectedVersion: b.version,
                clientKind: kind,
              });
              tell("客户端已启动");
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
                  <div className="flex flex-wrap gap-2">
                    {entry.protocol === "kubernetes" ? (
                      <>
                        <Button size="sm" onClick={() => execute(() => attach("terminal"))}>
                          打开终端
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => execute(() => attach("ide"))}>
                          打开 IDE
                        </Button>
                      </>
                    ) : ["mysql", "postgres"].includes(entry.protocol) ? (
                      <Button size="sm" onClick={() => execute(() => attach("database"))}>
                        打开 DBeaver
                      </Button>
                    ) : l.verifiedLevel === "service" && l.purpose !== "debug" ? (
                      <Button size="sm" onClick={() => execute(() => attach("browser"))}>
                        <ArrowUpRight />
                        打开浏览器
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => execute(() => prepare(entry, l))}>
                      续期
                    </Button>
                  </div>
                  <h4 className="text-ui-sm font-medium">使用者 · {bindings.length}</h4>
                  {bindings.map((b) => (
                    <div key={b.bindingId} className="flex flex-wrap items-center justify-between gap-1 text-ui-caption">
                      <span className="break-all">{b.sessionId ?? b.clientKind}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          review({
                            title: "撤销此绑定？",
                            detail: "撤销本次工具授权。独立客户端需结束整个连接以断流。",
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
                  {data.sessions.length ? (
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-ui-caption">
                        <input type="checkbox" checked={allowClose} onChange={(e) => setClose(e.target.checked)} />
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
                  {onAsk ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onAsk(
                          "使用 rexyn_access_list 对项目 " +
                            project +
                            " 环境 " +
                            env.id +
                            " 获取本次会话编号。待用户在项目访问页委托后，只读检查指定连接 " +
                            l.leaseId +
                            "。不得自行切换项目。",
                        )
                      }
                    >
                      交给 Vibe
                    </Button>
                  ) : null}
                </>
              ) : null}
              {l.state === "cleanup_pending" ? (
                <div>
                  <dl>
                    {Object.entries(l.cleanup).map(([key, val]) => (
                      <Fact name={key === "local" ? "本机连接" : key === "network" ? "网络规则" : "临时凭据"} key={key}>
                        {label(val)}
                      </Fact>
                    ))}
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
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  onClick={() =>
                    review({
                      title: "结束连接？",
                      label: "确认结束",
                      detail:
                        env.name +
                        " · " +
                        entry.name +
                        "，将断开 " +
                        bindings.length +
                        " 个绑定及该连接的全部流。" +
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
