#!/usr/bin/env bash
# 重置电脑控制授权，用于重新走一遍「首次授权」引导。
#
# 为什么 dev 环境要连 WorkBuddy 一起重置：
#   dev 版由 WorkBuddy 的 shell 拉起，TCC 责任链归属 WorkBuddy
#   （`responsible_bundle_id = com.tencent.workbuddy.mac`），
#   所以只要 WorkBuddy 还有授权，RexynDesktop 就永远显示「已授权」。
#   生产包（由 Finder 启动）责任链是 RexynDesktop 自己，只需重置它自己的记录。
#
# 用法：
#   scripts/rexyn-cua/reset-permissions.sh              # 重置默认集合
#   scripts/rexyn-cua/reset-permissions.sh <bundle-id>  # 只重置指定 client
set -uo pipefail

DEFAULT_CLIENTS=(
  "com.tencent.workbuddy.computeruse"   # dev 环境的辅助功能来源
  "com.tencent.workbuddy.mac"           # dev 环境的屏幕录制来源
  "com.rexynops.desktop.development"    # RexynDesktop Dev 自身（若已独立授权）
  "com.rexynops.desktop"                # 生产包
  "com.trycua.driver.local"             # 历史引擎记录
  "com.rexynops.desktop.cua"            # 早期实验记录
)

clients=("$@")
if [ ${#clients[@]} -eq 0 ]; then
  clients=("${DEFAULT_CLIENTS[@]}")
fi

echo "==> 重置授权"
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
echo "  2. 重新启动，启动卡应显示「电脑控制还没有系统权限」"
echo "  3. 点「去授权」→ 系统会弹窗要求为 RexynDesktop 授权"
echo "     授权后它会以自己的名字出现在 系统设置 → 隐私与安全性 列表里"
echo
echo "注意：重置 WorkBuddy 的授权会同时关闭本机的截图与桌面自动化能力，"
echo "      测完请在系统设置里重新打开，否则 WorkBuddy 的电脑操作会失效。"
