const test = require('node:test')
const assert = require('node:assert/strict')
const { holdMs, accept, remember, SEEN_KEEP } = require('../app/web/message-event.js')

const characters = {
  aria: { name: 'Aria', lines: { shy: ['嗯……'], hum: '啦啦～', nod: [] } },
  'egg-aria': { name: 'Egg', egg: true },
}
const first = list => list[0]
const msg = extra => ({ pose: 'shy', event: 'Message', line: '想你了', ts: 1, client: 'regeneration', id: 'm1', ...extra })

test('保底时间：4 秒 + 每个字 0.25 秒，最少 6 秒、最多 15 秒', () => {
  assert.equal(holdMs(''), 6000)
  assert.equal(holdMs('一二三四五六七八'), 6000)                 // 4 + 2 = 6
  assert.equal(holdMs('一二三四五六七八九十一二'), 7000)          // 4 + 3 = 7
  assert.equal(holdMs('一'.repeat(20)), 9000)                     // 20 个字（发的一方的上限）
  assert.equal(holdMs('一'.repeat(100)), 15000)
  assert.equal(holdMs('😀'.repeat(12)), 7000)                     // 按字数，不按 UTF-16 长度
  assert.equal(holdMs(null), 6000)
})

test('收下：带了话就说这句，保底按这句算', () => {
  assert.deepEqual(accept({ character: 'aria', s: msg(), characters, seen: [], pick: first }),
    { id: 'm1', pose: 'shy', line: '想你了', holdMs: 6000 })
})

test('没带话：从她的 lines[pose] 里挑，没有就不说话', () => {
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined }), characters, seen: [], pick: first }).line, '嗯……')
  assert.equal(accept({ character: 'aria', s: msg({ line: '  ' }), characters, seen: [], pick: first }).line, '嗯……')
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined, pose: 'hum' }), characters, seen: [], pick: first }).line, '啦啦～')
  const none = accept({ character: 'aria', s: msg({ line: undefined, pose: 'nod' }), characters, seen: [], pick: first })
  assert.equal(none.line, '')
  assert.equal(none.holdMs, 6000)
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined, pose: 'wave' }), characters, seen: [], pick: first }).line, '')
})

test('不收：不是 Message、角色不存在或是彩蛋、没有姿态、id 演过了', () => {
  const skip = (character, s, seen = []) => accept({ character, s, characters, seen, pick: first }).skip
  assert.equal(skip('aria', msg({ event: 'PreToolUse' })), 'not-message')
  assert.equal(skip('aria', null), 'not-message')
  assert.equal(skip('nobody', msg()), 'no-character')
  assert.equal(skip('egg-aria', msg()), 'no-character')
  assert.equal(skip('constructor', msg()), 'no-character')   // 原型上的名字不算角色
  assert.equal(skip('aria', msg({ pose: '' })), 'no-pose')
  assert.equal(skip('aria', msg({ pose: 3 })), 'no-pose')
  assert.equal(skip('aria', msg(), ['m0', 'm1']), 'seen')
  assert.equal(skip('aria', msg({ id: 'm2' }), ['m0', 'm1']), undefined)
})

test('同一个 id 只演一次：记下演过的，只留最近几条', () => {
  let seen = []
  const play = s => { const m = accept({ character: 'aria', s, characters, seen, pick: first }); if (!m.skip) seen = remember(seen, m.id); return !m.skip }
  assert.equal(play(msg()), true)
  assert.equal(play(msg()), false)              // 发的一方重写了同一条
  assert.equal(play(msg({ id: 'm2' })), true)
  assert.deepEqual(seen, ['m1', 'm2'])
  assert.deepEqual(remember(seen, ''), seen)     // 没有 id 的不记（每次都演，靠外壳只在文件变了时读）
  for (let i = 0; i < SEEN_KEEP + 5; i++) seen = remember(seen, 'x' + i)
  assert.equal(seen.length, SEEN_KEEP)
  assert.equal(seen.at(-1), 'x' + (SEEN_KEEP + 4))
})

// ---- 在谁身上演、临时那只什么时候走、反馈记到哪 ----
const ME = require('../app/web/message-event.js')

test('在谁身上演：主桌宠就是她 → 主桌宠；已有一只额外的她 → 那只；正被叫来 → 登场时演；都没有 → 临时叫一只', () => {
  const pets = [{ id: 'bea@gather', character: 'bea' }, { id: 'gpt@codex', character: 'gpt' }]
  assert.deepEqual(ME.route({ character: 'aria', main: 'aria', pets, gathered: [] }), { on: 'main' })
  assert.deepEqual(ME.route({ character: 'bea', main: 'aria', pets, gathered: ['bea'] }), { on: 'pet', id: 'bea@gather' })
  assert.deepEqual(ME.route({ character: 'gpt', main: 'aria', pets, gathered: [] }), { on: 'pet', id: 'gpt@codex' })   // 干活冒出来的那只也算
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets, gathered: ['cat'] }), { on: 'pending' })
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets, gathered: [] }), { on: 'call' })
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets: undefined, gathered: undefined }), { on: 'call' })
})

