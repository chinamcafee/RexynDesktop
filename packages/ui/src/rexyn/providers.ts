import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { bridge, errorText } from "./bridge.js";

// 标签、支持范围和控制台都由同一 Bridge 提供，未知 id 不会选择其它云。
export type CloudProviderStatus = "available" | "adapting" | "planned";
export interface CloudProvider {
  id: string;
  label: string;
  consoleUrl: string;
  status: CloudProviderStatus;
  note: string;
}
type CatalogState = { providers: CloudProvider[]; loaded: boolean; error?: string };
const useCatalog = create<CatalogState>(() => ({ providers: [], loaded: false }));
let inflight: Promise<void> | undefined;

function trustedConsole(raw?: string) {
  if (raw)
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && !url.username && !url.password && !url.port) return url.href;
    } catch {
      /* 无有效入口时只允许查看登记信息。 */
    }
  return "";
}
function loadCatalog() {
  inflight ??= bridge<{
    providers?: {
      id: string;
      label: string;
      status: string;
      console_url?: string;
      note?: string;
    }[];
  }>("/api/providers")
    .then(({ providers }) => {
      const seen = new Set<string>();
      const rows = (providers ?? []).map((item) => {
        if (!item?.id || seen.has(item.id) || !item.label) throw Error("云适配器目录无效");
        seen.add(item.id);
        const status: CloudProviderStatus =
          item.status === "available" || item.status === "adapting" ? item.status : "planned";
        return {
          id: item.id,
          label: item.label,
          status,
          consoleUrl: trustedConsole(item.console_url),
          note: item.note || "",
        };
      });
      useCatalog.setState({ providers: rows, loaded: true, error: undefined });
    })
    .catch((error) => {
      useCatalog.setState({ providers: [], loaded: true, error: errorText(error) });
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
}
export function useCloudProviders(active = true) {
  const store = useCatalog();
  useEffect(() => {
    if (!active) return;
    void loadCatalog();
    const refresh = () => void loadCatalog();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [active]);
  return { ...store, refresh: loadCatalog };
}
export function getCloudProvider(providers: readonly CloudProvider[], id?: string): CloudProvider {
  return (
    providers.find((row) => row.id === id) ?? {
      id: id ?? "",
      label: id || "未选择",
      consoleUrl: "",
      status: "planned",
      note: "未确认可用适配器",
    }
  );
}
export function cloudProviderStatusLabel(status: CloudProviderStatus) {
  return status === "available" ? "已接入" : status === "adapting" ? "适配中" : "未接入";
}

export interface CloudTool {
  vendor: string;
  label: string;
  state: string;
  actions: number;
  version?: string;
  digest?: string;
  delivery: boolean;
  inventory: boolean;
}
export function useCloudTools() {
  const [nonce, reload] = useState(0);
  const [state, set] = useState<{ tools: CloudTool[]; error?: string; loading: boolean }>({
    tools: [],
    loading: true,
  });
  const refresh = useCallback(() => reload((id) => id + 1), []);
  useEffect(() => {
    let mounted = true;
    set({ loading: true, tools: [] });
    void bridge<{ tools?: CloudTool[] }>("/api/v2/workspace/cloud-tools")
      .then(({ tools }) => {
        if (!mounted) return;
        const seen = new Set<string>();
        if (
          !Array.isArray(tools) ||
          tools.some((t) => {
            if (!t?.vendor || !t.label || seen.has(t.vendor) || typeof t.state !== "string")
              return true;
            seen.add(t.vendor);
            return (
              t.state === "ready" &&
              (!/^[a-f0-9]{64}$/.test(t.digest ?? "") ||
                !t.version ||
                !Number.isSafeInteger(t.actions) ||
                t.actions < 1)
            );
          })
        )
          throw Error("cloud_tool_protocol");
        set({ loading: false, tools });
      })
      .catch((e) => {
        if (mounted) set({ tools: [], loading: false, error: errorText(e) });
      });
    window.addEventListener("focus", refresh);
    return () => {
      mounted = false;
      window.removeEventListener("focus", refresh);
    };
  }, [nonce, refresh]);
  return { ...state, refresh };
}
