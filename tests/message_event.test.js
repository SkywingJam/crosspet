const test = require('node:test')
const assert = require('node:assert/strict')
const { holdMs, accept, remember, SEEN_KEEP } = require('../app/web/message-event.js')

const characters = {
  aria: { name: 'Aria', lines: { shy: ['嗯……'], hum: '啦啦～', nod: [] } },
  'egg-aria': { name: 'Egg', egg: true },
}
const first = list => list[0]
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)
const msg = extra => ({ pose: 'shy', event: 'Message', line: '想你了', ts: NOW / 1000 - 5, client: 'myapp', id: 'm1', ...extra })

test('点开后演多久：4 秒 + 每个字 0.25 秒，最少 8 秒、最多 15 秒', () => {
  assert.equal(holdMs(''), 8000)
  assert.equal(holdMs('一二三四五六七八'), 8000)                 // 4 + 2 = 6 → 最少 8
  assert.equal(holdMs('一'.repeat(16)), 8000)                     // 4 + 4 = 8
  assert.equal(holdMs('一'.repeat(20)), 9000)                     // 20 个字（发的一方的上限）
  assert.equal(holdMs('一'.repeat(24)), 10000)
  assert.equal(holdMs('一'.repeat(100)), 15000)
  assert.equal(holdMs('😀'.repeat(24)), 10000)                    // 按字数，不按 UTF-16 长度
  assert.equal(holdMs(null), 8000)
})

test('收下：带了话就说这句，保底按这句算', () => {
  assert.deepEqual(accept({ character: 'aria', s: msg(), characters, seen: [], pick: first }),
    { id: 'm1', pose: 'shy', line: '想你了', holdMs: 8000 })
})

test('没带话：从她的 lines[pose] 里挑，没有就不说话', () => {
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined }), characters, seen: [], pick: first }).line, '嗯……')
  assert.equal(accept({ character: 'aria', s: msg({ line: '  ' }), characters, seen: [], pick: first }).line, '嗯……')
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined, pose: 'hum' }), characters, seen: [], pick: first }).line, '啦啦～')
  const none = accept({ character: 'aria', s: msg({ line: undefined, pose: 'nod' }), characters, seen: [], pick: first })
  assert.equal(none.line, '')
  assert.equal(none.holdMs, 8000)
  assert.equal(accept({ character: 'aria', s: msg({ line: undefined, pose: 'wave' }), characters, seen: [], pick: first }).line, '')
})

test('不收：不是 Message、角色不存在或是彩蛋、没有姿态、id 收过了、超过 24 小时的旧行', () => {
  const skip = (character, s, seen = []) => accept({ character, s, characters, seen, pick: first, nowMs: NOW }).skip
  assert.equal(skip('aria', msg({ event: 'PreToolUse' })), 'not-message')
  assert.equal(skip('aria', null), 'not-message')
  assert.equal(skip('nobody', msg()), 'no-character')
  assert.equal(skip('egg-aria', msg()), 'no-character')
  assert.equal(skip('constructor', msg()), 'no-character')   // 原型上的名字不算角色
  assert.equal(skip('aria', msg({ pose: '' })), 'no-pose')
  assert.equal(skip('aria', msg({ pose: 3 })), 'no-pose')
  assert.equal(skip('aria', msg(), ['m0', 'm1']), 'seen')
  assert.equal(skip('aria', msg({ id: 'm2' }), ['m0', 'm1']), undefined)
  assert.equal(skip('aria', msg({ ts: NOW / 1000 - 24 * 3600 - 1 })), 'expired')
  assert.equal(skip('aria', msg({ ts: NOW / 1000 - 24 * 3600 + 60 })), undefined)
  assert.equal(skip('aria', msg({ ts: undefined })), undefined)            // 没带时间：当刚到
})

test('同一个 id 只收一次：记下收过的，只留最近几条（比 messages.jsonl 的 50 行多）', () => {
  assert.ok(SEEN_KEEP >= 100, 'SEEN_KEEP ' + SEEN_KEEP)
  let seen = []
  const play = s => { const m = accept({ character: 'aria', s, characters, seen, pick: first, nowMs: NOW }); if (!m.skip) seen = remember(seen, m.id); return !m.skip }
  assert.equal(play(msg()), true)
  assert.equal(play(msg()), false)              // 发的一方重写了同一条
  assert.equal(play(msg({ id: 'm2' })), true)
  assert.deepEqual(seen, ['m1', 'm2'])
  assert.deepEqual(remember(seen, ''), seen)     // 没有 id 的不记（每次都演，靠外壳只在文件变了时读）
  for (let i = 0; i < SEEN_KEEP + 5; i++) seen = remember(seen, 'x' + i)
  assert.equal(seen.length, SEEN_KEEP)
  assert.equal(seen.at(-1), 'x' + (SEEN_KEEP + 4))
})

