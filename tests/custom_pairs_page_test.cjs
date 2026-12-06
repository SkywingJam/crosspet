// 自定义角色写的每对台词（pairs）和起始心数（bond）在主桌宠页面里：两只都在场、都闲着时按现有节奏说自己写的台词，
// 按起始心数选档；起始心数只用于展示和挑台词，存储里的好感记账不变，也不演「关系升级」。
//   node tests/custom_pairs_page_test.cjs
'use strict'
const { makePage, WEB } = require('./page_harness.cjs')
const path = require('path')
const POSES = ['idle', 'thinking', 'listening', 'writing', 'happy', 'surprised', 'pat', 'sleeping']
const frames = id => Object.fromEntries(POSES.map(p => [p, [`${id}/${p}.webp`]]))
const manifest = () => ({ characters: {
  aria: { name: 'Aria', greeting: 'hi', lines: {}, poses: frames('aria'), bond: { bea: 10 },
    pairs: { bea: [[[['self', '低档的话'], ['other', '嗯']]], [[['self', '中档的话'], ['other', '嗯']]], [[['self', '姐姐在呢', 'shy'], ['other', '嘿嘿']]]] } },
  bea: { name: 'Bea', greeting: 'hi', lines: {}, poses: frames('bea'),
    pairs: { aria: [[], [], [[['self', '靠一会儿'], ['other', '好']]]] } },
} })
async function page() {
  const e = makePage()
  e.run(`init(${JSON.stringify(manifest())})`)
  await e.advance(1000)
  if (e.state().charId !== 'aria') { e.run(`setCharacter('aria', true)`); await e.advance(1000) }
  e.run(`gather()`)   // 右键「集合」：bea 也站出来
  await e.advance(1500)
  return e
}
function assert(c, msg) { if (!c) throw Error(msg) }
const HIGH = ['姐姐在呢', '靠一会儿']

const cases = [
  ['custom_pair_speaks_its_own_lines_at_the_bond_tier', async e => {
    e.run(`pageHidden = false; Math.random = () => 0; pairChatAt = 0; tryPairChat()`)
    await e.advance(40000)
    const chats = e.run(`noteStore().chats`) || []
    assert(chats.length === 1, 'chats: ' + JSON.stringify(chats))
    assert(HIGH.includes(chats[0].lines[0][1]), 'not the 8–10 hearts tier: ' + JSON.stringify(chats[0]))
    const speakers = chats[0].lines.map(l => l[0]).sort().join()
    assert(speakers === 'aria,bea', 'speakers: ' + speakers)
    // 跟以前一样：额外那只的台词交给外壳转
    assert(e.msgs().some(m => m.companionCall?.fn === 'chat'), 'companion never spoke')
  }],
  ['every_segment_of_the_tier_can_come_up', async e => {
    const seen = new Set()
    for (let i = 0; i < 6; i++) {
      e.run(`pageHidden = false; speakingUntil = 0; pairChatAt = 0; pairChatRecent.length = 0; { let k = 0; Math.random = () => (k++ < 2 ? 0 : ${i / 6}) }; tryPairChat()`)
      await e.advance(40000)
    }
    for (const c of e.run(`noteStore().chats`) || []) seen.add(c.lines[0][1])
    assert(HIGH.every(x => seen.has(x)) && seen.size === 2, 'seen: ' + [...seen])
  }],
  ['bond_shows_in_settings_but_the_ledger_is_unchanged', async e => {
    e.run(`friendAward([['aria', 'bea']], 'together')`)
    const rows = e.msgs().filter(m => m.friendship).at(-1)?.friendship
    assert(rows && rows.length === 1 && rows[0].hearts === 10, 'settings rows: ' + JSON.stringify(rows))
    const stored = JSON.parse(e.run(`localStorage.getItem('crosspet-friendship')`))
    assert(stored['aria+bea'].points === 1, 'ledger changed: ' + JSON.stringify(stored))
    // 起始心数里已经有的关系不演升级，也不往记录里写 shown
    e.run(`pageHidden = false; Math.random = () => 0.99; pairChatAt = 0; tryPairChat()`)
    await e.advance(1000)
    const after = JSON.parse(e.run(`localStorage.getItem('crosspet-friendship')`))
    assert(!after['aria+bea'].shown, 'level-up played: ' + JSON.stringify(after))
    assert(!(e.run(`noteStore().chats`) || []).length, 'something was said without the dice')
  }],
  ['busy_one_keeps_them_quiet', async e => {
    e.run(`pageHidden = false; Math.random = () => 0; pairChatAt = 0; friendWorking.bea = true; tryPairChat()`)
    await e.advance(40000)
    assert(!(e.run(`noteStore().chats`) || []).length, 'spoke while bea was busy')
  }],
]

;(async () => {
  const failures = []
  for (const [name, fn] of cases) {
    const e = await page()
    try {
      await fn(e)
      if (e.errors.length) throw Error(`page errors: ${JSON.stringify(e.errors)}`)
    } catch (err) { failures.push({ name, error: err.message }) }
  }
  console.log(JSON.stringify({ file: path.join(WEB, 'index.html'), passed: cases.length - failures.length, failed: failures.length, failures }, null, 2))
  if (failures.length) process.exitCode = 1
})()
