import Foundation

/// 外部消息的追加文件 <角色>@<客户端>-messages.jsonl（格式见 docs/架构.md「外部消息」）：一行一条
/// {"pose", "event": "Message", "line", "ts", "client", "id"}，新的加在末尾，发的一方只留最近 50 行（先写临时文件再改名整体替换）。
/// 文件一变，外壳把还没交过的行按顺序交给主桌宠页面 playMessage。去重以页面的 seen 名单为准（message-event.js 的 SEEN_KEEP，
/// 重启后也记着）；这里另记着这个文件上次交过哪些 id，免得文件每变一次就把 50 行全交一遍，把「收过了」「过期了」记满桌宠处理记录。
/// 不依赖 App，tests/message_rows_mac.sh 单独编它来测
enum MessageRows {
    struct Row {
        let id: String
        let text: String              // 这一行原样（交给页面：能解析成 JSON 对象的一行也是合法的 JS 表达式）
        let object: [String: Any]
    }

    /// 解析整份文件：每行一个 JSON 对象，event 是 "Message"、带非空 id 的才算——没有 id 就没法去重，文件每变一次都会再进队一遍，所以不收。
    /// 空行、坏行（比如发的一方写了一半）跳过；同一个 id 出现两次只留第一行
    static func parse(_ text: String) -> [Row] {
        var out: [Row] = [], ids = Set<String>()
        for line in text.split(whereSeparator: \.isNewline) {
            let s = line.trimmingCharacters(in: .whitespaces)
            guard !s.isEmpty, let data = s.data(using: .utf8),
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  obj["event"] as? String == "Message" else { continue }
            let id: String
            if let v = obj["id"] as? String { id = v } else if let v = obj["id"] as? NSNumber { id = v.stringValue } else { continue }
            guard !id.isEmpty, !ids.contains(id) else { continue }
            ids.insert(id)
            out.append(Row(id: id, text: s, object: obj))
        }
        return out
    }

    /// 这次要交的行（按文件里的顺序）：handed 是上次交过的 id。
    /// 新的 handed 就是文件里现在的这些 id：被截掉的旧行跟着忘掉，记着的不会比文件多
    static func fresh(_ rows: [Row], handed: Set<String>) -> (rows: [Row], handed: Set<String>) {
        (rows.filter { !handed.contains($0.id) }, Set(rows.map(\.id)))
    }
}
