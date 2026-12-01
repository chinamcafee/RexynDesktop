import { useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { Field } from "../ui.js";

/** 工作台的两个创建弹窗；与页面状态解耦，便于在别处复用。 */
export const PROFILE_LABEL: Record<string, string> = {
  "single-linux": "单机 Linux",
  "ha-linux": "高可用 Linux",
  "single-k3s": "单机 K3s",
  "ha-k3s": "高可用 K3s",
};

export function CreateProjectDialog(props: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (name: string) => void;
}): ReactElement {
  const [name, setName] = useState("");
  useEffect(() => {
    if (props.open) setName("");
  }, [props.open]);
  if (!props.open) return <></>;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>新建项目</DialogTitle>
          <DialogDescription>
            一个项目代表一个应用。环境（dev/test/staging/prod）在项目内部创建，凭据与资源都归属到项目。
          </DialogDescription>
        </DialogHeader>
        <Field label="项目名称" hint="用应用名或仓库名，例如 link-u">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="link-u" />
        </Field>
        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={props.busy || name.trim() === ""}
            onClick={() => props.onConfirm(name.trim())}
          >
            {props.busy ? "创建中…" : "创建"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function CreateEnvironmentDialog(props: {
  open: boolean;
  projectName: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (input: { name: string; provider: string; region: string; profile: string }) => void;
}): ReactElement {
  const [name, setName] = useState("dev");
  const [provider, setProvider] = useState("tencent");
  const [region, setRegion] = useState("");
  const [profile, setProfile] = useState("single-linux");
  useEffect(() => {
    if (props.open) {
      setName("dev");
      setProvider("tencent");
      setRegion("");
      setProfile("single-linux");
    }
  }, [props.open]);
  if (!props.open) return <></>;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>为「{props.projectName}」新建环境</DialogTitle>
          <DialogDescription>
            形态可以先按经验选；P1 起会由评估器根据仓库事实给出建议，并解释为什么不选另一种。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="环境名" hint="dev / test / staging / prod">
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="云厂商" hint="首版只接腾讯云，其余厂商在 P4">
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="tencent">腾讯云</option>
            </select>
          </Field>
          <Field label="地域" hint="留空则使用厂商的默认地域；真实地域列表由厂商 API 返回">
            <Input value={region} onChange={(event) => setRegion(event.target.value)} placeholder="ap-guangzhou" />
          </Field>
          <Field label="形态" hint="Advisor 会在 P1 覆盖这个手工选择">
            <select
              value={profile}
              onChange={(event) => setProfile(event.target.value)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              {Object.entries(PROFILE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={props.busy || name.trim() === ""}
            onClick={() => props.onConfirm({ name: name.trim(), provider, region, profile })}
          >
            {props.busy ? "创建中…" : "创建环境"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