// ---- 挂在谁身上、没点开的队列、临时那只什么时候走、反馈记到哪 ----
const ME = require('../app/web/message-event.js')

test('挂在谁身上：主桌宠就是她 → 主桌宠；已有一只额外的她 → 那只；正被叫来 → 登场时挂；都没有 → 临时叫一只', () => {
  const pets = [{ id: 'bea@gather', character: 'bea' }, { id: 'gpt@codex', character: 'gpt' }]
  assert.deepEqual(ME.route({ character: 'aria', main: 'aria', pets, gathered: [] }), { on: 'main' })
  assert.deepEqual(ME.route({ character: 'bea', main: 'aria', pets, gathered: ['bea'] }), { on: 'pet', id: 'bea@gather' })
  assert.deepEqual(ME.route({ character: 'gpt', main: 'aria', pets, gathered: [] }), { on: 'pet', id: 'gpt@codex' })   // 干活冒出来的那只也算
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets, gathered: ['cat'] }), { on: 'pending' })
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets, gathered: [] }), { on: 'call' })
  assert.deepEqual(ME.route({ character: 'cat', main: 'aria', pets: undefined, gathered: undefined }), { on: 'call' })
})

const item = (id, extra) => ME.queueItem({ character: 'aria', client: 'myapp', m: { id, pose: 'shy', line: '想你了', holdMs: 8000 }, s: msg({ id }), nowMs: NOW, ...extra })

test('队列里的一项：时间取发的一方的 ts（不晚于现在），没有就是收到的时间', () => {
  assert.deepEqual(item('m1'), { character: 'aria', client: 'myapp', id: 'm1', pose: 'shy', line: '想你了', holdMs: 8000, at: NOW - 5000 })
  assert.equal(ME.queueItem({ character: 'aria', client: 'x', m: { id: '', pose: 'shy', line: '', holdMs: 8000 }, s: { ts: undefined }, nowMs: NOW }).at, NOW)
  assert.equal(ME.queueItem({ character: 'aria', client: 'x', m: { id: '', pose: 'shy', line: '', holdMs: 8000 }, s: { ts: NOW / 1000 + 600 }, nowMs: NOW }).at, NOW)   // 发的一方时钟快了
  assert.equal(ME.queueItem({ character: 'aria', client: 3, m: { id: '', pose: 'shy', line: '', holdMs: 8000 }, s: {}, nowMs: NOW }).client, '')
})

test('进队、条数、点开最早那条（先到先演），同一个 id 不进两次', () => {
  let q = []
  q = ME.enqueue(q, item('m1'))
  q = ME.enqueue(q, { ...item('b1'), character: 'bea' })
  q = ME.enqueue(q, item('m2'))
  assert.equal(ME.enqueue(q, item('m1')), q)                    // 同一条又来：不变
  assert.equal(ME.enqueue(q, { ...item(''), id: '' }).length, 4) // 没 id 的总是进
  assert.equal(ME.unreadOf(q, 'aria'), 2)
  assert.equal(ME.unreadOf(q, 'bea'), 1)
  assert.equal(ME.unreadOf(q, 'cat'), 0)
  let r = ME.takeFirst(q, 'aria')
  assert.equal(r.item.id, 'm1')
  assert.deepEqual(r.queue.map(x => x.id), ['b1', 'm2'])
  r = ME.takeFirst(r.queue, 'aria')
  assert.equal(r.item.id, 'm2')
  assert.equal(ME.takeFirst(r.queue, 'aria').item, null)
  // 最多留 QUEUE_MAX 条，多了丢最早的
  let big = []
  for (let i = 0; i < ME.QUEUE_MAX + 3; i++) big = ME.enqueue(big, item('x' + i))
  assert.equal(big.length, ME.QUEUE_MAX)
  assert.equal(big[0].id, 'x3')
})

test('提示：一条是「…」，不止一条是「…N」', () => {
  assert.equal(ME.hintText(0), '')
  assert.equal(ME.hintText(1), '…')
  assert.equal(ME.hintText(2), '…2')
  assert.equal(ME.hintText(3), '…3')
})

