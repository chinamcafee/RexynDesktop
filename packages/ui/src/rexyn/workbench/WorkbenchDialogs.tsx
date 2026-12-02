import { useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { ChoiceChips, ChoiceDeck, Eyebrow, FactSheet } from "./cards.js";

/** 工作台的创建弹窗；与页面状态解耦，便于在别处复用。 */
export const PROFILE_LABEL: Record<string, string> = {
  "single-linux": "单机 Linux",
  "ha-linux": "高可用 Linux",
  "single-k3s": "单机 K3s",
  "ha-k3s": "高可用 K3s",
};

const ENV_PRESETS = [
  { id: "dev", title: "dev", detail: "开发环境；可以随时重建。" },
  { id: "test", title: "test", detail: "联调与验收；数据可丢弃。" },
  { id: "staging", title: "staging", detail: "预发；尽量贴近生产。" },
  { id: "prod", title: "prod", detail: "生产；默认高可用与审批。" },
];

/**
 * 新建环境。
 *
 * 零表单：环境名是四个预设之一，形态是四个选项，地域由云 API 决定而不是人填。
 * 需要非预设的名字时，直接在对话里说一句"建一个 uat 环境"。
 */
export function CreateEnvironmentDialog(props: {
  open: boolean;
  projectName: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (input: { name: string; provider: string; region: string; profile: string }) => void;
}): ReactElement {
  const [name, setName] = useState("dev");
  const [profile, setProfile] = useState("single-linux");
  useEffect(() => {
    if (props.open) {
      setName("dev");
      setProfile("single-linux");
    }
  }, [props.open]);
  if (!props.open) return <></>;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>为「{props.projectName}」新建环境</DialogTitle>
          <DialogDescription>
            环境名与形态都是选项；地域与机器由评估器与云 API 决定，不需要在这里填。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Eyebrow>环境</Eyebrow>
            <ChoiceDeck columns={4} size="sm" label="选择环境" value={name} onSelect={setName} options={ENV_PRESETS} />
          </div>

          <div className="space-y-1.5">
            <Eyebrow>形态</Eyebrow>
            <ChoiceChips
              label="选择形态"
              value={profile}
              onSelect={setProfile}
              options={Object.entries(PROFILE_LABEL).map(([id, label]) => ({ id, label }))}
            />
          </div>

          <FactSheet
            columns={2}
            rows={[
              { label: "云厂商", value: "腾讯云", hint: "首版唯一 provider；阿里云在 P4" },
              { label: "地域", value: "由 Discover 决定", hint: "创建计划时读取可售地域" },
            ]}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-foreground-subtle">需要别的名字或形态？直接在对话里说。</span>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={props.busy}
              onClick={() => props.onConfirm({ name, provider: "tencent", region: "", profile })}
            >
              {props.busy ? "创建中…" : "创建环境"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
