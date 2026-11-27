import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Cloud, LoaderCircle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";
import { bridge, errorText } from "@/rexyn/bridge.js";

interface CloudVendorSummary {
  vendor_id: string;
  display_name: string;
  status: string;
  api: string;
  console: string;
}

export function CloudCredentialsSection() {
  const { intl } = useZCodeIntl();
  const [vendors, setVendors] = useState<CloudVendorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmVendor, setConfirmVendor] = useState<CloudVendorSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await bridge<{ vendors?: CloudVendorSummary[] }>("/api/cloud/vendors");
      setVendors(payload.vendors ?? []);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const clearCredential = useCallback(async () => {
    if (!confirmVendor) return;
    const vendor = confirmVendor;
    setClearing(true);
    setError("");
    try {
      await bridge(
        `/api/cloud/credentials?vendor_id=${encodeURIComponent(vendor.vendor_id)}`,
        "DELETE",
      );
      setNotice(
        intl.formatMessage(
          { id: "settings.cloudCredentials.cleared" },
          { vendor: vendor.display_name },
        ),
      );
      setConfirmVendor(null);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setClearing(false);
    }
  }, [confirmVendor, intl, load]);

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <div className="text-ui-base font-medium text-foreground-subtle">
          {intl.formatMessage({ id: "settings.cloudCredentials.section" })}
        </div>
        <p className="text-ui-base leading-6 text-foreground-subtle">
          {intl.formatMessage({ id: "settings.cloudCredentials.description" })}
        </p>
        {error ? <div className="text-ui-base text-destructive">{error}</div> : null}
        {notice ? (
          <div className="flex items-center gap-2 text-ui-base text-foreground">
            <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
            {notice}
          </div>
        ) : null}
        <SettingsGroupCard>
          {loading ? (
            <div className="flex items-center gap-2 px-4 py-4 text-ui-base text-foreground-subtle">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              {intl.formatMessage({ id: "settings.cloudCredentials.loading" })}
            </div>
          ) : vendors.length === 0 ? (
            <div className="px-4 py-4 text-ui-base text-foreground-subtle">
              {intl.formatMessage({ id: "settings.cloudCredentials.empty" })}
            </div>
          ) : (
            vendors.map((vendor) => (
              <SettingsRow
                key={vendor.vendor_id}
                label={
                  <span className="flex items-center gap-2">
                    <Cloud className="size-4" aria-hidden="true" />
                    {vendor.display_name}
                  </span>
                }
                description={intl.formatMessage(
                  { id: "settings.cloudCredentials.vendorState" },
                  { api: vendor.api, console: vendor.console },
                )}
                control={
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => setConfirmVendor(vendor)}
                  >
                    {intl.formatMessage({ id: "settings.cloudCredentials.clear" })}
                  </Button>
                }
              />
            ))
          )}
        </SettingsGroupCard>
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={() => void load()}>
            {intl.formatMessage({ id: "settings.cloudCredentials.refresh" })}
          </Button>
        </div>
      </section>

      {confirmVendor ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !clearing) setConfirmVendor(null);
          }}
        >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {intl.formatMessage({ id: "settings.cloudCredentials.confirm.title" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {intl.formatMessage(
                { id: "settings.cloudCredentials.confirm.description" },
                { vendor: confirmVendor?.display_name ?? "" },
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearing}>
              {intl.formatMessage({ id: "common.cancel" })}
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={clearing}
              onClick={() => void clearCredential()}
            >
              {clearing ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : null}
              {intl.formatMessage({ id: "settings.cloudCredentials.confirm.action" })}
            </Button>
          </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  );
}
