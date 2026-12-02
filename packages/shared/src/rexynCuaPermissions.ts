/**
 * Rexyn 电脑控制运行时（cua-driver）的 macOS 权限状态。
 *
 * 为什么单独一份：仓库里的 `@zcode/zcode-cua` 是开源占位包，Rexyn 的
 * Computer Use 实际由 `@rexynops/cua` + `vendor/cua-driver` 提供
 * （`REXYN_CUA_MODE=driver` 为默认）。两套运行时各有自己的 TCC 主体，
 * 不能把 zcode-cua Helper 的授权状态当成 cua-driver 的授权状态。
 *
 * 状态只来自 `cua-driver permissions status --json`：
 * - `available: false` 表示 driver 不可用/无法可靠读取，不能据此推断缺权；
 * - macOS 之外恒为 `available: false`（driver 只在 macOS 需要 TCC）。
 */
export interface RexynCuaPermissionStatus {
  /** driver 是否可执行且给出了可靠答案。 */
  available: boolean;
  /** 解析到的 driver 命令或路径，便于用户在终端复核。 */
  driver: string;
  /** Accessibility（AXIsProcessTrusted）。 */
  accessibility: boolean;
  /** Screen Recording（CGPreflightScreenCaptureAccess）。 */
  screenRecording: boolean;
  /** driver 自报的不可用原因（status=unknown / driver-missing / not-macos）。 */
  reason?: string;
  /** driver 给出的下一步（通常是安装或系统设置指引）。 */
  nextStep?: string;
}
