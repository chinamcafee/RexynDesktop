import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Crown,
  FileCheck2,
  Mail,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel } from "../ui.js";
import {
  AskDock,
  Callout,
  ChoiceDeck,
  EmptyAsk,
  MetricStrip,
  Section,
  StatusPill,
} from "./cards.js";

/**
 * 团队面板。
 *
 * 零表单：邀请不再让人填邮箱——说一句"邀请张三"就够了，Agent 会问清对方身份
 * 并生成一次性邀请；owner 转移是成员里的一次点选；删除项目用一次明确勾选代替
 * "输入项目名"这种记忆型操作。
 */

/** 桌面端本地操作员身份；服务端用它判断 owner / member。 */
const OPERATOR = "operator@desktop";

interface Member {
  projectId: string;
  userId: string;
  role: string;
  status: string;
  invitedBy?: string;
  joinedAt: string;
}

interface Invite {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt?: string;
}

interface Notification {
  id: string;
  kind: string;
  title: string;
  body?: string;
  read: boolean;
  createdAt: string;
}

export function ProjectTeamPanel(props: {
  projectId: string;
  projectName: string;
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [transferTo, setTransferTo] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleted, setDeleted] = useState(false);

  const reload = useCallback(async () => {
    setError("");
    try {
      const [memberPayload, invitePayload, notificationPayload] = await Promise.all([
        bridge<{ members: Member[] }>(`/api/v2/projects/${encodeURIComponent(props.projectId)}/members`),
        bridge<{ invites: Invite[] }>(`/api/v2/projects/${encodeURIComponent(props.projectId)}/invites`),
        bridge<{ notifications: Notification[] }>(
          `/api/v2/notifications?project=${encodeURIComponent(props.projectId)}`,
        ).catch(() => ({ notifications: [] })),
      ]);
      setMembers(memberPayload.members ?? []);
      setInvites(invitePayload.invites ?? []);
      setNotifications(notificationPayload.notifications ?? []);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [props.projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const activeMembers = useMemo(() => members.filter((member) => member.status === "active"), [members]);
  const me = activeMembers.find((member) => member.userId === OPERATOR);
  const isOwner = me?.role === "owner";
  const others = activeMembers.filter((member) => member.userId !== OPERATOR);

  const removeMember = useCallback(
    async (userId: string) => {
      if (!window.confirm(`移除 ${userId}？如需阻止其解密新数据，移除后单独发起密钥轮换。`)) return;
      setBusy("remove:" + userId);
      setError("");
      try {
        await bridge(`/api/v2/projects/${encodeURIComponent(props.projectId)}/members/${encodeURIComponent(userId)}`, "DELETE");
        setNotice(`已移除 ${userId}；如需阻止其解密新数据，请单独发起密钥轮换。`);
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [props.projectId, reload],
  );

  const transfer = useCallback(
    async (userId: string) => {
      if (!window.confirm(`把 owner 转给 ${userId}？转移后你成为普通成员，无法再移除他人。`)) return;
      setBusy("transfer");
      setError("");
      try {
        await bridge(`/api/v2/projects/${encodeURIComponent(props.projectId)}/owner`, "POST", { toUserId: userId });
        setTransferTo("");
        setNotice("owner 已转移；你现在是普通成员。");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [props.projectId, reload],
  );

  const removeProject = useCallback(async () => {
    setBusy("delete");
    setError("");
    try {
      // 服务端仍然校验项目名：这里由系统带上事实值，人只需要明确勾选"我知道后果"。
      await bridge(`/api/v2/projects/${encodeURIComponent(props.projectId)}/delete`, "POST", {
        confirmName: props.projectName,
      });
      setDeleted(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [props.projectId, props.projectName]);

  if (deleted) {
    return (
      <Panel title="项目已删除" description="项目、环境、计划、运行与成员关系都已移除（云资源需另行走释放计划）。">
        <Empty>刷新页面后回到项目列表。</Empty>
      </Panel>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <MetricStrip
        items={[
          { label: "成员", value: String(activeMembers.length), hint: "拥有完整运维权" },
          { label: "邀请", value: String(invites.filter((item) => !item.acceptedAt).length), hint: "待接受" },
          { label: "我的角色", value: isOwner ? "owner" : "member", hint: isOwner ? "可移除成员/转移/删除" : "可部署、审批、再邀请" },
        ]}
      />

      <Section
        title="成员"
        description="member 拥有完整运维权；只有 owner 能移除成员、转移 owner、删除项目。"
        actions={
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() =>
              props.onAsk?.(
                `邀请一个人加入项目「${props.projectName}」：先问清对方的身份（邮箱或账号），生成一次性邀请链接并发给他。不要让我填表。`,
              )
            }
          >
            <UserPlus className="size-3.5" /> 邀请成员
          </Button>
        }
      >
        {activeMembers.length === 0 ? (
          <Empty>还没有成员信息。</Empty>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {activeMembers.map((member) => (
              <div key={member.userId} className="flex items-center gap-2.5 rounded-xl border border-border bg-background p-3">
                <div
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    member.role === "owner" ? "bg-amber-500/15 text-amber-700" : "bg-surface text-foreground-subtle",
                  )}
                >
                  {member.userId.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">{member.userId}</span>
                    {member.role === "owner" ? <Crown className="size-3 text-amber-600" /> : null}
                  </div>
                  <div className="text-[10px] text-foreground-subtle">加入于 {formatTime(member.joinedAt)}</div>
                </div>
                <StatusPill tone={member.role === "owner" ? "warning" : "neutral"}>{member.role}</StatusPill>
                {isOwner && member.role !== "owner" ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="gap-1 text-foreground-subtle"
                    disabled={busy === "remove:" + member.userId}
                    onClick={() => void removeMember(member.userId)}
                  >
                    <UserMinus className="size-3" /> 移除
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}

        {isOwner && others.length ? (
          <div className="mt-3 space-y-1.5 rounded-xl border border-border bg-surface/50 p-3">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-foreground-subtle" />
              <span className="text-[11px] font-medium text-foreground">转移 owner</span>
              <span className="text-[10px] text-foreground-subtle">转移后你成为普通成员</span>
            </div>
            <ChoiceDeck
              columns={3}
              size="sm"
              label="选择新的 owner"
              value={transferTo}
              onSelect={setTransferTo}
              options={others.map((member) => ({ id: member.userId, title: member.userId }))}
            />
            {transferTo ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 self-start"
                disabled={busy === "transfer"}
                onClick={() => void transfer(transferTo)}
              >
                <ShieldCheck className="size-3.5" /> 转给 {transferTo}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Section>

      <Section title="邀请" description="邀请只授予这一个项目；7 天过期、只能接受一次。生成链接后直接发给对方。">
        {invites.length === 0 ? (
          <EmptyAsk
            icon={<Mail className="size-4" />}
            title="还没有未完成的邀请"
            description="说一句“邀请张三”，Agent 会问清对方身份并生成一次性链接；你只需要把链接发出去。"
            action={
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() =>
                  props.onAsk?.(
                    `邀请一个人加入项目「${props.projectName}」：先问清对方身份，生成一次性邀请链接。`,
                  )
                }
              >
                <UserPlus className="size-3.5" /> 邀请成员
              </Button>
            }
          />
        ) : (
          <div className="space-y-1.5">
            {invites.map((item) => {
              const expired = !item.acceptedAt && new Date(item.expiresAt).getTime() < Date.now();
              return (
                <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3 py-2">
                  <Mail className="size-3.5 text-foreground-subtle" />
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">{item.email}</span>
                  <span className="text-[10px] text-foreground-subtle">创建 {formatTime(item.createdAt)}</span>
                  <StatusPill tone={item.acceptedAt ? "success" : expired ? "danger" : "warning"} dot>
                    {item.acceptedAt ? "已接受" : expired ? "已过期" : `有效至 ${formatTime(item.expiresAt)}`}
                  </StatusPill>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Panel title="通知" description="邀请、移除、owner 转移与密钥轮换都会在这里留下记录；邮件是可选通道。">
        {notifications.length === 0 ? (
          <Empty>没有通知。</Empty>
        ) : (
          <div className="space-y-1">
            {notifications.slice(0, 20).map((item) => (
              <div key={item.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5">
                {item.read ? (
                  <FileCheck2 className="mt-0.5 size-3.5 text-foreground-subtle" />
                ) : (
                  <Clock className="mt-0.5 size-3.5 text-amber-600" />
                )}
                <div className="min-w-0 flex-1">
                  <div className={cn("text-xs", item.read ? "text-foreground-subtle" : "font-medium text-foreground")}>
                    {item.title}
                  </div>
                  {item.body ? <div className="text-[10px] leading-relaxed text-foreground-subtle">{item.body}</div> : null}
                </div>
                <span className="shrink-0 text-[10px] text-foreground-subtle">{formatTime(item.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="删除项目" description="只有 owner 可以删除；先看会保留什么，再确认一次。">
        <Callout
          tone="danger"
          title="删除后计划、运行、证据索引与成员关系都会消失；云资源不会自动释放。"
        >
          云上的服务器、负载均衡与存储仍在计费。删除前先生成回收计划，确认资源已释放。
        </Callout>

        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/[0.03] px-3 py-2.5">
          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-[11px] leading-relaxed text-foreground">
            <span
              className={cn(
                "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border",
                acknowledged ? "border-destructive bg-destructive text-white" : "border-border bg-background",
              )}
            >
              {acknowledged ? <Check className="size-3" /> : null}
            </span>
            <input
              type="checkbox"
              className="sr-only"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>
              我确认要删除项目 <span className="font-mono text-foreground">{props.projectName}</span>，并已知晓云资源不会自动释放。
            </span>
          </label>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 border-destructive/40 text-destructive"
            disabled={!isOwner || busy === "delete" || !acknowledged}
            onClick={() => void removeProject()}
          >
            <Trash2 className="size-3.5" /> 删除项目
          </Button>
        </div>
        {!isOwner ? (
          <div className="mt-1 flex items-center gap-1 text-[10px] text-foreground-subtle">
            <AlertTriangle className="size-3" /> 只有 owner 能删除项目。
          </div>
        ) : null}
      </Panel>

      <AskDock
        title="用一句话管理团队"
        hint="邀请、移除、转移都由 Agent 执行"
        suggestions={[
          {
            id: "invite",
            label: "邀请成员",
            prompt: `邀请一个人加入项目「${props.projectName}」：先问清对方身份，生成一次性邀请链接。`,
          },
          {
            id: "audit",
            label: "权限复核",
            prompt: `复核项目「${props.projectName}」的成员与设备：列出谁能解密项目凭据、最近一次密钥轮换时间，给出需要处理的风险。`,
          },
        ]}
        onSubmit={(prompt) => props.onAsk?.(prompt)}
      />
    </div>
  );
}
