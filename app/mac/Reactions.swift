import Foundation

/// 摸头 / 戳的反馈记录（格式见 docs/架构.md「外部消息」的「反馈记录」）：往状态目录的 <客户端>-reactions.jsonl 追加一行，
/// 别的程序自己来读。记不记、记到哪个客户端见 target。只追加，超过 200 行时截回最近 100 行。
/// 不依赖 App，tests/reactions_mac.sh 单独编它来测
enum Reactions {
    static let cap = 200, keep = 100
    static let actions: Set<String> = ["pat", "poke"]

    /// 客户端名能不能当文件名的开头：不空、不带路径分隔、不太长
    static func validClient(_ s: String?) -> String? {
        guard let s, !s.isEmpty, s.count <= 64, !s.contains("/"), !s.contains("\0"), s != ".", s != ".." else { return nil }
        return s
    }

    /// 这一下记不记、记到哪：返回 (客户端, 消息 id)，不记返回 nil。
    /// - character：被摸 / 被戳的那只的角色；isMain：她是主桌宠（额外那只是 false）
    /// - reportTo：她的 character.json 里写的 reportTo。写了：不管她是怎么出现的（消息换来的、手动换的、额外那只）都记到这个客户端
    /// - guest / from：主桌宠是外部消息换来的哪个角色、换来她的那条消息（客户端、id），之后因为别的原因换过角色就是 nil
    /// 没写 reportTo：只在她是消息换来的主桌宠时记，记到那条消息的客户端。消息 id 只在她是消息换来的主桌宠时填，别的时候是空串
    static func target(action: String, character: String, isMain: Bool, reportTo: String?,
                       guest: String?, from: (client: String, id: String)?) -> (client: String, messageId: String)? {
        guard actions.contains(action), !character.isEmpty else { return nil }
        let viaMessage = isMain && guest == character ? from : nil
        if let client = validClient(reportTo) { return (client, viaMessage?.id ?? "") }
        if let m = viaMessage, let client = validClient(m.client) { return (client, m.id) }
        return nil
    }

    /// 消息的 id 记成字符串：字符串照抄，数字转成字符串（整数不带小数点），别的、没有就是空串
    static func messageId(_ raw: Any?) -> String {
        if let s = raw as? String { return s }
        if let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() {
            let d = n.doubleValue
            return d == d.rounded() && abs(d) < 1e15 ? String(Int64(d)) : n.stringValue
        }
        return ""
    }

    static func fileURL(dir: URL, client: String) -> URL {
        dir.appendingPathComponent("\(client)-reactions.jsonl")
    }

    /// 追加一行 {"ts", "character", "action", "message_id"}；超过 cap 行时截回最近 keep 行（先写临时文件再改名）。
    /// 写不了就算了，不影响桌宠。返回写进去的那一行（测试用），没写成返回 nil
    @discardableResult
    static func append(dir: URL, client: String, character: String, action: String, messageId: String,
                       ts: Double = Date().timeIntervalSince1970) -> String? {
        guard validClient(client) != nil else { return nil }
        let row: [String: Any] = ["ts": ts, "character": character, "action": action, "message_id": messageId]
        guard let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8) else { return nil }
        let url = fileURL(dir: dir, client: client)
        let fm = FileManager.default
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        // 用会抛 Swift 错误的接口（同 Ledger）：老接口出错时抛 ObjC 异常，桌宠会闪退
        if let h = try? FileHandle(forWritingTo: url) {
            do { _ = try h.seekToEnd(); try h.write(contentsOf: Data((text + "\n").utf8)); try? h.close() }
            catch { try? h.close(); return nil }
        } else {
            guard (try? Data((text + "\n").utf8).write(to: url)) != nil else { return nil }
        }
        trim(url)
        return text
    }

    /// 超过 cap 行时只留最近 keep 行。atomically 就是先写同目录下的临时文件再改名，读的一方不会读到写了一半的文件
    static func trim(_ url: URL) {
        guard let all = try? String(contentsOf: url, encoding: .utf8) else { return }
        let rows = all.split(separator: "\n", omittingEmptySubsequences: true)
        guard rows.count > cap else { return }
        try? (rows.suffix(keep).joined(separator: "\n") + "\n").write(to: url, atomically: true, encoding: .utf8)
    }
}