test('读回来 / 定时看：过了 24 小时、格式不对、角色没了或是彩蛋的丢掉；没有要丢的原样返回', () => {
  const q = [item('m1'), { ...item('m2'), at: NOW - ME.QUEUE_KEEP_MS - 1 }, { ...item('e1'), character: 'egg-aria' }, { ...item('n1'), character: 'nobody' },
             { ...item('bad'), pose: '' }, null, 'x', { ...item('m3'), at: NOW - ME.QUEUE_KEEP_MS }]
  assert.deepEqual(ME.pruneQueue(q, { nowMs: NOW, characters }).map(x => x.id), ['m1', 'm3'])
  assert.deepEqual(ME.pruneQueue(q, { nowMs: NOW }).map(x => x.id), ['m1', 'e1', 'n1', 'm3'])   // 不给角色清单就不看角色
  const ok = [item('m1')]
  assert.equal(ME.pruneQueue(ok, { nowMs: NOW, characters }), ok)
  assert.deepEqual(ME.pruneQueue(null, { nowMs: NOW }), [])
  assert.deepEqual(ME.pruneQueue({ a: 1 }, { nowMs: NOW }), [])
  // keep 的不过期（纪念日台词）；角色没了照丢。外部消息带 keep 不认
  const kept = { ...item('k1'), at: NOW - 30 * ME.QUEUE_KEEP_MS, keep: true }
  assert.deepEqual(ME.pruneQueue([kept, { ...kept, id: 'k2', character: 'nobody' }], { nowMs: NOW, characters }).map(x => x.id), ['k1'])
  assert.equal(ME.queueItem({ character: 'aria', client: 'x', m: { id: 'a', pose: 'shy', line: '', holdMs: 8000 }, s: { keep: true }, nowMs: NOW }).keep, undefined)
})

const run = (visit, steps, start = 0) => {   // steps: [[经过的毫秒, 没点开几条, 正在演]]
  let now = start, out = []
  for (const [dt, unread, playing] of steps) { now += dt; const r = ME.visitTick(visit, { nowMs: now, unread, playing }); visit = r.visit; out.push(r) }
  return { visit, out, now }
}

test('临时那只：有没点开的、或正在演，一直等，不计时（等一整天也不走）', () => {
  const v = ME.newVisit({ character: 'aria' })
  let r = run(v, Array(17280).fill([5000, 1, false]))   // 一整天，每 5 秒看一次
  assert.ok(!r.out.some(x => x.leave))
  r = run(r.visit, Array(3).fill([5000, 0, true]), r.now)   // 正在演最后一条
  assert.ok(!r.out.some(x => x.leave))
  assert.equal(r.visit.quietSince, null)
})

test('临时那只：全部点开、演完后 20 秒走；演完时记下的时间算起', () => {
  let v = ME.quietVisit(ME.newVisit({ character: 'aria' }), 1000)   // 1 秒时最后一条演完
  assert.equal(ME.visitTick(v, { nowMs: 20_999, unread: 0, playing: false }).leave, false)
  assert.equal(ME.visitTick(v, { nowMs: 21_000, unread: 0, playing: false }).leave, true)
  // 没人记下演完的时间：第一次看到没有要等的那一刻起算
  const r = run(ME.newVisit({ character: 'aria' }), [[5000, 0, false], [5000, 0, false], [5000, 0, false], [5000, 0, false], [5000, 0, false]])
  assert.deepEqual(r.out.map(x => x.leave), [false, false, false, false, true])
  // 等着走的时候又来一条：重新一直等
  v = ME.visitTick(v, { nowMs: 10_000, unread: 1, playing: false }).visit
  assert.equal(v.quietSince, null)
  assert.equal(ME.visitTick(v, { nowMs: 100_000, unread: 1, playing: false }).leave, false)
})

test('临时那只：全部点开后被摸 / 戳，从最后一下再算 20 秒', () => {
  let v = ME.quietVisit(ME.newVisit({ character: 'aria' }), 0)
  v = ME.quietVisit(v, 15_000)   // 15 秒时摸了一下
  assert.equal(ME.visitTick(v, { nowMs: 21_000, unread: 0, playing: false }).leave, false)
  assert.equal(ME.visitTick(v, { nowMs: 35_000, unread: 0, playing: false }).leave, true)
})

test('反馈记到哪：写了 reportTo 总是记到它（有消息就填 id）；没写只在有那条消息时记到它的客户端；点开（read）同一套', () => {
  const msg = { client: 'demo', id: 'm1' }
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: 'otherapp', message: msg }), { client: 'otherapp', message_id: 'm1' })
  assert.deepEqual(ME.reactionTarget({ action: 'poke', reportTo: 'otherapp', message: null }), { client: 'otherapp', message_id: '' })
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: undefined, message: msg }), { client: 'demo', message_id: 'm1' })
  assert.deepEqual(ME.reactionTarget({ action: 'pat', reportTo: '', message: { client: 'demo', id: '' } }), { client: 'demo', message_id: '' })
  assert.deepEqual(ME.reactionTarget({ action: 'read', reportTo: undefined, message: msg }), { client: 'demo', message_id: 'm1' })
  assert.deepEqual(ME.reactionTarget({ action: 'read', reportTo: 'otherapp', message: msg }), { client: 'otherapp', message_id: 'm1' })
  assert.equal(ME.reactionTarget({ action: 'pat', reportTo: undefined, message: null }), null)
  assert.equal(ME.reactionTarget({ action: 'drag', reportTo: 'otherapp', message: msg }), null)
  assert.equal(ME.reactionTarget({ action: 'pat', reportTo: 3, message: null }), null)
})
