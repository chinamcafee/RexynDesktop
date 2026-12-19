import type { BrowserViewScreenshotSurfacePreparePayload } from "@zcode/shared";
import type { CSSProperties } from "react";
import { UnifiedBrowserView } from "@/browser-use/UnifiedBrowserView.js";
import { cn } from "@/components/lib/utils.js";
import { TabsContent } from "@/components/ui/tabs.js";
import type { BrowserSidePaneMetadata, BrowserUseSidePaneTab } from "@/lib/workspaceSidePane.js";

export interface BrowserUseSidePaneContentProps {
  tab: BrowserUseSidePaneTab;
  onOpenPermissionSettings?: (origin: string) => void;
  isPanelVisible: boolean;
  isSelected: boolean;
  isCurrentTask: boolean;
  screenshotSurfaceRequest: BrowserViewScreenshotSurfacePreparePayload | null;
  initialUrl?: string;
  automaticRestoreUrl?: string;
  workspacePath: string;
  workspaceIdentity?: string;
  residencyGeneration?: number;
  onUrlChange(url: string): void;
  onPageMetadataChange(metadata: BrowserSidePaneMetadata): void;
}

/** browser-use 专用 TabsContent：非活动 tab 仅在截图准备期间保留真实合成布局。 */
export function BrowserUseSidePaneContent({
  tab,
  onOpenPermissionSettings,
  isPanelVisible,
  isSelected,
  isCurrentTask,
  screenshotSurfaceRequest,
  initialUrl,
  automaticRestoreUrl,
  workspacePath,
  workspaceIdentity,
  residencyGeneration,
  onUrlChange,
  onPageMetadataChange,
}: BrowserUseSidePaneContentProps): React.JSX.Element {
  // 截图 surface 的重排（fixed 到窗口左上角、近透明 opacity）只用于当前不可见的
  // tab：收起的 ResizablePanel 宽度为 0 或非活动 tab display:none 时，Electron guest
  // 没有可用 compositor surface。可见且选中的 tab 已经在正常布局中持续渲染，
  // 若每次截图都把它挪走并压到 0.001 透明度，用户会看到明显黑屏闪烁。
  const captureInPlace = isPanelVisible && isSelected;
  const needsOffscreenSurface = Boolean(screenshotSurfaceRequest) && !captureInPlace;
  const screenshotSurfaceStyle: CSSProperties | undefined =
    screenshotSurfaceRequest && needsOffscreenSurface
      ? {
          position: "fixed",
          left: 0,
          top: 0,
          // 固定层超过窗口时，Fit 误以为 viewport 能完整显示；Windows 高 DPI
          // 的 Chromium 会裁剪超出可见范围的 guest raster，native 截图归一后横向拉伸。
          // 以宿主窗口为上限，让 Fit 按真实可见画布缩放，保持逻辑 viewport 与用户偏好。
          width: `${screenshotSurfaceRequest.viewport.width}px`,
          height: `${screenshotSurfaceRequest.viewport.height + 48}px`,
          maxWidth: screenshotSurfaceRequest.surfaceScaleMode === "unscaled" ? undefined : "100vw",
          maxHeight: screenshotSurfaceRequest.surfaceScaleMode === "unscaled" ? undefined : "100vh",
          pointerEvents: "none",
          // opacity=0 会让 Chromium 丢弃 guest layer；0.001 保留 compositor surface，视觉上不可见。
          opacity: 0.001,
        }
      : undefined;

  return (
    <TabsContent
      value={tab.id}
      forceMount
      aria-hidden={!isSelected}
      inert={!isSelected ? true : undefined}
      data-browser-use-tab-id={tab.tabId}
      data-browser-screenshot-surface-state={needsOffscreenSurface ? "preparing" : undefined}
      className={cn(
        "h-full min-h-0 bg-background",
        isSelected
          ? "relative z-10 flex"
          : screenshotSurfaceRequest
            ? "pointer-events-none fixed z-0 flex overflow-hidden"
            : "hidden",
      )}
      style={screenshotSurfaceStyle}
    >
      <UnifiedBrowserView
        browserKey={tab.tabId}
        onOpenPermissionSettings={onOpenPermissionSettings}
        isResidencyRestore={tab.residency === "restoring"}
        isVisible={isPanelVisible && isSelected}
        isSelected={isSelected}
        isCurrentTask={isCurrentTask}
        screenshotSurfaceRequest={screenshotSurfaceRequest}
        screenshotSurfaceInPlace={captureInPlace}
        initialUrl={initialUrl}
        automaticRestoreUrl={automaticRestoreUrl}
        faviconUrl={tab.faviconUrl}
        workspacePath={workspacePath}
        workspaceIdentity={workspaceIdentity}
        workspaceKey={tab.workspaceKey ?? (workspaceIdentity?.trim() || workspacePath)}
        remoteSessionId={tab.remoteSessionId ?? undefined}
        sessionId={tab.sessionId}
        residencyGeneration={tab.residencyGeneration ?? residencyGeneration}
        browserUseOperationUntil={tab.browserUseOperationUntil}
        browserResizeBaselineVersion={tab.browserUseResizeBaselineVersion}
        onUrlChange={onUrlChange}
        onPageMetadataChange={onPageMetadataChange}
      />
    </TabsContent>
  );
}
