// 摸头 / 戳的反馈记录（app/mac/Reactions.swift）：记不记、记到哪、记成什么样、超过 200 行截回 100 行。
// tests/reactions_mac.sh 把它和 Reactions.swift 一起编（顶层代码要在叫 main.swift 的文件里）
import Foundation

var failures: [String] = []
func check(_ ok: Bool, _ what: String) { if !ok { failures.append(what) } }

// 记不记、记到哪（target）
func t(_ action: String = "pat", _ character: String = "aria", main: Bool = true, reportTo: String? = nil,
       guest: String? = nil, from: (client: String, id: String)? = nil) -> String {
    guard let r = Reactions.target(action: action, character: character, isMain: main, reportTo: reportTo, guest: guest, from: from) else { return "-" }
    return "\(r.client)|\(r.messageId)"
}
let msg = (client: "demo", id: "12")
// 没写 reportTo：只在她是消息换来的主桌宠时记，记到那条消息的客户端
check(t(guest: "aria", from: msg) == "demo|12", "pat on the message guest: \(t(guest: "aria", from: msg))")
check(t("poke", guest: "aria", from: msg) == "demo|12", "poke on the message guest")
check(t(guest: nil, from: msg) == "-", "switched away / switched in by hand: not recorded")
check(t(guest: "bea", from: msg) == "-", "the guest is someone else")
check(t(main: false, guest: "aria", from: msg) == "-", "a companion of the same character is not the message guest")
check(t("drag", guest: "aria", from: msg) == "-", "other interactions are not recorded")
check(t(guest: "aria", from: nil) == "-", "no message source")
// 写了 reportTo：不管怎么出现的都记到它；消息 id 只在她是消息换来的主桌宠时填
check(t(reportTo: "demo2") == "demo2|", "reportTo, switched in by hand: \(t(reportTo: "demo2"))")
check(t(main: false, reportTo: "demo2") == "demo2|", "reportTo, companion")
check(t(reportTo: "demo2", guest: "aria", from: msg) == "demo2|12", "reportTo and the message guest: the message id goes along")
check(t(main: false, reportTo: "demo2", guest: "aria", from: msg) == "demo2|", "reportTo, companion while the main one is the guest")
check(t("poke", "bea", reportTo: "demo2", guest: "aria", from: msg) == "demo2|", "reportTo, another character than the guest")
check(t("drag", reportTo: "demo2") == "-", "reportTo: other interactions still not recorded")
check(t(reportTo: "", guest: "aria", from: msg) == "demo|12", "empty reportTo counts as not written")
check(t(reportTo: "../x") == "-" && t(reportTo: "..") == "-", "reportTo with a path is refused")
check(Reactions.validClient("regeneration") == "regeneration" && Reactions.validClient(String(repeating: "x", count: 65)) == nil, "validClient")

// id：字符串照抄，数字转字符串，没有就是空串
check(Reactions.messageId("12") == "12", "string id")
check(Reactions.messageId(NSNumber(value: 12)) == "12", "int id: \(Reactions.messageId(NSNumber(value: 12)))")
check(Reactions.messageId(NSNumber(value: 1.5)) == "1.5", "float id")
check(Reactions.messageId(nil) == "", "missing id")
check(Reactions.messageId(NSNumber(value: true)) == "", "bool id")
// JSON 里来的数字
let parsed = try! JSONSerialization.jsonObject(with: Data(#"{"id": 42}"#.utf8)) as! [String: Any]
check(Reactions.messageId(parsed["id"]) == "42", "json int id: \(Reactions.messageId(parsed["id"]))")

// 写一行：字段齐全，追加
let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("reactions-test-\(UUID().uuidString)/state")
defer { try? FileManager.default.removeItem(at: dir.deletingLastPathComponent()) }
let url = Reactions.fileURL(dir: dir, client: "demo")
check(url.lastPathComponent == "demo-reactions.jsonl", "file name: \(url.lastPathComponent)")
Reactions.append(dir: dir, client: "demo", character: "aria", action: "pat", messageId: "12", ts: 1765000000.25)
Reactions.append(dir: dir, client: "demo", character: "aria", action: "poke", messageId: "", ts: 1765000001.5)
let lines = (try? String(contentsOf: url, encoding: .utf8))?.split(separator: "\n").map(String.init) ?? []
check(lines.count == 2, "two lines: \(lines)")
if lines.count == 2 {
    let a = try! JSONSerialization.jsonObject(with: Data(lines[0].utf8)) as! [String: Any]
    check(a["ts"] as? Double == 1765000000.25, "ts with fraction: \(a)")
    check(a["character"] as? String == "aria" && a["action"] as? String == "pat" && a["message_id"] as? String == "12", "row 1: \(a)")
    check(Set(a.keys) == ["ts", "character", "action", "message_id"], "only these fields: \(a.keys)")
    let b = try! JSONSerialization.jsonObject(with: Data(lines[1].utf8)) as! [String: Any]
    check(b["action"] as? String == "poke" && b["message_id"] as? String == "", "row 2 (no id): \(b)")
}
check(Reactions.append(dir: dir, client: "../x", character: "aria", action: "pat", messageId: "1") == nil, "client with a slash is refused")

// 截断：到 200 行不动，第 201 行时截回最近 100 行
for i in 3...200 { Reactions.append(dir: dir, client: "demo", character: "aria", action: "pat", messageId: "m\(i)", ts: Double(i)) }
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
