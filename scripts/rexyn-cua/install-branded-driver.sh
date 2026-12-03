#!/usr/bin/env bash
# 把上游 cua-driver 安装为 RexynDesktop 的内置电脑控制引擎（RexynDesktopCU.app）。
#
# 为什么需要这个脚本：macOS 隐私面板对 ad-hoc 签名的 bundle 用「路径名」兜底显示，
# 所以 bundle 目录名必须是用户预期的品牌名；而驱动二进制把 `CuaDriverLocal` 这个
# 字符串编译进了路径判定（`bundle.rs` 的 LOCAL_APP_NAME / path_is_local /
# is_executable_inside_cuadriver_app）。
#
# 做法：等长字节替换。`CuaDriverLocal`（14 字节）→ `RexynDesktopCU`（14 字节），
# 不改变任何偏移或长度，因此不需要重新编译，也不会破坏 Mach-O 结构。
#
# 用法：
#   scripts/rexyn-cua/install-branded-driver.sh [版本号]
# 默认版本见 DEFAULT_VERSION。
set -euo pipefail

DEFAULT_VERSION="0.73.0"
VERSION="${1:-$DEFAULT_VERSION}"

APP_NAME="RexynDesktopCU"
# 必须与二进制内被替换后的常量等长（14 字符），否则路径判定会失效。
BRAND_TOKEN="RexynDesktopCU"
UPSTREAM_TOKEN="CuaDriverLocal"

# 引擎是 RexynDesktop 的私有组件，装到仓库内供打包复制；
# 不能放 /Applications——Launchpad 会把所有 .app 列出来，用户会看到一个不该打开的图标。
APP_PATH="$(cd "$(dirname "$0")/../.." && pwd)/packages/desktop/resources/rexyn-cua/${APP_NAME}.app"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rexyn-cua-install.XXXXXX")"
ARCHIVE="${WORK_DIR}/driver.tar.gz"
URL="https://github.com/trycua/cua/releases/download/cua-driver-rs-v${VERSION}/cua-driver-rs-${VERSION}-darwin-universal.tar.gz"

cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup EXIT

echo "==> 下载 cua-driver ${VERSION}"
curl -fL --retry 3 --max-time 300 -o "$ARCHIVE" "$URL"

echo "==> 解压"
tar -xzf "$ARCHIVE" -C "$WORK_DIR"
SRC_APP="$(find "$WORK_DIR" -maxdepth 2 -name 'CuaDriver.app' -type d | head -1)"
if [ -z "$SRC_APP" ]; then
  echo "未找到 CuaDriver.app" >&2
  exit 1
fi

echo "==> 复制到暂存目录"
STAGE="${WORK_DIR}/${APP_NAME}.app"
ditto "$SRC_APP" "$STAGE"

echo "==> 等长替换品牌字符串"
python3 - "$STAGE" "$UPSTREAM_TOKEN" "$BRAND_TOKEN" <<'PY'
import sys
from pathlib import Path

stage, old_s, new_s = sys.argv[1], sys.argv[2], sys.argv[3]
old, new = old_s.encode(), new_s.encode()
if len(old) != len(new):
    raise SystemExit(f"品牌名必须等长：{old_s}={len(old)} vs {new_s}={len(new)}")

total = 0
for name in ("cua-driver", "cua-driver-local"):
    bin_path = Path(stage) / "Contents" / "MacOS" / name
    if not bin_path.exists():
        continue
    data = bin_path.read_bytes()
    count = data.count(old)
    if count:
        bin_path.write_bytes(data.replace(old, new))
        total += count
    print(f"  {name}: {count} 处")
if total == 0:
    raise SystemExit("未找到需要替换的品牌字符串，版本可能已变更")
PY

echo "==> 统一可执行名（驱动把 cua-driver-local 作为 local 身份标识）"
MACOS_DIR="${STAGE}/Contents/MacOS"
if [ -f "${MACOS_DIR}/cua-driver" ] && [ ! -f "${MACOS_DIR}/cua-driver-local" ]; then
  mv "${MACOS_DIR}/cua-driver" "${MACOS_DIR}/cua-driver-local"
fi

echo "==> 写品牌化 Info.plist"
PB=/usr/libexec/PlistBuddy
Plist="${STAGE}/Contents/Info.plist"
$PB -c "Set :CFBundleName ${APP_NAME}" "$Plist"
$PB -c "Set :CFBundleDisplayName ${APP_NAME}" "$Plist"
$PB -c "Set :CFBundleExecutable cua-driver-local" "$Plist"
# bundle id 保持不变：它是驱动内部状态目录 / socket 的命名依据。
$PB -c "Set :CFBundleIdentifier com.trycua.driver.local" "$Plist"
$PB -c "Set :CFBundleIconFile icon.icns" "$Plist"
$PB -c "Delete :CFBundleIconName" "$Plist" 2>/dev/null || true
$PB -c "Set :NSAppleEventsUsageDescription RexynDesktop uses Automation only when an action needs to talk to another app." "$Plist" 2>/dev/null || true
$PB -c "Set :NSScreenCaptureUsageDescription RexynDesktop captures the screen so it can recognise the interface you asked it to operate." "$Plist" 2>/dev/null || true
rm -f "${STAGE}/Contents/embedded.provisionprofile"

echo "==> 换 Rexyn 图标"
ICON_SRC="$(cd "$(dirname "$0")/../.." && pwd)/packages/desktop/build/icon.icns"
if [ -f "$ICON_SRC" ]; then
  cp "$ICON_SRC" "${STAGE}/Contents/Resources/icon.icns"
  rm -f "${STAGE}/Contents/Resources/AppIcon.icns"
fi

echo "==> ad-hoc 签名"
codesign --deep --force --sign - "$STAGE"
codesign --verify --deep --strict "$STAGE"

echo "==> 安装到 ${APP_PATH}"
if [ -d "$APP_PATH" ]; then
  mv "$APP_PATH" "${APP_PATH}.previous"
fi
ditto "$STAGE" "$APP_PATH"

echo "==> 完成"
echo "    ${APP_PATH}"
echo "    打包时由 afterPack:copyRexynCuaEngine 复制到 RexynDesktop.app/Contents/Frameworks。"
