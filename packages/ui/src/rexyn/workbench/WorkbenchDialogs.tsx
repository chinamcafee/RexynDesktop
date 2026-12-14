import { useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { useCloudProviders } from "../providers.js";
import { useDeliveryText } from "../delivery/useDelivery.js";
import { ChoiceChips, ChoiceDeck, Eyebrow } from "./cards.js";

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
  const t = useDeliveryText();
  const { providers, error, loaded, refresh } = useCloudProviders(props.open);
  const [vendor, setVendor] = useState("");
  const choices = providers.filter((p) => p.status === "available");
  const supported = choices.some((item) => item.id === vendor);
  const [name, setName] = useState("dev");
  const [profile, setProfile] = useState("single-linux");
  useEffect(() => {
    if (props.open) {
      setVendor("");
      setName("dev");
      setProfile("single-linux");
    }
  }, [props.open]);
  if (!props.open) return <></>;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="w-[calc(100vw-2rem)] max-h-[90dvh] overflow-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>为「{props.projectName}」新建环境</DialogTitle>
          <DialogDescription>选择环境、形态与云厂商。地域和机器在部署时核对。</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Eyebrow>环境</Eyebrow>
            <ChoiceDeck
              columns={4}
              size="sm"
              label="选择环境"
              value={name}
              onSelect={setName}
              options={ENV_PRESETS}
            />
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

          <label className="block space-y-1.5 text-ui-sm">
            <span>{t("driver.choose")}</span>
            <select
              aria-label={t("driver.choose")}
              value={supported ? vendor : ""}
              disabled={!loaded || !!error || props.busy}
              onChange={(event) => setVendor(event.target.value)}
              className="min-h-9 w-full rounded-lg border border-border bg-background px-2 text-foreground"
            >
              <option disabled value="">
                {t(!loaded ? "loading" : choices.length ? "driver.select" : "driver.none")}
              </option>
              {choices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-xs text-destructive"
            >
              {error}
              <Button size="sm" variant="ghost" onClick={() => void refresh()}>
                {t("driver.refresh")}
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-foreground-subtle">
            需要别的名字或形态？直接在对话里说。
          </span>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={props.busy || !supported}
              onClick={() => {
                if (supported) props.onConfirm({ name, provider: vendor, region: "", profile });
              }}
            >
              {props.busy ? "创建中…" : "创建环境"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
