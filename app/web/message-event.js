// 外部消息：别的程序写一个 <角色>@<客户端>-state.json，event 是 "Message"，让这个角色在桌面上露个面、演一个姿态、气泡说一句话。
// 主桌宠不换：她已经在桌面上（主桌宠就是她、或有一只额外的她）就在那只身上演，不然临时叫出一只她（和「叫她出来」同一套）。
// 格式见 docs/架构.md「外部消息」。纯函数：收不收、说哪句、演多久、在谁身上演、临时那只什么时候走、摸头 / 戳记到哪；
// 外壳读文件、开关窗口，页面（index.html 的 playMessage）演
;(function (root) {
  // 演多久（气泡停多久）：约 4 秒 + 每个字 0.25 秒，最少 6 秒、最多 15 秒。这段时间里演她的那只收到的 AI 状态只记下、不打断（index.html 的 messageHolding）
  const HOLD_BASE = 4, HOLD_PER_CHAR = 0.25, HOLD_MIN = 6, HOLD_MAX = 15
  // 记住最近这么多条演过的 id：发消息的一方可能把同一条重写一遍
  const SEEN_KEEP = 50

  function holdMs(line) {
    const n = [...String(line || '')].length   // 按字数算，不按 UTF-16 长度（表情、生僻字占两个）
    return Math.round(Math.min(HOLD_MAX, Math.max(HOLD_MIN, HOLD_BASE + HOLD_PER_CHAR * n)) * 1000)
  }

  // 收不收这条：收下返回 { id, pose, line, holdMs }，不收返回 { skip: 原因 }（日志用）。
  // characters 是页面的角色清单（manifest.characters）；seen 是演过的 id；pick 从一组台词里挑一句。
  // 没带 line：从这个角色的 lines[pose] 里挑，没有就不说话
  function accept({ character, s, characters, seen, pick }) {
    if (!s || typeof s !== 'object' || s.event !== 'Message') return { skip: 'not-message' }
    const c = characters && Object.prototype.hasOwnProperty.call(characters, character) ? characters[character] : null
    if (!c || c.egg) return { skip: 'no-character' }
    if (typeof s.pose !== 'string' || !s.pose) return { skip: 'no-pose' }
    const id = s.id == null ? '' : String(s.id)
    if (id && (seen || []).includes(id)) return { skip: 'seen' }
    let line = typeof s.line === 'string' ? s.line.trim() : ''
    if (!line) {
      const own = c.lines && c.lines[s.pose]
      const list = Array.isArray(own) ? own.filter(x => typeof x === 'string' && x) : typeof own === 'string' && own ? [own] : []
      line = list.length ? pick(list) : ''
    }
    return { id, pose: s.pose, line, holdMs: holdMs(line) }
  }

  // 记下演过的 id（没有 id 的不记），只留最近 SEEN_KEEP 条
  function remember(seen, id) {
    if (!id) return seen || []
    return [...(seen || []).filter(x => x !== id), id].slice(-SEEN_KEEP)
  }

  // ---- 在谁身上演 ----
  // main：主桌宠就是她；pet：已经有一只额外的她（id 是那只的窗口 id）；pending：她正被叫来、还没登场（登场时演）；
  // call：桌面上没有她，临时叫出一只。pets 是多桌宠现在站着的那几只 [{ id, character }]，gathered 是集合 / 叫出来的角色名单
  function route({ character, main, pets, gathered }) {
    if (character === main) return { on: 'main' }
    const p = (pets || []).find(x => x.character === character)
    if (p) return { on: 'pet', id: p.id }
    if ((gathered || []).includes(character)) return { on: 'pending' }
    return { on: 'call' }
  }

  // ---- 临时叫出来的那只（访客）什么时候走 ----
  const VISIT_ACTIVE_MS = 3 * 60_000   // 没人理：你在用电脑的时间累计满这么久就走
  const VISIT_TOUCHED_MS = 20_000      // 被摸 / 戳过：最后一下之后这么久说 bye 走
  const IDLE_AWAY_S = 60               // 键盘鼠标这么多秒没动算你不在电脑前：不计时，她一直等着
  const TICK_CAP_MS = 15_000           // 每次最多计这么久：电脑睡眠、页面卡住之后别一下子记满
  const ARRIVE_LEAD_MS = 1500          // 叫出来的那只开窗口、登场要一会儿：她的气泡大约晚这么久才开始

  // 新叫来一只：message = { id, pose, line, holdMs }；shownAt 是气泡开始的时间（估的）
  function newVisit({ character, message, nowMs, lead = ARRIVE_LEAD_MS }) {
    return { character, message, shownAt: nowMs + lead, activeMs: 0, lastAt: nowMs, away: false, touchedAt: null, repeated: false }
  }
  // 她还站着又来一条：在她身上接着演新的，计时从头来
  function renewVisit(visit, { message, nowMs, lead = 0 }) {
    return { ...visit, message, shownAt: nowMs + lead, activeMs: 0, lastAt: nowMs, touchedAt: null, repeated: false }
  }
  // 你摸了 / 戳了她：从这一下起 VISIT_TOUCHED_MS 后走（又摸就再从头算）
  function touchVisit(visit, nowMs) {
    return { ...visit, touchedAt: nowMs }
  }
  // 定时看一次（几秒一次）：idleSec 是你多久没碰键盘鼠标（外壳给的，不知道就当 0）。
  // 返回 { visit, leave, repeat }：leave 该走了；repeat 你刚从离开回来、她的气泡已经收了、还没被理过：把那句话再说一遍（只一次）
  function visitTick(visit, { nowMs, idleSec = 0 }) {
    const away = idleSec >= IDLE_AWAY_S
    if (visit.touchedAt != null) {
      return { visit: { ...visit, lastAt: nowMs, away }, leave: nowMs - visit.touchedAt >= VISIT_TOUCHED_MS, repeat: false }
    }
    // 上次和这次你都在：中间这段算你在用电脑
    const activeMs = visit.activeMs + (!away && !visit.away ? Math.min(TICK_CAP_MS, Math.max(0, nowMs - visit.lastAt)) : 0)
    const bubbleGone = nowMs >= visit.shownAt + (visit.message?.holdMs || 0)
    const repeat = visit.away && !away && bubbleGone && !visit.repeated
    const next = { ...visit, activeMs, lastAt: nowMs, away, repeated: visit.repeated || repeat, shownAt: repeat ? nowMs : visit.shownAt }
    return { visit: next, leave: activeMs >= VISIT_ACTIVE_MS, repeat }
  }

  // ---- 摸头 / 戳的反馈记录记到哪 ----
  // reportTo：她的 character.json 写的 reportTo；message：被摸的这只正演着 / 演过的消息 { client, id }（主桌宠换成别人、那只走了就是 null）。
  // 写了 reportTo：总是记到它，message_id 有就填；没写：只在这只演着消息时记到那条消息的客户端。返回 { client, message_id }，不记返回 null
  function reactionTarget({ action, reportTo, message }) {
    if (action !== 'pat' && action !== 'poke') return null
    if (typeof reportTo === 'string' && reportTo) return { client: reportTo, message_id: message ? String(message.id || '') : '' }
    if (message && typeof message.client === 'string' && message.client) return { client: message.client, message_id: String(message.id || '') }
    return null
  }

  const api = { HOLD_BASE, HOLD_PER_CHAR, HOLD_MIN, HOLD_MAX, SEEN_KEEP, holdMs, accept, remember,
    route, VISIT_ACTIVE_MS, VISIT_TOUCHED_MS, IDLE_AWAY_S, TICK_CAP_MS, ARRIVE_LEAD_MS, newVisit, renewVisit, touchVisit, visitTick, reactionTarget }
  root.MessageEvent = api
  if (typeof module !== 'undefined') module.exports = api
})(typeof window !== 'undefined' ? window : globalThis)
