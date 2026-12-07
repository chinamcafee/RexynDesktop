/**
 * 全局身份管理（所有云的身份在一处）。
 *
 * 与「云账号」页里的 IdentityManager 的区别：
 *   - 这里是跨云总表：一次拉全部厂商 + 全部身份，可按云筛选、按名字搜索；
 *   - 增权入口在这里统一：所有"给某个身份加权限"的动作都从这里发起 Vibe 会话，
 *     不在任何表单里拼参数。
 *
 * 数据只来自 GET /api/cloud/identities（聚合端点），不逐云请求。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldPlus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "./bridge.js";

interface CapabilityRow {
  capability: string;
  title?: string;
  available: boolean;
  unknown?: boolean;
  missing: Array<{ action: string }> | null;
}

interface IdentityEntry {
  identity: {
    id: string;
    name: string;
    kind: string;
    purpose: string;
    state: string;
  };
  grants: Array<{ policy_name: string }>;
  capabilities: CapabilityRow[];
  credential?: { configured: boolean; source: string };
  missing_actions: number;
  unknown_capabilities: number;
}

interface VendorGroup {
  vendor: {
    id: string;
    display_name: string;
    status: string;
  };
  status: string;
  identities: IdentityEntry[];
}

const PURPOSE_LABEL: Record<string, string> = {
  default: "默认",
  prod: "生产",
  sandbox: "沙箱",
  project: "项目",
};

function purposeKey(purpose: string): string {
  if (purpose.startsWith("project:")) return "project";
  return PURPOSE_LABEL[purpose] ? purpose : "custom";
}

function purposeLabel(purpose: string): string {
  if (purpose.startsWith("project:")) return `项目 · ${purpose.slice("project:".length)}`;
  return PURPOSE_LABEL[purpose] ?? "自定义";
}

export function RexynIdentitiesPanel(props: {
  onAskGrant: (prompt: string, vendorId: string) => void;
  onAskTakeover: (prompt: string, vendorId: string) => void;
  onOpenVendorIdentity: (vendorId: string, identityId: string) => void;
}): React.ReactElement {
  const [groups, setGroups] = useState<VendorGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [vendorFilter, setVendorFilter] = useState("all");
  const [verifying, setVerifying] = useState("");
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<IdentityEntry | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await bridge<{ vendors?: VendorGroup[] }>("/api/cloud/identities");
      setGroups(payload.vendors ?? []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [load]);

  const totals = useMemo(() => {
    let count = 0;
    let missing = 0;
    for (const group of groups) {
      for (const item of group.identities) {
        count += 1;
        missing += item.missing_actions;
      }
    }
    return { count, missing };
  }, [groups]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return groups
      .filter((group) => vendorFilter === "all" || group.vendor.id === vendorFilter)
      .map((group) => ({
        ...group,
        identities: group.identities.filter((item) => {
          if (!keyword) return true;
          return (
            item.identity.name.toLowerCase().includes(keyword) ||
            group.vendor.display_name.toLowerCase().includes(keyword) ||
            item.identity.id.toLowerCase().includes(keyword)
          );
        }),
      }))
      .filter((group) => group.identities.length > 0);
  }, [groups, query, vendorFilter]);

  const verify = useCallback(async (vendorId: string, identityId: string) => {
    setVerifying(identityId);
    try {
      const payload = await bridge<{ verified: boolean; reason?: string }>(
        `/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(identityId)}/credentials`,
      );
      setVerified((current) => ({ ...current, [identityId]: payload.verified }));
      if (!payload.verified) setError(payload.reason ?? "");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setVerifying("");
    }
  }, []);

  const remove = useCallback(async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await bridge(
        `/api/cloud/vendors/${pending.identity.id.split(":")[0]}/identities/${encodeURIComponent(pending.identity.id)}?confirm=true`,
        "DELETE",
      );
      setPending(null);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }, [load, pending]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-medium text-foreground">身份</h2>
        <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-foreground-subtle">
          {totals.count}
        </span>
        {totals.missing > 0 ? (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">
            缺 {totals.missing} 条动作
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          <div className="w-56">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="按身份、云或 id 搜索"
              className="h-8 text-xs"
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label="刷新"
            className="h-8 w-8 cursor-pointer p-0"
            onClick={() => void load()}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </header>

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="space-y-0.5 rounded-xl border border-border bg-background p-1">
          <button
            type="button"
            onClick={() => setVendorFilter("all")}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs",
              vendorFilter === "all"
                ? "bg-selected text-foreground"
                : "text-foreground-subtle hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <span className="flex-1">全部云</span>
            <span className="text-[10px]">{totals.count}</span>
          </button>
          {groups.map((group) => (
            <button
              key={group.vendor.id}
              type="button"
              onClick={() => setVendorFilter(group.vendor.id)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs",
                vendorFilter === group.vendor.id
                  ? "bg-selected text-foreground"
                  : "text-foreground-subtle hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <span className="flex-1 truncate">{group.vendor.display_name}</span>
              <span className="text-[10px]">{group.identities.length}</span>
            </button>
          ))}
        </aside>

        <div className="space-y-5">
          {loading && groups.length === 0 ? (
            <div className="flex items-center gap-2 px-1 py-8 text-xs text-foreground-subtle">
              <Loader2 className="size-3.5 animate-spin" />
              读取身份
            </div>
          ) : null}

          {!loading && filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-xs text-foreground-subtle">
              没有匹配的身份
            </div>
          ) : null}

          {filtered.map((group) => {
            const byPurpose = new Map<string, IdentityEntry[]>();
            for (const item of group.identities) {
              const key = purposeKey(item.identity.purpose);
              const list = byPurpose.get(key) ?? [];
              list.push(item);
              byPurpose.set(key, list);
            }
            const order = ["default", "prod", "sandbox", "project", "custom"];
            const purposes = order.filter((key) => (byPurpose.get(key)?.length ?? 0) > 0);
            return (
              <section key={group.vendor.id} className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-foreground">
                    {group.vendor.display_name}
                  </span>
                  <span className="rounded border border-border bg-background px-1 py-px text-[10px] text-foreground-subtle">
                    {group.status}
                  </span>
                  <span className="h-px flex-1 bg-border" />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 cursor-pointer gap-1 text-[11px]"
                    onClick={() =>
                      props.onAskTakeover(
                        `给${group.vendor.display_name}新增一个子身份（vendor_id=${group.vendor.id}）。` +
                          "先问我这套身份叫什么、做什么用，再按控制台流程创建；" +
                          "不要复用已有身份，也不要覆盖既有角色。完成后把策略写回 grants/sync。",
                        group.vendor.id,
                      )
                    }
                  >
                    <Plus className="size-3" />
                    新增身份
                  </Button>
                </div>

                {purposes.map((key) => (
                  <div key={key} className="space-y-2">
                    <div className="flex items-center gap-2 px-0.5">
                      <span className="text-[11px] text-foreground-subtle">
                        {purposeLabel(byPurpose.get(key)?.[0]?.identity.purpose ?? key)}
                      </span>
                      <span className="text-[10px] text-foreground-subtle/70">
                        {byPurpose.get(key)?.length}
                      </span>
                    </div>
                    {(byPurpose.get(key) ?? []).map((item) => {
                      const credential = item.credential;
                      const hasKey = credential?.configured ?? false;
                      const keyOwned = credential?.source === "identity";
                      const isVerified = verified[item.identity.id] === true;
                      const gaps = item.capabilities.filter(
                        (capability) =>
                          !capability.unknown && !capability.available && (capability.missing?.length ?? 0) > 0,
                      );
                      return (
                        <article
                          key={item.identity.id}
                          className="rounded-xl border border-border bg-surface px-3.5 py-3"
                        >
                          <div className="flex items-start gap-2.5">
                            <span
                              className={cn(
                                "mt-1.5 size-1.5 shrink-0 rounded-full",
                                isVerified
                                  ? "bg-emerald-500"
                                  : hasKey
                                    ? "bg-amber-500"
                                    : "bg-foreground-subtle/30",
                              )}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-foreground">
                                  {item.identity.name}
                                </span>
                                <span className="rounded border border-border bg-background px-1 py-px font-mono text-[10px] text-foreground-subtle">
                                  {item.identity.id}
                                </span>
                                {item.identity.state !== "ACTIVE" ? (
                                  <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] text-amber-700 dark:text-amber-400">
                                    停用
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-subtle">
                                <span>
                                  策略 <span className="text-foreground">{item.grants.length}</span>
                                </span>
                                <span>
                                  缺{" "}
                                  <span
                                    className={
                                      item.missing_actions > 0
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-foreground"
                                    }
                                  >
                                    {item.missing_actions}
                                  </span>{" "}
                                  条
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <KeyRound className="size-3" />
                                  {keyOwned ? "本身份" : hasKey ? "共用" : "未配置"}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1 pl-[22px]">
                            {!hasKey ? (
                              <Button
                                size="sm"
                                className="h-7 cursor-pointer"
                                onClick={() =>
                                  props.onAskTakeover(
                                    `接管${group.vendor.display_name}的子身份 ${item.identity.id}（vendor_id=${group.vendor.id}）。` +
                                      "只接管这个身份，不要复用或覆盖其它身份；密钥保存时带 identity_id；" +
                                      "完成后调用 grants/sync 写回策略。",
                                    group.vendor.id,
                                  )
                                }
                              >
                                接管
                              </Button>
                            ) : null}
                            {hasKey ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 cursor-pointer gap-1"
                                disabled={verifying === item.identity.id}
                                onClick={() => void verify(group.vendor.id, item.identity.id)}
                              >
                                {verifying === item.identity.id ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : isVerified ? (
                                  <Check className="size-3" />
                                ) : (
                                  <KeyRound className="size-3" />
                                )}
                                验证
                              </Button>
                            ) : null}
                            {hasKey && gaps.length > 0 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 cursor-pointer gap-1"
                                onClick={() =>
                                  props.onAskGrant(
                                    buildIdentityGrantPrompt({
                                      vendorId: group.vendor.id,
                                      vendorName: group.vendor.display_name,
                                      identityId: item.identity.id,
                                      identityName: item.identity.name,
                                      gaps: gaps.map((gap) => ({
                                        capability: gap.capability,
                                        title: gap.title ?? gap.capability,
                                        actions: (gap.missing ?? []).map((row) => row.action),
                                      })),
                                    }),
                                    group.vendor.id,
                                  )
                                }
                              >
                                <ShieldPlus className="size-3" />
                                增权
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 cursor-pointer gap-1"
                              onClick={() =>
                                props.onOpenVendorIdentity(group.vendor.id, item.identity.id)
                              }
                            >
                              <ChevronRight className="size-3" />
                              云账号
                            </Button>
                            <span className="ml-auto">
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label="删除身份"
                                className="h-7 w-7 cursor-pointer p-0 text-foreground-subtle hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setPending(item)}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </div>

      <AlertDialog open={Boolean(pending)} onOpenChange={(open) => (!open ? setPending(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除身份 {pending?.identity.name}？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除本地登记、授予与凭据（含保险箱条目）。云上的角色与策略不会回收——
              需要回收请先在控制台删除，再走「回退接管」。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              {busy ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * 增量加权限的提示词：不含任何厂商专属步骤。
 *
 * 厂商差异全部由 `GET /api/cloud/console/workflow?vendor_id=..&intent=grant`
 * 提供（步骤、词汇、次数上限都在那里），这里只描述"要做什么、做完怎么算完成"。
 */
