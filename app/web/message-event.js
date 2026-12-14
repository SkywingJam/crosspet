// 外部消息：别的程序往 <角色>@<客户端>-messages.jsonl 追加一行（或写 <角色>@<客户端>-state.json），event 是 "Message"，
// 让这个角色在桌面上露个面，你点她时演一个姿态、气泡说一句话。
// 主桌宠不换：她已经在桌面上（主桌宠就是她、或有一只额外的她）就挂在那只身上，不然临时叫出一只她（和「叫她出来」同一套）。
// 到了先不演，挂一个「…」（几条没点开就是「…N」），你点她才演最早那条。
// 格式见 docs/架构.md「外部消息」。纯函数：收不收、说哪句、演多久、挂在谁身上、没点开的队列、临时那只什么时候走、反馈记到哪；
// 外壳读文件、开关窗口，页面（index.html 的 playMessage / openMessage）演
;(function (root) {
  // 点开后演多久（气泡停多久）：约 4 秒 + 每个字 0.25 秒，最少 8 秒、最多 15 秒（以前最少 6 秒，常常没看清字就收了）。
  // 这段时间里演她的那只收到的 AI 状态只记下、不打断（index.html 的 messageHolding）
  const HOLD_BASE = 4, HOLD_PER_CHAR = 0.25, HOLD_MIN = 8, HOLD_MAX = 15
  // 记住最近这么多条收过的 id：messages.jsonl 留最近 50 行，文件一变外壳就把每行再交一遍，靠它去重，所以要比 50 多
  const SEEN_KEEP = 100
  // 没点开的最多留这么久：重启时、定时都看，过了就丢；更早的行（ts 比这还早）也不收
  const QUEUE_KEEP_MS = 24 * 3600_000
  const QUEUE_MAX = 100   // 整个队列最多这么多条，多了丢最早的（发的一方一个文件只留 50 行）

  function holdMs(line) {
    const n = [...String(line || '')].length   // 按字数算，不按 UTF-16 长度（表情、生僻字占两个）
    return Math.round(Math.min(HOLD_MAX, Math.max(HOLD_MIN, HOLD_BASE + HOLD_PER_CHAR * n)) * 1000)
  }

  // 收不收这条：收下返回 { id, pose, line, holdMs }，不收返回 { skip: 原因 }（日志用）。
  // characters 是页面的角色清单（manifest.characters）；seen 是收过的 id；pick 从一组台词里挑一句。
  // 没带 line：从这个角色的 lines[pose] 里挑，没有就不说话。ts（秒）在 QUEUE_KEEP_MS 之前的不收（过期的旧行）
  function accept({ character, s, characters, seen, pick, nowMs = Date.now() }) {
    if (!s || typeof s !== 'object' || s.event !== 'Message') return { skip: 'not-message' }
    const c = characters && Object.prototype.hasOwnProperty.call(characters, character) ? characters[character] : null
    if (!c || c.egg) return { skip: 'no-character' }
    if (typeof s.pose !== 'string' || !s.pose) return { skip: 'no-pose' }
    const id = s.id == null ? '' : String(s.id)
    if (id && (seen || []).includes(id)) return { skip: 'seen' }
    const ts = Number(s.ts)
    if (Number.isFinite(ts) && ts > 0 && nowMs - ts * 1000 > QUEUE_KEEP_MS) return { skip: 'expired' }
    let line = typeof s.line === 'string' ? s.line.trim() : ''
    if (!line) {
      const own = c.lines && c.lines[s.pose]
      const list = Array.isArray(own) ? own.filter(x => typeof x === 'string' && x) : typeof own === 'string' && own ? [own] : []
      line = list.length ? pick(list) : ''
    }
    return { id, pose: s.pose, line, holdMs: holdMs(line) }
  }

  // 记下收过的 id（没有 id 的不记），只留最近 SEEN_KEEP 条
  function remember(seen, id) {
    if (!id) return seen || []
    return [...(seen || []).filter(x => x !== id), id].slice(-SEEN_KEEP)
  }

  // ---- 挂在谁身上 ----
  // main：主桌宠就是她；pet：已经有一只额外的她（id 是那只的窗口 id）；pending：她正被叫来、还没登场（登场时挂上「…」）；
  // call：桌面上没有她，临时叫出一只。pets 是多桌宠现在站着的那几只 [{ id, character }]，gathered 是集合 / 叫出来的角色名单
  function route({ character, main, pets, gathered }) {
    if (character === main) return { on: 'main' }
    const p = (pets || []).find(x => x.character === character)
    if (p) return { on: 'pet', id: p.id }
    if ((gathered || []).includes(character)) return { on: 'pending' }
    return { on: 'call' }
  }

  // ---- 没点开的消息（队列）----
  // 队列只在主桌宠页面，存 localStorage（crosspet-message-queue），重启后读回来。
  // 一项：{ character, client, id, pose, line, holdMs, at }，at 是消息的时间（毫秒：发的一方给的 ts，没给就是收到的时间）；
  // keep: true 的没点开就一直留着、不过期（只有桌宠自己排进来的纪念日台词用，外部消息带了也不认）

  // accept 收下的那条 → 队列里的一项
  function queueItem({ character, client, m, s, nowMs }) {
    const ts = s && Number(s.ts)
    const at = Number.isFinite(ts) && ts > 0 ? Math.min(nowMs, Math.round(ts * 1000)) : nowMs
    return { character, client: typeof client === 'string' ? client : '', id: m.id, pose: m.pose, line: m.line, holdMs: m.holdMs, at }
  }
  // 进队（排在最后）：同一个角色、同一个 id 已经在队里就不再进（id 为空的总是进）
  function enqueue(queue, item) {
    const q = Array.isArray(queue) ? queue : []
    if (item.id && q.some(x => x.character === item.character && x.id === item.id)) return q
    return [...q, item].slice(-QUEUE_MAX)
  }
  function unreadOf(queue, character) {
    return (Array.isArray(queue) ? queue : []).filter(x => x.character === character).length
  }
  // 点开：取出这个角色最早的那条（先到先演）。没有返回 { item: null, queue }
  function takeFirst(queue, character) {
    const q = Array.isArray(queue) ? queue : []
    const i = q.findIndex(x => x.character === character)
    if (i < 0) return { item: null, queue: q }
    return { item: q[i], queue: [...q.slice(0, i), ...q.slice(i + 1)] }
  }
  // 读回来 / 定时看：格式不对的、过期的、角色没了（或是彩蛋）的丢掉。characters 不给就不看角色。
  // 没有要丢的就原样返回同一个数组（页面靠它判断要不要存、要不要重画提示）
  function pruneQueue(queue, { nowMs, characters } = {}) {
    if (!Array.isArray(queue)) return []
    const ok = x => !!x && typeof x === 'object' && typeof x.character === 'string' && typeof x.pose === 'string' && !!x.pose
      && typeof x.id === 'string' && typeof x.line === 'string' && Number.isFinite(x.holdMs) && Number.isFinite(x.at)
      && (x.keep === true || nowMs - x.at <= QUEUE_KEEP_MS)
      && (!characters || (Object.prototype.hasOwnProperty.call(characters, x.character) && !characters[x.character]?.egg))
    const out = queue.filter(ok)
    return out.length === queue.length ? queue : out
  }
  // 她头上挂的提示：一条是「…」，不止一条是「…N」
  function hintText(n) {
    return n > 1 ? '…' + n : n === 1 ? '…' : ''
  }

  // ---- 临时叫出来的那只（访客）什么时候走 ----
  // 有没点开的、或正在演：一直等，不计时。全部点开、最后一条演完后 VISIT_AFTER_MS 说 bye 走；这期间被摸 / 戳从最后一下再算。
  // quietSince：从什么时候起没有要等的了（null = 还有没点开的 / 正在演）
  const VISIT_AFTER_MS = 20_000

  function newVisit({ character }) {
    return { character, quietSince: null }
  }
  // 最后一条演完、或者全部点开后你摸了 / 戳了她：从这一刻起再等 VISIT_AFTER_MS
  function quietVisit(visit, nowMs) {
    return { ...visit, quietSince: nowMs }
  }
  // 定时看一次（几秒一次）：unread 是她还有几条没点开，playing 是不是正在演。返回 { visit, leave }
  function visitTick(visit, { nowMs, unread = 0, playing = false }) {
    if (unread > 0 || playing) return { visit: visit.quietSince == null ? visit : { ...visit, quietSince: null }, leave: false }
    if (visit.quietSince == null) return { visit: { ...visit, quietSince: nowMs }, leave: false }
    return { visit, leave: nowMs - visit.quietSince >= VISIT_AFTER_MS }
  }

  // ---- 反馈记录记到哪（摸头 pat、戳 poke、点开 read）----
  // reportTo：她的 character.json 写的 reportTo；message：摸头 / 戳时是被摸的这只正演着 / 演过的消息 { client, id }
  // （主桌宠换成别人、那只走了就是 null），点开时是点开的那条。
  // 写了 reportTo：总是记到它，message_id 有就填；没写：只在有那条消息时记到它的客户端。返回 { client, message_id }，不记返回 null
  const REACTIONS = ['pat', 'poke', 'read']
  function reactionTarget({ action, reportTo, message }) {
    if (!REACTIONS.includes(action)) return null
    if (typeof reportTo === 'string' && reportTo) return { client: reportTo, message_id: message ? String(message.id || '') : '' }
    if (message && typeof message.client === 'string' && message.client) return { client: message.client, message_id: String(message.id || '') }
    return null
  }

  const api = { HOLD_BASE, HOLD_PER_CHAR, HOLD_MIN, HOLD_MAX, SEEN_KEEP, QUEUE_KEEP_MS, QUEUE_MAX, holdMs, accept, remember, route,
    queueItem, enqueue, unreadOf, takeFirst, pruneQueue, hintText,
    VISIT_AFTER_MS, newVisit, quietVisit, visitTick, REACTIONS, reactionTarget }
  root.MessageEvent = api
  if (typeof module !== 'undefined') module.exports = api
})(typeof window !== 'undefined' ? window : globalThis)
