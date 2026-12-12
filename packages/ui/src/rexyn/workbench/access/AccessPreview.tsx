import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import type { Candidate, Preview } from "@/rexyn/access/rexynAccessStore.js";
import type { useRexynAccess } from "@/rexyn/access/useRexynAccess.js";
import { Fact, time } from "./accessPresentation.js";

type Props = {
  current: Preview;
  entry: Candidate;
  env: { name: string };
  renew: boolean;
  change: ReturnType<typeof useRexynAccess>["change"];
  execute: (job: () => Promise<void>) => void;
  decide: (preview: Preview, approve: boolean) => Promise<void>;
  submit: (preview: Preview) => Promise<void>;
  cancel: () => void;
};

export function AccessPreview({ current, entry, env, renew, execute, change, decide, submit, cancel }: Props) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-background p-3">
      <h4 className="flex items-center gap-2 font-medium">
        <KeyRound size={15} />
        {current.approvalId ? (current.grantRef ? "已批准" : "待审批") : "核对访问范围"}
      </h4>
      <dl>
        <Fact name="目标">
          {current.name} · {env.name}
        </Fact>
        <Fact name="用途">
          {
            {
              inspect: "只读检查",
              observe: "观察",
              debug: "联调",
            }[current.scope.purpose]
          }
        </Fact>
        {current.networkExpiresAt ? (
          <Fact name={current.networkChange ? "规则截止" : "访问最晚截止"}>{time(current.networkExpiresAt)}</Fact>
        ) : (
          <Fact name="时长">{current.scope.ttlSeconds / 60} 分钟</Fact>
        )}
        {current.scope.sessionId ? <Fact name="申请会话">{current.scope.sessionId} · 只读检查 · 不可关闭</Fact> : null}
        <Fact name="通路与身份">
          {entry.route === "ssh" ? "SSH" : "直连"} · {current.identity}
        </Fact>
        {!current.networkChange ? (
          <Fact name="端口策略">
            {current.scope.portPolicy?.mode === "fixed" ? "固定 " + current.scope.portPolicy.preferred : "自动分配"}
          </Fact>
        ) : null}
        <Fact name="云端变更">{current.networkChange ? "独立网络方案" : "无"}</Fact>
        {current.rule && current.networkOwner ? (
          <>
            <Fact name="云身份">
              {current.rule.provider} · {current.rule.identity}
            </Fact>
            <Fact name="账号与网络">
              {current.rule.accountId} · {current.rule.networkId}
            </Fact>
            <Fact name="区域与规则组">
              {current.rule.region} · {current.rule.group}
            </Fact>
            <Fact name="主机">
              {current.rule.instanceId} · {current.rule.targetIp}
            </Fact>
            <Fact name="入站范围">
              {current.rule.source}/32 → TCP {current.rule.port}
            </Fact>
            <Fact name="规则归属">
              {current.networkOwner === "external"
                ? "外部已有 · 无需回收"
                : current.networkOwner === "held"
                  ? "复用已授权临时规则"
                  : "新增临时规则"}
            </Fact>
            {current.networkObservedAt && <Fact name="核验时间">{time(current.networkObservedAt)}</Fact>}
            {current.networkOwner !== "external" && (
              <>
                <Fact name="回收">最后使用者退出或独立到期</Fact>
              </>
            )}
            <Fact name="费用">无新增资源 · 流量按实际计费</Fact>
          </>
        ) : null}
        <Fact name="审批截止">{time(current.expiresAt)}</Fact>
      </dl>
      <div className="flex flex-wrap gap-2">
        {current.approvalId ? (
          <>
            <Button onClick={() => execute(() => decide(current, true))}>
              {current.networkChange ? "批准网络方案" : renew ? "批准续期" : current.grantRef ? "开启连接" : "批准并开启"}
            </Button>
            {!current.grantRef ? (
              <Button variant="outline" onClick={() => execute(() => decide(current, false))}>
                拒绝
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button onClick={() => execute(() => submit(current))}>
              {current.networkChange ? "查看网络方案" : "提交审批"}
            </Button>
            {current.scope.sessionId ? (
              <Button
                variant="ghost"
                onClick={() =>
                  execute(async () => {
                    await change("requests/" + current.previewId + "/dismiss", { confirm: true });
                  })
                }
              >
                拒绝申请
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => cancel()}>
                取消
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
