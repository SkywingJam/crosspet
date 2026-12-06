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

    /// 外部消息：别的程序写 <角色>@<客户端>-state.json，event 是 "Message"（格式见 docs/架构.md「外部消息」）。
    /// 不看多桌宠、跟随事件这些开关和规则，直接把主桌宠换成她。收不收（同一个 id 只演一次）、说哪句、保底多久由页面定
    /// （playMessage / message-event.js），这里只读文件、换角色、记下保底到什么时候（followEvent、followForeground 看它）
    func pollMessages() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: stateDir.path)) ?? []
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
            web.evaluateJavaScript("playMessage(\(quote(character)), \(text))") { [weak self] result, _ in
                guard let self else { return }
                guard let ms = (result as? NSNumber)?.doubleValue, ms > 0 else {
                    self.notePet(character, state, "skipped", "message-" + (result as? String ?? "page")); return
                }
                guard self.characterIds.contains(character) else { return }
                self.notePet(character, state, "played", "message")
                // 要换角色时页面冒完烟才开始演（0.33 秒，立绘没加载好最多再等 1.5 秒）：多留 1 秒，别让保底比她露面先结束
                let lead: TimeInterval = character != self.currentId ? 1 : 0
                if character != self.currentId { self.switchTo(character, why: "message", via: client) }
                self.messageGuest = character
                self.messageFrom = (client, Reactions.messageId(state["id"]))
                self.messageHoldUntil = Date().addingTimeInterval(ms / 1000 + lead)
                self.followEventGeneration &+= 1   // 正在等答复的跟随事件作废，不然答复回来又把她换走
            }
        }
    }

    /// 你摸了 / 戳了她（主桌宠页面的 handleClick 发 touched，额外那只的页面发 patted / poked；点在卡片上、抓彩蛋不算）：
    /// 她的 character.json 写了 reportTo 就记到那个客户端；没写的只在她是外部消息换来的主桌宠、之后没被别的原因换走时，
    /// 记到那条消息的客户端。写进状态目录的 <客户端>-reactions.jsonl（Reactions.swift），别的程序自己来读
    func noteReaction(_ action: String, character: String, isMain: Bool) {
        guard let to = Reactions.target(action: action, character: character, isMain: isMain, reportTo: reportTargets[character],
                                        guest: isMain && currentId == character ? messageGuest : nil, from: messageFrom) else { return }
        if Reactions.append(dir: stateDir, client: to.client, character: character, action: action, messageId: to.messageId) == nil {
            appLog("反馈记录写不进 \(to.client)-reactions.jsonl")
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
                                    "messageHold": messageHolding, "messageGuest": messageGuest != nil && messageGuest == currentAt,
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
