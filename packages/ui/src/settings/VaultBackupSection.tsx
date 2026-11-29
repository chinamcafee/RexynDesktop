import { useCallback, useEffect, useState } from "react";
import { FolderOpen, LoaderCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { bridge, errorText } from "@/rexyn/bridge.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";

/**
 * 凭据保险箱 · 备份设置。
 *
 * 备份目录只是导出目标，不是保险箱根：改它不移动任何数据。这里提供与
 * composer、保险箱页面、导出弹窗等价的入口——用户从任何一处都能改到同一个
 * 偏好（存在 vault 的 meta 表里）。
 */
interface VaultSettings {
  backupDir: string;
  lastExportAt: string;
}

interface VaultSummary {
  root: string;
  counts: { total: number };
}

export function VaultBackupSection() {
  const { intl } = useZCodeIntl();
  const platform = useOptionalPlatform();
  const [settings, setSettings] = useState<VaultSettings>({ backupDir: "", lastExportAt: "" });
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [settingsPayload, summaryPayload] = await Promise.all([
        bridge<VaultSettings>("/local/vault/settings"),
        bridge<VaultSummary>("/local/vault/summary?origin=all"),
      ]);
      setSettings(settingsPayload);
      setSummary(summaryPayload);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (dir: string) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await bridge("/local/vault/settings", "PUT", { backup_dir: dir });
        setSettings((current) => ({ ...current, backupDir: dir }));
        setNotice(dir ? "备份目录已更新" : "已清除备份目录");
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const choose = useCallback(async () => {
    const picked = await platform?.selectDirectory();
    if (picked) await save(picked);
  }, [platform, save]);

  return (
    <div className="space-y-4">
      <p className="text-ui-sm text-foreground-subtle">
        {intl.formatMessage({ id: "settings.vault.description" })}
      </p>

      <SettingsGroupCard>
        <SettingsRow
          label="保险箱位置"
          description="由 Bridge 统一托管；凭据按「设备 / 项目 / 会话 / 未归属」分区存放。"
          control={
            <span className="break-all font-mono text-ui-sm text-foreground-subtle">
              {summary?.root ?? "…"}
            </span>
          }
          controlLayout="wide"
        />
        <SettingsRow
          label="条目数量"
          description="当前库内登记的文件与凭据总数。"
          control={<span className="tabular-nums text-ui-sm">{summary?.counts.total ?? 0}</span>}
        />
        <SettingsRow
          label="备份目录"
          description="只决定「导出」写到哪里，不是保险箱根；改它不会移动任何数据。"
          control={
            <div className="flex items-center gap-2">
              <span className="max-w-[22rem] break-all font-mono text-ui-sm text-foreground-subtle">
                {settings.backupDir || "（未设置）"}
              </span>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void choose()}>
                <FolderOpen className="size-3.5" />
                选择
              </Button>
              {settings.backupDir ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void window.rexyn?.revealPath?.(settings.backupDir)}
                  >
                    打开
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void save("")}>
                    清除
                  </Button>
                </>
              ) : null}
            </div>
          }
          controlLayout="wide"
        />
        <SettingsRow
          label="上次导出"
          description="导出成功后写在这里；备份产物在目标目录的 rexyn-vault-<时间戳>/ 下。"
          control={
            <span className="text-ui-sm text-foreground-subtle">
              {settings.lastExportAt ? new Date(settings.lastExportAt).toLocaleString("zh-CN", { hour12: false }) : "从未导出"}
            </span>
          }
        />
      </SettingsGroupCard>

      {loading ? (
        <p className="flex items-center gap-2 text-ui-sm text-foreground-subtle">
          <LoaderCircle className="size-3.5 animate-spin" />
          正在读取保险箱…
        </p>
      ) : null}
      {error ? <p className="text-ui-sm text-destructive">{error}</p> : null}
      {notice ? (
        <p className="flex items-center gap-1.5 text-ui-sm text-foreground-subtle">
          <ShieldCheck className="size-3.5 text-emerald-600" />
          {notice}
        </p>
      ) : null}
    </div>
  );
}
