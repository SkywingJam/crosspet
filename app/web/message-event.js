// 外部消息：别的程序写一个 <角色>@<客户端>-state.json，event 是 "Message"，让主桌宠换成这个角色、演一个姿态、气泡说一句话。
// 格式见 docs/架构.md「外部消息」。纯函数：收不收、说哪句、保底多久；外壳读文件、换角色，页面演
;(function (root) {
  // 保底时间：约 4 秒 + 每个字 0.25 秒，最少 6 秒、最多 15 秒。这段时间里别的 AI 的事件不换走她（follow-policy.js 的 messageHold）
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

  const api = { HOLD_BASE, HOLD_PER_CHAR, HOLD_MIN, HOLD_MAX, SEEN_KEEP, holdMs, accept, remember }
  root.MessageEvent = api
  if (typeof module !== 'undefined') module.exports = api
})(typeof window !== 'undefined' ? window : globalThis)
