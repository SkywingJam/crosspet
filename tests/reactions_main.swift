// 摸头 / 戳 / 点开消息的反馈记录（app/mac/Reactions.swift）：认哪些动作、客户端名、记成什么样、超过 200 行截回 100 行
// （记不记、记到哪在页面，message_event.test.js、message_page_test.cjs 测）。
// tests/reactions_mac.sh 把它和 Reactions.swift 一起编（顶层代码要在叫 main.swift 的文件里）
import Foundation

var failures: [String] = []
func check(_ ok: Bool, _ what: String) { if !ok { failures.append(what) } }

// 认的动作：摸头、戳、点开外部消息（read）；别的（拖、甩……）外壳不写
check(Reactions.actions == ["pat", "poke", "read"], "actions: \(Reactions.actions.sorted())")

// 客户端名：能当文件名开头的才认
check(Reactions.validClient("myapp") == "myapp", "plain client")
check(Reactions.validClient("../x") == nil && Reactions.validClient("..") == nil && Reactions.validClient("") == nil && Reactions.validClient(nil) == nil, "paths and empty are refused")
check(Reactions.validClient(String(repeating: "x", count: 65)) == nil, "too long")

// 写一行：字段齐全，追加
let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("reactions-test-\(UUID().uuidString)/state")
defer { try? FileManager.default.removeItem(at: dir.deletingLastPathComponent()) }
let url = Reactions.fileURL(dir: dir, client: "demo")
check(url.lastPathComponent == "demo-reactions.jsonl", "file name: \(url.lastPathComponent)")
Reactions.append(dir: dir, client: "demo", character: "aria", action: "pat", messageId: "12", ts: 1765000000.25)
Reactions.append(dir: dir, client: "demo", character: "aria", action: "poke", messageId: "", ts: 1765000001.5)
Reactions.append(dir: dir, client: "demo", character: "aria", action: "read", messageId: "m7", ts: 1765000002.75)
let lines = (try? String(contentsOf: url, encoding: .utf8))?.split(separator: "\n").map(String.init) ?? []
check(lines.count == 3, "three lines: \(lines)")
if lines.count == 3 {
    let a = try! JSONSerialization.jsonObject(with: Data(lines[0].utf8)) as! [String: Any]
    check(a["ts"] as? Double == 1765000000.25, "ts with fraction: \(a)")
    check(a["character"] as? String == "aria" && a["action"] as? String == "pat" && a["message_id"] as? String == "12", "row 1: \(a)")
    check(Set(a.keys) == ["ts", "character", "action", "message_id"], "only these fields: \(a.keys)")
    let b = try! JSONSerialization.jsonObject(with: Data(lines[1].utf8)) as! [String: Any]
    check(b["action"] as? String == "poke" && b["message_id"] as? String == "", "row 2 (no id): \(b)")
    let c = try! JSONSerialization.jsonObject(with: Data(lines[2].utf8)) as! [String: Any]
    check(c["action"] as? String == "read" && c["message_id"] as? String == "m7" && c["character"] as? String == "aria", "row 3 (read): \(c)")
}
check(Reactions.append(dir: dir, client: "../x", character: "aria", action: "pat", messageId: "1") == nil, "client with a slash is refused")

// 截断：到 200 行不动，第 201 行时截回最近 100 行
for i in 4...200 { Reactions.append(dir: dir, client: "demo", character: "aria", action: "pat", messageId: "m\(i)", ts: Double(i)) }
let at200 = (try? String(contentsOf: url, encoding: .utf8))?.split(separator: "\n") ?? []
check(at200.count == 200, "200 lines kept as is: \(at200.count)")
Reactions.append(dir: dir, client: "demo", character: "aria", action: "pat", messageId: "m201", ts: 201)
let trimmed = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
let rows = trimmed.split(separator: "\n")
check(rows.count == 100, "trimmed to 100: \(rows.count)")
check(rows.first?.contains("\"m102\"") == true && rows.last?.contains("\"m201\"") == true, "kept the latest 100: \(rows.first ?? "") … \(rows.last ?? "")")
check(trimmed.hasSuffix("\n"), "ends with a newline")
// 改名写的：目录里没有留下临时文件
let leftovers = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
check(leftovers == ["demo-reactions.jsonl"], "no temp files left: \(leftovers)")

print(failures.isEmpty ? "reactions: all passed" : "reactions: \(failures.count) failed\n" + failures.joined(separator: "\n"))
exit(failures.isEmpty ? 0 : 1)
