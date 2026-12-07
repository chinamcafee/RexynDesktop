/**
 * 一云多身份管理。
 *
 * 设计取向：每张卡片就是"一个身份的全部事实"——名称、类型、用途、密钥归属、
 * 策略与缺口、可用动作。不做段落解释，状态用点与数字说话。
 *
 * 数据：
 *   GET  /api/cloud/vendors/{v}/identities            → identity + capabilities + credentials
 *   POST /api/cloud/vendors/{v}/identities            → 新增
 *   PATCH/DELETE /api/cloud/vendors/{v}/identities/{id}
 *   GET  /api/cloud/vendors/{v}/identities/{id}/credentials → 探活
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, KeyRound, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "./bridge.js";

interface CapabilityPermission {
  capability: string;
  title?: string;
  available: boolean;
  unknown?: boolean;
  missing: Array<{ action: string }> | null;
  blocked_by?: string;
}

export interface IdentityRow {
  identity: {
    id: string;
    name: string;
    kind: string;
    purpose: string;
    state: string;
  };
  grants: Array<{ policy_name: string }>;
  capabilities: CapabilityPermission[];
  grants_source?: string;
}

interface CredentialSummary {
  configured: boolean;
  source: "identity" | "vendor" | "none";
}

export interface IdentityManagerProps {
  open: boolean;
  vendorId: string;
  vendorName: string;
  activeIdentity?: string;
  onClose: () => void;
  onSelect: (identityId: string) => void;
  /** 需要有会话才能做的事（接管/补权限）交给上层开会话。 */
  onAskIntent: (identity: { id: string; name: string }, mode: "takeover" | "grant") => void;
}

const PURPOSE_ORDER = ["default", "prod", "sandbox", "project", "custom"] as const;

const PURPOSE_LABEL: Record<string, string> = {
  prod: "生产",
  sandbox: "沙箱",
  default: "默认",
  project: "项目",
};

function purposeKey(purpose: string): string {
  if (purpose.startsWith("project:")) return "project";
  return PURPOSE_ORDER.includes(purpose as (typeof PURPOSE_ORDER)[number]) ? purpose : "custom";
}

/** 一张身份卡的结论：还差几条动作、密钥归谁。 */
function summarize(row: IdentityRow) {
  let missing = 0;
  for (const capability of row.capabilities) {
    if (capability.unknown) continue;
    // 未登记权限需求表的能力返回 missing: null；它不是 0，而是"不知道"。
    missing += capability.missing?.length ?? 0;
  }
  return { missing };
}

