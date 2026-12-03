#!/usr/bin/env bash
#
# 本机自签名代码签名证书（仅用于本机开发打包，不用于分发）。
#
# 为什么需要它：
#   本地构建没有 Developer ID，electron-builder 会跳过签名，或只能 ad-hoc 签名。
#   ad-hoc 签名的「指定需求」是 cdhash —— 每次重新打包 cdhash 都变，macOS 就认为
#   是另一个程序，已经授予的辅助功能 / 屏幕录制全部失效，且列表里还残留「已开」的
#   假记录，非常容易误判。
#   换成固定证书后，指定需求变成 identifier + 证书根哈希，重新打包不再影响授权。
#
# 幂等：证书已存在时直接返回。
#
set -euo pipefail

IDENTITY="Rexyn Local Development"
KEYCHAIN="$HOME/Library/Keychains/rexyn-signing.keychain-db"
KEYCHAIN_PASSWORD="rexynbuild"

if security find-identity -p codesigning "$KEYCHAIN" 2>/dev/null | grep -q "$IDENTITY"; then
  echo "==> 签名证书已存在：$IDENTITY"
else
  echo "==> 生成自签名证书：$IDENTITY"
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT

  openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
    -keyout "$WORK/rexyn.key" -out "$WORK/rexyn.crt" \
    -subj "/CN=$IDENTITY/O=RexynOps/C=CN" \
    -addext "basicConstraints=critical,CA:false" \
    -addext "keyUsage=critical,digitalSignature" \
    -addext "extendedKeyUsage=critical,codeSigning" >/dev/null 2>&1

  openssl pkcs12 -export -out "$WORK/rexyn.p12" \
    -inkey "$WORK/rexyn.key" -in "$WORK/rexyn.crt" \
    -name "$IDENTITY" -passout "pass:$KEYCHAIN_PASSWORD" >/dev/null 2>&1

  rm -f "$KEYCHAIN"
  security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  # 不自动锁定：否则每次构建都要人工解锁（或弹密码框）。
  security set-keychain-settings "$KEYCHAIN"
  security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security import "$WORK/rexyn.p12" -k "$KEYCHAIN" -P "$KEYCHAIN_PASSWORD" \
    -T /usr/bin/codesign -T /usr/bin/security >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: \
    -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
  echo "==> 已导入钥匙串：$KEYCHAIN"
fi

# codesign 通过用户的钥匙串搜索列表查找身份，必须显式加入。
if ! security list-keychains -d user | grep -q "rexyn-signing.keychain-db"; then
  security list-keychains -d user -s \
    "$(security default-keychain -d user | tr -d ' "')" "$KEYCHAIN"
  echo "==> 已加入钥匙串搜索列表"
fi

security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN" 2>/dev/null || true
echo "==> 完成，打包时会自动使用该身份签名"
