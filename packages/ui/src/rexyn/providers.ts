/**
 * Cloud provider catalog for RexynOps. This is the only UI place that maps a
 * provider id to a console entry and an availability label. Adding Aliyun,
 * Volcano Engine or JD Cloud must not add provider-specific first-class
 * buttons to the page.
 */
export type CloudProviderStatus = "available" | "adapting" | "planned";

export interface CloudProvider {
  id: string;
  label: string;
  consoleUrl: string;
  status: CloudProviderStatus;
  note: string;
}

export const CLOUD_PROVIDERS: CloudProvider[] = [
  {
    id: "tencent",
    label: "腾讯云",
    consoleUrl: "https://console.cloud.tencent.com/cvm/instance/index",
    status: "available",
    note: "首版 Provider 适配器；控制台采购与 K3s 引导可用。",
  },
  {
    id: "aliyun",
    label: "阿里云",
    consoleUrl: "https://ecs.console.aliyun.com",
    status: "adapting",
    note: "适配器已注册（PREVIEW）；待真实账号跑通探活与 RAM 接管后再转正式。",
  },
  {
    id: "volcano",
    label: "火山引擎",
    consoleUrl: "https://console.volcengine.com/ecs",
    status: "planned",
    note: "计划通过 Provider 插件接入；当前不可采购。",
  },
  {
    id: "jdcloud",
    label: "京东云",
    consoleUrl: "https://console.jdcloud.com",
    status: "planned",
    note: "计划通过 Provider 插件接入；当前不可采购。",
  },
];

export const DEFAULT_CLOUD_PROVIDER = "tencent";

export function getCloudProvider(id: string | undefined): CloudProvider {
  if (!id) {
    return {
      id: "",
      label: "未选择",
      consoleUrl: "",
      status: "planned",
      note: "请在项目编辑中选择云厂商；未选择时不会打开任何云控制台。",
    };
  }
  return (
    CLOUD_PROVIDERS.find((provider) => provider.id === id) ?? {
      id,
      label: id,
      consoleUrl: "",
      status: "planned",
      note: "该 Provider 尚未安装适配器；不会回退到其它云厂商。",
    }
  );
}

export function isCloudProviderAvailable(id: string | undefined): boolean {
  return getCloudProvider(id).status === "available";
}

export function cloudProviderStatusLabel(status: CloudProviderStatus): string {
  switch (status) {
    case "available":
      return "首版适配";
    case "adapting":
      return "适配中";
    default:
      return "规划中";
  }
}