const M = { id: 'm1', pose: 'shy', line: '想你了', holdMs: 6000 }
const run = (visit, steps) => {   // steps: [[经过的毫秒, 空闲秒]]
  let now = visit.lastAt, out = []
  for (const [dt, idleSec] of steps) { now += dt; const r = ME.visitTick(visit, { nowMs: now, idleSec }); visit = r.visit; out.push(r) }
  return { visit, out, now }
}

test('没人理：你在用电脑的时间累计满 3 分钟才走；你不在电脑前（空闲 ≥ 60 秒）不计时，她一直等着', () => {
  const v = ME.newVisit({ character: 'aria', message: M, nowMs: 0 })
  // 用了 2 分 55 秒：还在
  let r = run(v, Array(35).fill([5000, 3]))
  assert.equal(r.visit.activeMs, 175_000)
  assert.ok(!r.out.some(x => x.leave))
  // 离开半小时：不计
  r = run(r.visit, Array(360).fill([5000, 120]))
  assert.equal(r.visit.activeMs, 175_000)
  assert.ok(!r.out.some(x => x.leave))
  // 回来再用 5 秒：回来那一下不算（中间那段你不在），再过 5 秒满 3 分钟
  r = run(r.visit, [[5000, 0], [5000, 0]])
  assert.deepEqual(r.out.map(x => x.leave), [false, true])
  // 电脑睡了一小时，醒来第一下最多记 15 秒
  const s = run(ME.newVisit({ character: 'aria', message: M, nowMs: 0 }), [[3_600_000, 0]])
  assert.equal(s.visit.activeMs, ME.TICK_CAP_MS)
})

test('被理过：最后一下之后 20 秒走，不管你在不在电脑前；又摸就重新算', () => {
  let v = ME.touchVisit(ME.newVisit({ character: 'aria', message: M, nowMs: 0 }), 1000)
  assert.equal(ME.visitTick(v, { nowMs: 20_999, idleSec: 0 }).leave, false)
  assert.equal(ME.visitTick(v, { nowMs: 21_000, idleSec: 0 }).leave, true)
  assert.equal(ME.visitTick(v, { nowMs: 21_000, idleSec: 600 }).leave, true)
  v = ME.touchVisit(v, 15_000)
  assert.equal(ME.visitTick(v, { nowMs: 21_000, idleSec: 0 }).leave, false)
  assert.equal(ME.visitTick(v, { nowMs: 35_000, idleSec: 0 }).leave, true)
})

test('你从离开回来：她的气泡已经收了、没被理过，再说一遍，只一次', () => {
  const v = ME.newVisit({ character: 'aria', message: M, nowMs: 0 })   // 气泡约 1.5 秒后开始，停 6 秒
  // 你一直在：不重复
  assert.ok(!run(v, Array(10).fill([5000, 0])).out.some(x => x.repeat))
  // 离开、回来：回来那一下重复
  let r = run(v, [[5000, 0], [5000, 90], [60_000, 300], [5000, 2], [5000, 2]])
  assert.deepEqual(r.out.map(x => x.repeat), [false, false, false, true, false])
  // 再离开、再回来：不再重复
  r = run(r.visit, [[5000, 90], [5000, 1]])
  assert.ok(!r.out.some(x => x.repeat))
  // 离开时气泡还在（刚来就走开、马上回来）：不重复
  r = run(ME.newVisit({ character: 'aria', message: M, nowMs: 0 }), [[2000, 70], [2000, 0]])
  assert.ok(!r.out.some(x => x.repeat))
  // 被理过：不重复
  r = run(ME.touchVisit(v, 1000), [[5000, 90], [5000, 0]])
  assert.ok(!r.out.some(x => x.repeat))
})

test('她还站着又来一条：换成新的那条，计时、重复都从头来', () => {
  let r = run(ME.touchVisit(ME.newVisit({ character: 'aria', message: M, nowMs: 0 }), 100), [[10_000, 0]])
  const v = ME.renewVisit({ ...r.visit, repeated: true, activeMs: 100_000 }, { message: { ...M, id: 'm2' }, nowMs: r.now })
  assert.equal(v.message.id, 'm2')
  assert.equal(v.touchedAt, null)
  assert.equal(v.activeMs, 0)
  assert.equal(v.repeated, false)
})

test('反馈记到哪：写了 reportTo 总是记到它（有消息就填 id）；没写只在这只演着消息时记到那条消息的客户端', () => {
  const msg = { client: 'demo', id: 'm1' }
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: 'regen', message: msg }), { client: 'regen', message_id: 'm1' })
  assert.deepEqual(ME.reactionTarget({ action: 'poke', reportTo: 'regen', message: null }), { client: 'regen', message_id: '' })
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: undefined, message: msg }), { client: 'demo', message_id: 'm1' })
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: '', message: { client: 'demo', id: '' } }), { client: 'demo', message_id: '' })
  assert.equal(ME.reactionTarget({ action: 'pat', reportTo: undefined, message: null }), null)
  assert.equal(ME.reactionTarget({ action: 'drag', reportTo: 'regen', message: msg }), null)
  assert.equal(ME.reactionTarget({ action: 'pat', reportTo: 3, message: null }), null)
})
