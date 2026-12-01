import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { AlertTriangle, Clock, FileCheck2, Trash2, UserMinus, UserPlus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "../ui.js";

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

export function ProjectTeamPanel(props: { projectId: string; projectName: string }): ReactElement {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [email, setEmail] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [transferTo, setTransferTo] = useState("");
  const [confirmName, setConfirmName] = useState("");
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

  const invite = useCallback(async () => {
    if (!email.trim()) return;
    setBusy("invite");
    setError("");
    try {
      const created = await bridge<{ token: string }>(
        `/api/v2/projects/${encodeURIComponent(props.projectId)}/invites`,
        "POST",
        { email: email.trim() },
      );
      setInviteToken(created.token);
      setEmail("");
      setNotice("邀请已创建；把令牌发给对方，7 天内有效且只能用一次。");
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [email, props.projectId, reload]);

  const remove = useCallback(
    async (userId: string) => {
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

  const transfer = useCallback(async () => {
    if (!transferTo.trim()) return;
    setBusy("transfer");
    setError("");
    try {
      await bridge(`/api/v2/projects/${encodeURIComponent(props.projectId)}/owner`, "POST", {
        toUserId: transferTo.trim(),
      });
      setTransferTo("");
      setNotice("owner 已转移；你现在是普通成员。");
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [props.projectId, reload, transferTo]);

  const removeProject = useCallback(async () => {
    setBusy("delete");
    setError("");
    try {
      await bridge(`/api/v2/projects/${encodeURIComponent(props.projectId)}/delete`, "POST", {
        confirmName,
      });
      setDeleted(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [confirmName, props.projectId]);

  if (deleted) {
    return (
      <Panel title="项目已删除" description="项目、环境、计划、运行与成员关系都已移除（云资源需另行走释放计划）。">
        <Empty>刷新页面后回到项目列表。</Empty>
      </Panel>
    );
  }

  return (
    <div className="space-y-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="成员"
        description="member 拥有完整运维权（部署、审批、再邀请）；只有 owner 能移除成员、转移 owner、删除项目。"
        actions={
          <Badge variant="outline" className="text-[10px]">
            {activeMembers.length} 人
          </Badge>
        }
      >
        <div className="divide-y divide-border rounded-lg border border-border">
          {members.length === 0 ? (
            <Empty>还没有成员信息。</Empty>
          ) : (
            members.map((member) => (
              <div key={member.userId} className="flex items-center gap-2 px-3 py-2">
                <Users className="size-3.5 text-foreground-subtle" />
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">{member.userId}</span>
                <Badge variant="outline" className={cn("text-[10px]", member.role === "owner" && "border-amber-500/40 text-amber-700")}>
                  {member.role === "owner" ? "owner" : "member"}
                </Badge>
                {member.status !== "active" ? (
                  <span className="text-[10px] text-foreground-subtle">已移除</span>
                ) : isOwner && member.role !== "owner" ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy === "remove:" + member.userId}
                    onClick={() => void remove(member.userId)}
                  >
                    <UserMinus className="size-3.5" />
                    移除
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
        {isOwner && activeMembers.length > 1 ? (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-foreground-subtle">
              转移 owner 给
              <input
                value={transferTo}
                onChange={(event) => setTransferTo(event.target.value)}
                placeholder="成员 userId"
                className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              />
            </label>
            <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => void transfer()}>
              转移
            </Button>
          </div>
        ) : null}
      </Panel>

      <Panel title="邀请" description="邀请只授予这一个项目；7 天过期、只能接受一次。">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-foreground-subtle">
            邮箱
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="teammate@example.com"
              className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            />
          </label>
          <Button type="button" size="sm" className="gap-1.5" disabled={busy === "invite" || !email.trim()} onClick={() => void invite()}>
            <UserPlus className="size-3.5" />
            生成邀请
          </Button>
        </div>
        {inviteToken ? (
          <div className="mt-2 rounded-lg border border-border bg-surface px-3 py-2">
            <div className="text-[11px] text-foreground-subtle">邀请令牌（只显示一次）</div>
            <code className="mt-1 block break-all font-mono text-[11px] text-foreground">{inviteToken}</code>
          </div>
        ) : null}
        {invites.length > 0 ? (
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>邮箱</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>创建</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
              </tr>
            </thead>
            <tbody>
              {invites.map((inviteItem) => (
                <tr key={inviteItem.id}>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{inviteItem.email}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{formatTime(inviteItem.createdAt)}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>
                    {inviteItem.acceptedAt ? "已接受" : `有效至 ${formatTime(inviteItem.expiresAt)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Panel>

      <Panel
        title="通知"
        description="邀请、移除、owner 转移与密钥轮换都会在这里留下记录；邮件是可选通道。"
      >
        {notifications.length === 0 ? (
          <Empty>没有通知。</Empty>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {notifications.slice(0, 20).map((item) => (
              <div key={item.id} className="flex items-start gap-2 px-3 py-2">
                {item.read ? <FileCheck2 className="size-3.5 text-foreground-subtle" /> : <Clock className="size-3.5 text-amber-600" />}
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-foreground">{item.title}</div>
                  {item.body ? <div className="text-[11px] text-foreground-subtle">{item.body}</div> : null}
                </div>
                <span className="shrink-0 text-[10px] text-foreground-subtle">{formatTime(item.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="删除项目" description="只有 owner 可以删除；先展示会保留什么，再要求输入项目名确认。">
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-destructive">
            <AlertTriangle className="size-3.5" />
            删除后计划、运行、证据索引与成员关系都会消失；云资源不会自动释放。
          </div>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-foreground-subtle">
              输入项目名 <span className="font-mono text-foreground">{props.projectName}</span>
              <input
                value={confirmName}
                onChange={(event) => setConfirmName(event.target.value)}
                className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 border-destructive/40 text-destructive"
              disabled={!isOwner || busy === "delete" || confirmName !== props.projectName}
              onClick={() => void removeProject()}
            >
              <Trash2 className="size-3.5" />
              删除项目
            </Button>
          </div>
          {!isOwner ? (
            <div className="mt-1 text-[10px] text-foreground-subtle">只有 owner 能删除项目。</div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

