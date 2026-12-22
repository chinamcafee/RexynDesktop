/**
 * 全局身份管理（所有云的身份在一处）。
 *
 * 信息结构（按"状态优先、明细后置"）：
 *   卡片第一行  身份名 + id
 *   卡片第二行  环境标签 + 绑定状态（未绑定 / 已绑定某项目）
 *   卡片第三行  策略数 / 缺口数 / 密钥归属
 *   卡片第四行  动作（验证 / 增权 / 绑定 / 云账号 / 删除 / 展开权限）
 *   展开区      能力缺口明细 + 补齐权限（原来在云账号面板里，如今归位到身份）
 *
 * 为什么把权限明细搬到这里：权限是身份的属性，不是"云账号卡片"的附属信息；
 * 云账号页只需要回答"现在用谁、它绑了哪个项目"。
 *
 * 数据：GET /api/cloud/identities（聚合）+ 项目表（绑定弹窗用）。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldPlus,
  Trash2,
  Unlink,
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { BasePermissionSummary, ConsoleIdentityCheck, PrunePermissionButton, type BasePermissionStatus } from "./AuthorityPanel.js";
import { bridge, errorText } from "./bridge.js";
import { ENVIRONMENT_ORDER, environmentLabel, environmentTone } from "./identityLabels.js";

interface CapabilityRow {
  capability: string;
  title?: string;
  available: boolean;
  unknown?: boolean;
  missing: Array<{ action: string }> | null;
  blocked_by?: string;
}

interface IdentityBinding {
  project_id: string;
  project_name?: string;
  environment: string;
}

interface IdentityEntry {
  base_permissions?: BasePermissionStatus[];
  identity: {
    id: string;
    name: string;
    kind: string;
    purpose: string;
    state: string;
    environment?: string;
    binding?: IdentityBinding | null;
  };
  grants: Array<{ policy_name: string; actions?: string[] }>;
  capabilities: CapabilityRow[];
  credential?: { configured: boolean; source: string };
  missing_actions: number;
  unknown_capabilities: number;
}

interface VendorGroup {
  vendor: { id: string; display_name: string; status: string };
  status: string;
  identities: IdentityEntry[];
}

interface ProjectRow {
  id: string;
  name: string;
  environment: string;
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
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [vendorFilter, setVendorFilter] = useState("all");
  const [verifying, setVerifying] = useState("");
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<IdentityEntry | null>(null);
  const [bindTarget, setBindTarget] = useState<{ vendorId: string; entry: IdentityEntry } | null>(null);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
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

  useEffect(() => {
    if (!bindTarget) return;
    void bridge<{ projects?: ProjectRow[] }>("/api/projects")
      .then((payload) => setProjects(payload.projects ?? []))
      .catch((cause) => setError(errorText(cause)));
  }, [bindTarget]);

  const totals = useMemo(() => {
    let count = 0;
    let bound = 0;
    let missing = 0;
    for (const group of groups) {
      for (const item of group.identities) {
        count += 1;
        if (item.identity.binding) bound += 1;
        missing += item.missing_actions;
      }
    }
    return { count, bound, missing };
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
            item.identity.id.toLowerCase().includes(keyword) ||
            (item.identity.binding?.project_name ?? "").toLowerCase().includes(keyword)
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

  const bind = useCallback(
    async (vendorId: string, identityId: string, projectId: string) => {
      setBusy(true);
      try {
        const project = projects.find((item) => item.id === projectId);
        const wasUnlabeled = !bindTarget?.entry.identity.environment;
        await bridge(`/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(identityId)}/bind`, "POST", {
          project_id: projectId,
        });
        setBindTarget(null);
        // 未标定的身份：绑定即定标。这一步必须回显，否则用户不知道标签从哪来。
        if (wasUnlabeled && project) {
          setNotice(
            `已绑定 ${project.name}；身份按项目环境标定为${environmentLabel(project.environment)}`,
          );
        } else if (project) {
          setNotice(`已绑定 ${project.name}`);
        }
        await load();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy(false);
      }
    },
    [bindTarget, load, projects],
  );

  const unbind = useCallback(
    async (vendorId: string, identityId: string) => {
      try {
        await bridge(
          `/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(identityId)}/unbind`,
          "POST",
          {},
        );
        await load();
      } catch (cause) {
        setError(errorText(cause));
      }
    },
    [load],
  );

  const remove = useCallback(async () => {
    if (!pendingDelete) return;
    setBusy(true);
    try {
      const vendorId = pendingDelete.identity.id.split(":")[0];
      await bridge(
        `/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(pendingDelete.identity.id)}?confirm=true`,
        "DELETE",
      );
      setPendingDelete(null);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }, [load, pendingDelete]);

  const toggleExpanded = useCallback((identityId: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(identityId)) next.delete(identityId);
      else next.add(identityId);
      return next;
    });
  }, []);

  const bindable = useMemo(() => {
    if (!bindTarget) return [];
    const environment = bindTarget.entry.identity.environment;
    // 未标定时列出全部项目（第一次绑定会定标）；标定后只列同环境项目。
    return projects.filter((project) => !environment || project.environment === environment);
  }, [bindTarget, projects]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-medium text-foreground">身份</h2>
        <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-foreground-subtle">
          {totals.count}
        </span>
        <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-foreground-subtle">
          已绑定 {totals.bound}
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
              placeholder="按身份、云、项目或 id 搜索"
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

      {notice ? (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-background px-3 py-2 text-[11px] text-foreground-subtle">
          <Check className="mt-0.5 size-3 shrink-0 text-emerald-500" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            className="cursor-pointer text-foreground-subtle/70 hover:text-foreground"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </div>
      ) : null}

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
            const purposes = ENVIRONMENT_ORDER.length
              ? ["default", "prod", "sandbox", "project", "custom"].filter(
                  (key) => (byPurpose.get(key)?.length ?? 0) > 0,
                )
              : [];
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
                          "先问我这套身份叫什么、用于哪类环境（开发/测试/预正式/正式），再按控制台流程创建；" +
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
                      const environment = item.identity.environment;
                      const binding = item.identity.binding;
                      const gaps = item.capabilities.filter(
                        (capability) =>
                          !capability.unknown &&
                          !capability.available &&
                          (capability.missing?.length ?? 0) > 0 &&
                          !capability.blocked_by,
                      );
                      const isOpen = expanded.has(item.identity.id);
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
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px]",
                                    environmentTone(environment),
                                  )}
                                >
                                  {environmentLabel(environment)}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] text-foreground-subtle">
                                  {binding ? (
                                    <>
                                      <Link2 className="size-3" />
                                      已绑定 {binding.project_name || binding.project_id}
                                    </>
                                  ) : (
                                    <>
                                      <Unlink className="size-3" />
                                      未绑定项目
                                    </>
                                  )}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-subtle">
                                <span>
                                  本机登记策略 <span className="text-foreground">{item.grants.length}</span>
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
                                验证凭据
                              </Button>
                            ) : (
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
                            )}
                            {hasKey && (gaps.length > 0 || (item.base_permissions ?? []).some((base) => !base.satisfied)) ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 cursor-pointer gap-1"
                                onClick={() => {
                                  void (async () => {
                                    try {
                                      const payload = await bridge<{ prompt: string }>(
                                        `/api/cloud/vendors/${group.vendor.id}/grant-prompt?identity_id=${encodeURIComponent(item.identity.id)}`,
                                      );
                                      props.onAskGrant(payload.prompt, group.vendor.id);
                                    } catch (cause) {
                                      setError(errorText(cause));
                                    }
                                  })();
                                }}
                              >
                                <ShieldPlus className="size-3" />
                                增权
                              </Button>
                            ) : null}
                            {hasKey ? <PrunePermissionButton vendorId={group.vendor.id} identityId={item.identity.id} onPrompt={props.onAskGrant} onError={setError} /> : null}
                            {binding ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 cursor-pointer gap-1"
                                onClick={() => void unbind(group.vendor.id, item.identity.id)}
                              >
                                <Unlink className="size-3" />
                                解绑
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 cursor-pointer gap-1"
                                onClick={() => setBindTarget({ vendorId: group.vendor.id, entry: item })}
                              >
                                <Link2 className="size-3" />
                                绑定项目
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 cursor-pointer gap-1"
                              aria-expanded={isOpen}
                              onClick={() => toggleExpanded(item.identity.id)}
                            >
                              <ChevronDown
                                className={cn("size-3 transition-transform", isOpen && "rotate-180")}
                              />
                              权限明细
                            </Button>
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
                                onClick={() => setPendingDelete(item)}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </span>
                          </div>

                          {isOpen ? (
                            <div className="mt-2.5 space-y-2 border-t border-border/60 pl-[22px] pt-2.5">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-foreground-subtle">
                                <span>
                                  本机登记策略 <span className="text-foreground">{item.grants.length}</span>
                                </span>
                                <span>
                                  缺口{" "}
                                  <span
                                    className={
                                      item.missing_actions > 0
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-foreground"
                                    }
                                  >
                                    {item.missing_actions}
                                  </span>{" "}
                                  条动作
                                </span>
                                {item.unknown_capabilities > 0 ? (
                                  <span className="text-foreground-subtle/80">
                                    另有 {item.unknown_capabilities} 项能力无权限需求表（未知，不等于不可用）
                                  </span>
                                ) : null}
                              </div>
                              <BasePermissionSummary basePermissions={item.base_permissions} />
                              {item.identity.state === "ACTIVE" ? (
                                <ConsoleIdentityCheck key={binding?.project_id ?? "free"} vendor={group.vendor.id} identityId={item.identity.id} />
                              ) : null}
                              {gaps.length === 0 ? (
                                <p className="text-[11px] text-foreground-subtle">本机登记中未发现权限缺口。</p>
                              ) : (
                                <ul className="grid gap-1">
                                  {gaps.slice(0, 6).map((gap) => (
                                    <li
                                      key={gap.capability}
                                      className="flex flex-wrap items-baseline gap-1.5 text-[11px]"
                                    >
                                      <span className="text-foreground">
                                        {gap.title || gap.capability}
                                      </span>
                                      <span className="text-foreground-subtle">
                                        缺 {gap.missing?.length ?? 0} 条动作
                                      </span>
                                      <span className="truncate font-mono text-[10px] text-foreground-subtle/80">
                                        {(gap.missing ?? [])
                                          .slice(0, 3)
                                          .map((row) => row.action)
                                          .join("、")}
                                        {(gap.missing?.length ?? 0) > 3 ? " …" : ""}
                                      </span>
                                    </li>
                                  ))}
                                  {gaps.length > 6 ? (
                                    <li className="text-[11px] text-foreground-subtle">
                                      另有 {gaps.length - 6} 项
                                    </li>
                                  ) : null}
                                </ul>
                              )}
                            </div>
                          ) : null}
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

      {/* 绑定弹窗：只列同环境项目（未标定时列全部），跨环境不给选项——规则在后端也拦。 */}
      <Dialog open={Boolean(bindTarget)} onOpenChange={(open) => (!open ? setBindTarget(null) : undefined)}>
        <DialogContent className="w-full max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="text-[14px]">
              绑定 {bindTarget?.entry.identity.name} 到项目
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-[11px] text-foreground-subtle">
              {bindTarget?.entry.identity.environment
                ? `该身份标定为${environmentLabel(bindTarget.entry.identity.environment)}，只列出同环境项目。`
                : "该身份尚未标定环境；首次绑定会把项目环境写为它的标签。"}
            </p>
            <div className="max-h-[280px] space-y-1 overflow-auto">
              {bindable.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-[11px] text-foreground-subtle">
                  没有可绑定的项目
                </p>
              ) : (
                bindable.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      bindTarget &&
                      void bind(bindTarget.vendorId, bindTarget.entry.identity.id, project.id)
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left text-xs hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="flex-1 truncate text-foreground">{project.name}</span>
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-[10px]",
                        environmentTone(project.environment),
                      )}
                    >
                      {environmentLabel(project.environment)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => (!open ? setPendingDelete(null) : undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除身份 {pendingDelete?.identity.name}？</AlertDialogTitle>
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
