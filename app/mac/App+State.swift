import Carbon
import Cocoa
import ServiceManagement
import WebKit

extension App {
    // MARK: 状态与额度

    /// 读 /tmp/crosspet/<id>-state.json 和 <id>-quota.json，有变化就交给画面。
    func pollStates() {
        guard ready else { return }
        var latestActive: (id: String?, ts: Double) = (nil, 0)
        // current：多模型宿主（WorkBuddy）里没有对应角色的模型，由当前角色来演；它只有状态，没有额度
        for id in characterIds + ["current"] {
            // sessions：同一个 AI 好几个对话同时干活时，每个对话各自的状态（演「手忙脚乱」用）
            for kind in ["state", "quota", "sessions"] where !(id == "current" && kind == "quota") && !(id == "deepseek" && kind == "quota" && !dsQuotaEnabled) {
                let url = stateDir.appendingPathComponent("\(id)-\(kind).json")
                let key = "\(id)-\(kind)"
                guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
                      let stamp = attrs[.modificationDate] as? Date, stamp != stamps[key] else { continue }
                stamps[key] = stamp
                // 状态只认 10 分钟内的，免得开机读到旧状态
                if kind == "state", Date().timeIntervalSince(stamp) > 600 { notePet(id, nil, "skipped", "stale"); continue }
                guard let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8) else { continue }
                if kind == "state", let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let pose = state["pose"] as? String {
                    lastPose[id] = (pose, stamp)
                    // 终端里的 AI 没有独立的前台 App：跟随最近一条正在工作的事件。
                    if id != "current", pose != "idle", pose != "sleeping",
                       let ts = state["ts"] as? Double, Date().timeIntervalSince1970 - ts < 30, ts > latestActive.ts {
                        latestActive = (id, ts)
                    }
                }
                if kind == "sessions" {
                    if !pauseRealEvents { js("setSessions(\(quote(id)), \(text))") }
                    noteSessions(id, text)   // 多桌宠：额外那只拿她客户端的那份
                    continue
                }
                devJS("logEvent(\(quote(id)), \(quote(kind)), \(text), \(pauseRealEvents))")
                let parsed = kind == "state" ? (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] : nil
                if pauseRealEvents { if kind == "state" { notePet(id, parsed, "skipped", "paused") }; continue }
                if kind == "state" { notePet(id, parsed, "played") }   // 交给网页了；网页自己的判断（不是当前角色、正在演彩蛋……）在 diagnoseDisplay 里
                if kind == "state" {
                    js("applyCharState(\(quote(id)), \(text))")
                    if id != "current" { noteCharState(id, text, stamp) }
                } else { quotaJS(id, "setQuota(\(quote(id)), \(text))") }
                // Codex 回完一轮：额度记录刚写进会话，马上读一次（不然要等每分钟一次的定时刷新）
                if kind == "state", id == "gpt" {
                    if text.contains("\"event\": \"Stop\"") || text.contains("\"event\":\"Stop\"") {
                        codexBusyAt = nil
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.refreshCodexQuota(.turnEnd) }
                    } else { codexBusyAt = stamp }   // 在干活：定时查额度改成 1 分钟一次（codexTickDue）
                }
            }
        }
        // 同角色的新事件也必须撤销更早的异步答复，否则旧请求可能把她切回另一个角色。
        if let id = latestActive.id { followEvent(id) }
        pollClientStates()   // 多桌宠：按客户端的状态（开关关着、没在集合时直接返回，不读 @ 文件）
        pollMessages()       // 外部消息：不管多桌宠开关，一直看
        applyLayer()
        updateDock()
        companions.values.forEach { $0.updateDock() }
        // 多模型宿主（DeepSeek Harness、WorkBuddy、ZCode、OpenCode，以及接了别家接口的 Claude Code、Codex）正在前台、
        // 里面换了模型：马上换成那个模型的角色
        for host in ["deepseek", "workbuddy", "zcode", "claude", "gpt", "qwen", "kimi", "cursor", "opencode", "trae", "ccgui"] {
            let url = stateDir.appendingPathComponent("\(host)-host.json")
            guard let stamp = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
                  stamp != stamps["\(host)-host"] else { continue }
            stamps["\(host)-host"] = stamp
            guard followApps, !pauseRealEvents, let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier,
                  (appToCharacter[front] ?? hostApp(front)) == host else { continue }
            let id = hostCharacter(host)
            if id != currentId, characterIds.contains(id) {
                followForeground(id, why: "host", via: host) { NSWorkspace.shared.frontmostApplication?.bundleIdentifier == front }
            }
        }
    }

    /// 外部消息（格式见 docs/架构.md「外部消息」）：别的程序往 <角色>@<客户端>-messages.jsonl 追加一行（发的一方只留最近 50 行），
    /// 或写 <角色>@<客户端>-state.json（event 是 "Message"，通用、兼容）。两种来源都交给主桌宠页面 playMessage，进同一个没点开的队列。
    /// 页面定收不收（同一个 id 只收一次）、挂在谁身上——主桌宠就是她、已经有一只额外的她就挂在那只身上，不然临时叫出一只她
    /// （和「叫她出来」同一套，页面发 companions 列表）；你点她时页面才演。这里只读文件、交给页面、记日志
    func pollMessages() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: stateDir.path)) ?? []
        for name in names where name.hasSuffix("-messages.jsonl") && name.contains("@") {
            let key = String(name.dropLast("-messages.jsonl".count))
            guard let at = key.firstIndex(of: "@") else { continue }
            let character = String(key[..<at]), client = String(key[key.index(after: at)...])
            let url = stateDir.appendingPathComponent(name)
            // 修改时间记在 message: 开头的键里：startForwarding 清 @ 状态的修改时间时不清这些（清了也只是多读一遍，页面靠 seen 去重）
            guard let stamp = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
                  stamp != stamps["message:" + key + ".jsonl"] else { continue }
            // 开发者控制台暂停着真实事件：先不读，也不记修改时间，恢复后再交（不像状态那样丢掉：没点开的消息要留着）
            if pauseRealEvents { continue }
            stamps["message:" + key + ".jsonl"] = stamp
            // 不看文件新旧：过了 24 小时的行由页面丢（message-event.js 的 accept）；重启后第一次读整份，收过的页面靠 seen 挡掉
            guard let text = try? String(contentsOf: url, encoding: .utf8) else { continue }
            let r = MessageRows.fresh(MessageRows.parse(text), handed: messageRowsHanded[key] ?? [])
            messageRowsHanded[key] = r.handed
            guard !r.rows.isEmpty else { continue }
            guard characterIds.contains(character) else {
                appLog("外部消息：没有角色 \(character)（\(client)），不演")
                notePet(character, r.rows.last?.object, "skipped", "no-character")
                continue
            }
            // 收过的、过期的不记：文件里留着最近 50 行，重启后第一次读会把它们再交一遍
            for row in r.rows { handMessage(character, client, row.text, row.object, quiet: ["seen", "expired"]) }
        }
        for name in names where name.hasSuffix("-state.json") && name.contains("@") {
            let key = String(name.dropLast("-state.json".count))
            guard let at = key.firstIndex(of: "@") else { continue }
            let character = String(key[..<at]), client = String(key[key.index(after: at)...])
            let url = stateDir.appendingPathComponent(name)
            // 和 pollClientStates 各记各的修改时间：那边只在多桌宠转发时读，这边一直读
            guard let stamp = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
                  stamp != stamps["message:" + key] else { continue }
            stamps["message:" + key] = stamp
            if Date().timeIntervalSince(stamp) > 600 { continue }   // 和别的状态一样只认 10 分钟内的
            guard let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8),
                  let state = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  state["event"] as? String == "Message" else { continue }
            guard characterIds.contains(character) else {
                appLog("外部消息：没有角色 \(character)（\(client)），不演")
                notePet(character, state, "skipped", "no-character")
                continue
            }
            if pauseRealEvents { notePet(character, state, "skipped", "paused"); continue }
            handMessage(character, client, text, state)
        }
    }

    /// 交给主桌宠页面 playMessage：返回挂在谁身上（main / pet / call / pending），不收时返回原因；quiet 里的原因不记日志
    func handMessage(_ character: String, _ client: String, _ text: String, _ state: [String: Any], quiet: Set<String> = []) {
        web.evaluateJavaScript("playMessage(\(quote(character)), \(text), \(quote(client)))") { [weak self] result, _ in
            guard let self else { return }
            let r = result as? String ?? "page"
            if ["main", "pet", "call", "pending"].contains(r) { self.notePet(character, state, "played", "message-" + r) }
            else if !quiet.contains(r) { self.notePet(character, state, "skipped", "message-" + r) }
        }
    }

    /// 页面说要记一行反馈（你摸了 / 戳了她，记不记、记到哪由页面定，见 message-event.js 的 reactionTarget）：
    /// { client, character, action, message_id }，写进状态目录的 <客户端>-reactions.jsonl（Reactions.swift）
    func noteReaction(_ d: [String: Any]) {
        guard let client = d["client"] as? String, let character = d["character"] as? String, characterIds.contains(character),
              let action = d["action"] as? String, Reactions.actions.contains(action) else { return }
        if Reactions.append(dir: stateDir, client: client, character: character, action: action, messageId: d["message_id"] as? String ?? "") == nil {
            appLog("反馈记录写不进 \(client)-reactions.jsonl")
        }
    }

    /// 两端使用网页层同一份优先级；这里只采集前台程序及设置并执行结果。
    func followEvent(_ id: String) {
        followEventGeneration &+= 1
        let generation = followEventGeneration
        guard ready, !pauseRealEvents, followEvents, id != currentId else { return }
        let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        let host = front.flatMap { appToCharacter[$0] ?? hostApp($0) }
        let foregroundId = host.map { hostCharacter($0) }
        let currentAt = currentId, apps = followApps, events = followEvents
        // 当前角色最近的姿态：她还在干活（20 秒内）就不让别的 AI 抢，判断在 follow-policy.js
        let mine = currentAt.flatMap { lastPose[$0] }
        let input: [String: Any] = ["eventId": id, "foregroundId": foregroundId as Any? ?? NSNull(),
                                    "followApps": apps, "followEvents": events, "characters": characterIds, "multiPets": multiPetsOn,
                                    "currentPose": mine?.pose as Any? ?? NSNull(),
                                    "currentAge": mine.map { Date().timeIntervalSince($0.at) } as Any? ?? NSNull()]
        guard let data = try? JSONSerialization.data(withJSONObject: input), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("FollowPolicy.eventSkip(\(json)) || 'ok'") { [weak self] result, _ in
            // 和 Windows 一致：更新的事件、页面或选择已经到来时，旧答复不能再覆盖它。
            guard let self else { return }
            guard self.followEventGeneration == generation, self.ready, !self.web.isLoading,
                  !self.pauseRealEvents, self.currentId == currentAt,
                  NSWorkspace.shared.frontmostApplication?.bundleIdentifier == front,
                  self.followApps == apps, self.followEvents == events else { self.notePet(id, nil, "skipped", "answer-stale"); return }
            let currentHost = front.flatMap { self.appToCharacter[$0] ?? self.hostApp($0) }
            guard currentHost == host, currentHost.map({ self.hostCharacter($0) }) == foregroundId,
                  self.characterIds.contains(id) else { self.notePet(id, nil, "skipped", "answer-stale"); return }
            guard let verdict = result as? String, verdict == "ok" else { self.notePet(id, nil, "skipped", result as? String ?? "policy"); return }
            guard id != self.currentId else { return }
            self.switchTo(id, why: "event")
        }
    }

}