export function IdentityManager({
  open,
  vendorId,
  vendorName,
  activeIdentity,
  onClose,
  onSelect,
  onAskIntent,
}: IdentityManagerProps) {
  const [rows, setRows] = useState<IdentityRow[]>([]);
  const [credentials, setCredentials] = useState<Record<string, CredentialSummary>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftPurpose, setDraftPurpose] = useState("prod");
  const [pendingDelete, setPendingDelete] = useState("");
  const [verifying, setVerifying] = useState("");
  const [verified, setVerified] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    if (!vendorId) return;
    setLoading(true);
    try {
      const payload = await bridge<{
        identities?: IdentityRow[];
        credentials?: Record<string, CredentialSummary>;
      }>(`/api/cloud/vendors/${vendorId}/identities`);
      setRows(payload.identities ?? []);
      setCredentials(payload.credentials ?? {});
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, [vendorId]);

  useEffect(() => {
    if (!open) return;
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [open, load]);

  const groups = useMemo(() => {
    const bucket = new Map<string, IdentityRow[]>();
    for (const row of rows) {
      const key = purposeKey(row.identity.purpose);
      const list = bucket.get(key) ?? [];
      list.push(row);
      bucket.set(key, list);
    }
    return PURPOSE_ORDER.filter((key) => (bucket.get(key)?.length ?? 0) > 0).map((key) => ({
      key,
      label: PURPOSE_LABEL[key] ?? "自定义",
      rows: bucket.get(key) ?? [],
    }));
  }, [rows]);

  const createIdentity = useCallback(async () => {
    const name = draftName.trim().toLowerCase();
    if (!name) return;
    try {
      await bridge(`/api/cloud/vendors/${vendorId}/identities`, "POST", {
        name,
        purpose: draftPurpose,
        kind: "role",
      });
      setDraftName("");
      setCreating(false);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [draftName, draftPurpose, load, vendorId]);

  const verify = useCallback(
    async (identityId: string) => {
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
    },
    [vendorId],
  );

  const remove = useCallback(
    async (identityId: string) => {
      try {
        await bridge(
          `/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(identityId)}?confirm=true`,
          "DELETE",
        );
        setPendingDelete("");
        await load();
      } catch (cause) {
        setError(errorText(cause));
      }
    },
    [load, vendorId],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-h-[86vh] w-full max-w-[720px] overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4 pr-14">
          <DialogTitle className="flex items-center gap-2 text-[15px]">
            身份
            <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-normal text-foreground-subtle">
              {vendorName}
            </span>
            <span className="text-[11px] font-normal text-foreground-subtle">{rows.length}</span>
            <div className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-label="刷新身份"
                className="h-7 w-7 cursor-pointer p-0"
                onClick={() => void load()}
              >
                <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 cursor-pointer gap-1"
                onClick={() => setCreating((value) => !value)}
              >
                <Plus className="size-3" />
                新增
              </Button>
            </div>
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[calc(86vh-64px)] overflow-y-auto px-5 pt-4 pb-5">
          {creating ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5">
              <input
                autoFocus
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createIdentity();
                  if (event.key === "Escape") setCreating(false);
                }}
                placeholder="rexyn-ops-sandbox"
                className="h-7 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 font-mono text-xs text-foreground placeholder:text-foreground-subtle/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              />
              <div className="flex items-center gap-1">
                {(["prod", "sandbox", "project"] as const).map((purpose) => (
                  <button
                    key={purpose}
                    type="button"
                    onClick={() => setDraftPurpose(purpose)}
                    className={cn(
                      "h-7 cursor-pointer rounded-lg border px-2 text-[11px] transition-colors",
                      draftPurpose === purpose
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border bg-background text-foreground-subtle hover:text-foreground",
                    )}
                  >
                    {PURPOSE_LABEL[purpose]}
                  </button>
                ))}
              </div>
              <Button size="sm" className="h-7 cursor-pointer" onClick={() => void createIdentity()}>
                创建
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 cursor-pointer"
                onClick={() => setCreating(false)}
              >
                取消
              </Button>
            </div>
          ) : null}

          {error ? (
            <div className="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
              {error}
            </div>
          ) : null}

          {loading && rows.length === 0 ? (
            <div className="flex items-center gap-2 px-1 py-8 text-xs text-foreground-subtle">
              <Loader2 className="size-3.5 animate-spin" />
              读取身份
            </div>
          ) : null}

          {!loading && rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-foreground-subtle">
              还没有子身份
            </div>
          ) : null}

          <div className="space-y-5">
            {groups.map((group) => (
              <section key={group.key}>
                <div className="mb-2 flex items-center gap-2 px-0.5">
                  <span className="text-[11px] font-medium text-foreground-subtle">{group.label}</span>
                  <span className="text-[10px] text-foreground-subtle/70">{group.rows.length}</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
                <div className="grid gap-2">
                  {group.rows.map((row) => {
                    const { missing } = summarize(row);
                    const credential = credentials[row.identity.id];
                    const isActive = row.identity.id === activeIdentity;
                    const isVerified = verified[row.identity.id] === true;
                    const hasKey = credential?.configured ?? false;
                    const keyOwned = credential?.source === "identity";
                    return (
                      <article
                        key={row.identity.id}
                        className={cn(
                          "group rounded-xl border bg-surface px-3.5 py-3 transition-colors",
                          isActive ? "border-primary/45 bg-primary/[0.04]" : "border-border hover:border-border/80",
                        )}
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
                                {row.identity.name}
                              </span>
                              <span className="rounded border border-border bg-background px-1 py-px text-[10px] text-foreground-subtle">
                                {row.identity.kind === "user" ? "用户" : "角色"}
                              </span>
                              {isActive ? (
                                <span className="rounded border border-primary/40 bg-primary/10 px-1 py-px text-[10px] text-foreground">
                                  当前
                                </span>
                              ) : null}
                              {row.identity.state !== "ACTIVE" ? (
                                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] text-amber-700 dark:text-amber-400">
                                  停用
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-subtle">
                              <span>
                                策略 <span className="text-foreground">{row.grants.length}</span>
                              </span>
                              <span>
                                缺{" "}
                                <span
                                  className={
                                    missing > 0
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-foreground"
                                  }
                                >
                                  {missing}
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
                              onClick={() => onAskIntent(row.identity, "takeover")}
                            >
                              接管
                            </Button>
                          ) : null}
                          {hasKey ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 cursor-pointer gap-1"
                              disabled={verifying === row.identity.id}
                              onClick={() => void verify(row.identity.id)}
                            >
                              {verifying === row.identity.id ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : isVerified ? (
                                <Check className="size-3" />
                              ) : (
                                <ShieldCheck className="size-3" />
                              )}
                              验证
                            </Button>
                          ) : null}
                          {missing > 0 && hasKey ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 cursor-pointer"
                              onClick={() => onAskIntent(row.identity, "grant")}
                            >
                              补权限
                            </Button>
                          ) : null}
                          {!isActive ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 cursor-pointer"
                              onClick={() => onSelect(row.identity.id)}
                            >
                              设为当前
                            </Button>
                          ) : null}
                          <span className="ml-auto">
                            {pendingDelete === row.identity.id ? (
                              <Button
                                size="sm"
                                variant="destructive"
                                className="h-7 cursor-pointer"
                                onClick={() => void remove(row.identity.id)}
                              >
                                确认删除
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label="删除身份"
                                className="h-7 w-7 cursor-pointer p-0 text-foreground-subtle opacity-0 transition-opacity group-hover:opacity-100"
                                onClick={() => setPendingDelete(row.identity.id)}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            )}
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
