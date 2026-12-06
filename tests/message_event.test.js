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
