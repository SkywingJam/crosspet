#!/bin/bash
# 外部消息的追加文件 <角色>@<客户端>-messages.jsonl 怎么读（macOS 外壳 MessageRows.swift）：哪些行算、按顺序、交过的不再交
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp tests/message_rows_main.swift "$TMP/main.swift"   # 顶层代码要在叫 main.swift 的文件里
swiftc app/mac/MessageRows.swift "$TMP/main.swift" -o "$TMP/message_rows"
"$TMP/message_rows"
