// 外部消息的追加文件（app/mac/MessageRows.swift）：一行一条，event 是 "Message"、带 id 的才算；文件变了只交还没交过的行，
// 被截掉的旧行跟着忘掉（收不收、去重以页面的 seen 为准，message_event.test.js、message_page_test.cjs 测）。
// tests/message_rows_mac.sh 把它和 MessageRows.swift 一起编
import Foundation

var failures: [String] = []
func check(_ ok: Bool, _ what: String) { if !ok { failures.append(what) } }
func line(_ id: Any?, _ text: String = "想你了", event: String = "Message") -> String {
    var o: [String: Any] = ["pose": "shy", "event": event, "line": text, "ts": 1765000000.5, "client": "myapp"]
    if let id { o["id"] = id }
    return String(data: try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), encoding: .utf8)!
}

// 哪些行算：Message、带非空 id；空行、坏行（写了一半）、别的事件、没 id 的跳过；同一个 id 只留第一行；顺序照文件
let text = [line("a1"), "", "{\"pose\": \"shy\", \"event\": \"Mess", line("x", event: "PreToolUse"), line(nil), line(""),
            line("a2", "第二条"), line("a1", "重复的"), line(7), "  " + line("a3") + "  "].joined(separator: "\n") + "\n"
let rows = MessageRows.parse(text)
check(rows.map(\.id) == ["a1", "a2", "7", "a3"], "ids: \(rows.map(\.id))")
check(rows.first?.object["line"] as? String == "想你了", "first a1 kept: \(rows.first?.object ?? [:])")
check(rows.allSatisfy { (try? JSONSerialization.jsonObject(with: Data($0.text.utf8))) is [String: Any] }, "text is the JSON line")
check(rows.last?.text.hasPrefix("{") == true && rows.last?.text.hasSuffix("}") == true, "trimmed: \(rows.last?.text ?? "")")
check(MessageRows.parse("").isEmpty && MessageRows.parse("\n\n").isEmpty, "empty file")
// Windows 换行也认
check(MessageRows.parse(line("w1") + "\r\n" + line("w2") + "\r\n").map(\.id) == ["w1", "w2"], "CRLF")

// 交过的不再交：第一次（启动时）整份都交，之后只交新加的
var handed = Set<String>()
var r = MessageRows.fresh(MessageRows.parse([line("m1"), line("m2")].joined(separator: "\n")), handed: handed)
check(r.rows.map(\.id) == ["m1", "m2"], "first read hands everything: \(r.rows.map(\.id))"); handed = r.handed
r = MessageRows.fresh(MessageRows.parse([line("m1"), line("m2"), line("m3")].joined(separator: "\n")), handed: handed)
check(r.rows.map(\.id) == ["m3"], "only the new line: \(r.rows.map(\.id))"); handed = r.handed
r = MessageRows.fresh(MessageRows.parse([line("m1"), line("m2"), line("m3")].joined(separator: "\n")), handed: handed)
check(r.rows.isEmpty, "unchanged content hands nothing: \(r.rows.map(\.id))")
// 发的一方截掉了最早的行：记着的跟着少，不会越记越多
r = MessageRows.fresh(MessageRows.parse([line("m3"), line("m4")].joined(separator: "\n")), handed: handed)
check(r.rows.map(\.id) == ["m4"] && r.handed == ["m3", "m4"], "trimmed: \(r.rows.map(\.id)) \(r.handed)")
// 50 行的文件、一次加一行：每次只交 1 行，记着的始终是 50 个
var file = (1...50).map { line("n\($0)") }
handed = MessageRows.fresh(MessageRows.parse(file.joined(separator: "\n")), handed: []).handed
for i in 51...60 {
    file = Array((file + [line("n\(i)")]).suffix(50))
    r = MessageRows.fresh(MessageRows.parse(file.joined(separator: "\n")), handed: handed)
    check(r.rows.map(\.id) == ["n\(i)"] && r.handed.count == 50, "append \(i): \(r.rows.map(\.id)) \(r.handed.count)")
    handed = r.handed
}

print(failures.isEmpty ? "message rows: all passed" : "message rows: \(failures.count) failed\n" + failures.joined(separator: "\n"))
exit(failures.isEmpty ? 0 : 1)
