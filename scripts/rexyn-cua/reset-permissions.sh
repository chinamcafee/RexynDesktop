#!/usr/bin/env bash
# 重置 RexynDesktop 电脑控制的授权，用于重新走一遍「首次授权」引导。
#
# 只动 RexynDesktop 自己的记录，**不会**影响 WorkBuddy 等其他应用。
# 前提：RexynDesktop 是作为独立应用运行的（`/Applications/RexynDesktop.app`，
# bundle id `com.rexynops.desktop`）。
#
# 为什么 dev 版不适用：dev 版由 WorkBuddy 的 shell 拉起，TCC 责任链归属 WorkBuddy，
# 它自己根本没有独立记录，重置这里也改变不了它的显示状态。要测授权请用打包版。
#
# 用法：
#   scripts/rexyn-cua/reset-permissions.sh              # 重置 RexynDesktop 相关
#   scripts/rexyn-cua/reset-permissions.sh <bundle-id>  # 只重置指定 client
set -uo pipefail

DEFAULT_CLIENTS=(
  "com.rexynops.desktop"                # 正式版
  "com.rexynops.desktop.preview"        # Preview 渠道
  "com.trycua.driver.local"             # 历史引擎记录（旧品牌包留下）
  "com.rexynops.desktop.cua"            # 早期实验记录
)

clients=("$@")
if [ ${#clients[@]} -eq 0 ]; then
  clients=("${DEFAULT_CLIENTS[@]}")
fi

echo "==> 重置 RexynDesktop 的授权（不影响 WorkBuddy）"
for client in "${clients[@]}"; do
  for service in Accessibility ScreenCapture; do
    if tccutil reset "$service" "$client" >/dev/null 2>&1; then
      echo "  reset  $service  $client"
    else
      echo "  skip   $service  $client  (无记录或无权限)"
    fi
  done
done

echo
echo "==> 下一步"
echo "  1. 完全退出 RexynDesktop（不是关窗口，要退出进程）"
echo "  2. 从「应用程序」重新打开 /Applications/RexynDesktop.app"
echo "  3. 右下角会出现「电脑控制还没有系统权限」，点「去授权」"
echo "  4. 系统会提示为 RexynDesktop 授权；授权后它以自己的名字出现在"
echo "     系统设置 → 隐私与安全性 → 辅助功能 / 屏幕录制"
echo
echo "提示：如果 tccutil 报 Operation not permitted，请在「终端」里直接运行本脚本，"
echo "      或在系统设置里手动关闭对应开关。"