function buildIdentityGrantPrompt(input: {
  vendorId: string;
  vendorName: string;
  identityId: string;
  identityName: string;
  gaps: Array<{ capability: string; title: string; actions: string[] }>;
}): string {
  const lines = [
    `给${input.vendorName}的子身份 ${input.identityName} 增量加权限（vendor_id=${input.vendorId}，identity_id=${input.identityId}）。`,
    "",
    "缺的能力：",
    ...input.gaps.slice(0, 8).map(
      (gap) => `- ${gap.title}（${gap.capability}）：${gap.actions.join("、") || "动作未知，先查差集"}`,
    ),
    input.gaps.length > 8 ? `- 另有 ${input.gaps.length - 8} 项` : "",
    "",
    "执行纪律：",
    "- 先取流程：GET /api/cloud/console/workflow?vendor_id=<vendor>&intent=grant，按返回的步骤与规则走；",
    "- 策略文档不要自己拼：GET /api/providers/<vendor>/cam-policy?profile=provision；",
    "- 授权必须由引导身份在已 attach 的受控控制台里完成；",
    "- 绑完必须回写：POST /api/cloud/vendors/<vendor>/grants/sync（整表覆盖），",
    "  回写后 GET /api/cloud/vendors/<vendor>/identities 的缺口必须为 0；",
    "- 控制台提示成功不算完成，以差集归零为准。",
  ];
  return lines.filter((line) => line !== undefined).join("\n");
}
