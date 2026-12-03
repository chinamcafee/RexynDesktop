/*
 * 屏幕录制授权请求（RexynDesktop 专用）。
 *
 * macOS 没有「请求屏幕录制权限」的 JS API：Electron 的 desktopCapturer.getSources
 * 只枚举源，不会把 app 登记进「隐私与安全性 → 录屏与系统录音」列表。
 * CGRequestScreenCaptureAccess() 是系统提供的唯一入口：调用后 macOS 会把
 * 责任进程（= 启动它的 RexynDesktop）写入 TCC 列表并弹出授权引导。
 *
 * 退出码：0 = 已授权，1 = 未授权（系统已登记并展示引导）。
 */
#include <CoreGraphics/CoreGraphics.h>

int main(void) {
  return CGRequestScreenCaptureAccess() ? 0 : 1;
}
