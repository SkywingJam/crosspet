#!/bin/bash
# 摸头 / 戳的反馈记录（macOS 外壳 Reactions.swift）：记不记、记到哪、格式、截断
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp tests/reactions_main.swift "$TMP/main.swift"   # 顶层代码要在叫 main.swift 的文件里
swiftc app/mac/Reactions.swift "$TMP/main.swift" -o "$TMP/reactions"
"$TMP/reactions"
