import type { ReactElement } from "react";
import { Callout, CollapsibleSection, Eyebrow, FactSheet, StatusPill } from "./cards.js";

/**
 * 厂商差异与能力矩阵：默认折叠。
 *
 * 这些信息要能查（控制台入口、计费术语、某个动作为什么不可用），但不该占据
 * 首屏：首屏留给"买机器/收编实例"。折叠头只保留三四个摘要筹码。
 */

export interface ReferenceCapability {
  capability: string;
  available: boolean;
  channel?: string;
  channels?: string[];
  reason?: string;
}

export interface ReferenceVendor {
  display_name: string;
  descriptor: {
    console: { home: string; identity: string; api_keys: string };
    billing: {
      postpaid_label: string;
      postpaid_enum: string;
      prepaid_label: string;
      prepaid_enum: string;
      term_min: number;
      term_max: number;
      renew_note?: string;
    };
    notes?: string[];
  };
  capabilities: ReferenceCapability[];
}

const CAPABILITY_LABELS: Record<string, string> = {
  "console.login": "控制台登录",
  "identity.subaccount": "创建子账号",
  "identity.policy": "授予策略",
  "identity.api-key": "签发 API 密钥",
  "compute.list": "查看实例",
  "compute.quote": "询价",
  "compute.buy": "购买实例",
  "compute.destroy": "销毁实例",
  "compute.keypair": "绑定密钥",
  "network.subnet": "管理子网",
  "network.security-group": "管理安全组",
  "database.mysql": "MySQL",
  "machine.ssh": "SSH 可达",
};

const CHANNEL_LABEL: Record<string, string> = {
  BROWSER: "浏览器",
  API: "API",
  SSH: "SSH",
  CUA: "桌面",
  MANUAL: "人工",
  NATIVE: "本机",
};

export function CloudVendorReference({ vendor }: { vendor: ReferenceVendor }): ReactElement {
  const available = vendor.capabilities.filter((item) => item.available).length;
  return (
    <CollapsibleSection
      title="厂商差异与能力矩阵"
      description="Agent 动手前读的就是这份规则；需要核对控制台入口、计费术语或某项能力为什么不可用时再展开。"
      summary={[
        `${available}/${vendor.capabilities.length} 能力可用`,
        "控制台入口",
        "计费术语",
        ...(vendor.descriptor.notes?.length ? [`${vendor.descriptor.notes.length} 条注意事项`] : []),
      ]}
    >
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <Eyebrow className="mb-2">控制台与计费</Eyebrow>
          <FactSheet
            columns={2}
            rows={[
              { label: "控制台", value: vendor.descriptor.console.home, copy: vendor.descriptor.console.home, mono: true },
              { label: "子账号", value: vendor.descriptor.console.identity, copy: vendor.descriptor.console.identity, mono: true },
              { label: "API 密钥", value: vendor.descriptor.console.api_keys, copy: vendor.descriptor.console.api_keys, mono: true },
              {
                label: "计费口径",
                value: `${vendor.descriptor.billing.postpaid_label} → ${vendor.descriptor.billing.postpaid_enum}`,
              },
              {
                label: "包年包月",
                value: `${vendor.descriptor.billing.prepaid_label} → ${vendor.descriptor.billing.prepaid_enum}（${vendor.descriptor.billing.term_min}–${vendor.descriptor.billing.term_max} 个月）`,
              },
            ]}
          />
          {vendor.descriptor.billing.renew_note ? (
            <Callout tone="warning" className="mt-3">
              {vendor.descriptor.billing.renew_note}
            </Callout>
          ) : null}
          {vendor.descriptor.notes?.length ? (
            <ul className="mt-3 space-y-1">
              {vendor.descriptor.notes.map((note) => (
                <li key={note} className="flex gap-1.5 text-[11px] leading-relaxed text-foreground-subtle">
                  <span className="mt-1.5 size-1 shrink-0 rounded-full bg-foreground-subtle/50" />
                  {note}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <Eyebrow className="mb-2">能力与通道</Eyebrow>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {vendor.capabilities.map((capability) => (
              <div
                key={capability.capability}
                className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-background px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
                  {CAPABILITY_LABELS[capability.capability] || capability.capability}
                </span>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
                  {CHANNEL_LABEL[capability.channel || capability.channels?.[0] || ""] || capability.channel || "—"}
                </span>
                <StatusPill tone={capability.available ? "success" : "warning"} dot>
                  {capability.available ? "可用" : "待密钥"}
                </StatusPill>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-foreground-subtle">
            密钥不落在页面状态或配置文件：Agent 创建（或你已有密钥时在对话里交给它）后直接写入保险箱（0600）。
          </p>
        </div>
      </div>
    </CollapsibleSection>
  );
}
