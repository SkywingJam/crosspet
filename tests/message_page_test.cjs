// 外部消息（event: "Message"）在主桌宠页面里怎么演：换成她之后演姿态、说那句话，保底时间里 AI 的状态不打断，之后回到常态。
// 跑的是 app/web/index.html 里整段真实脚本（page_harness.cjs），DOM 和时钟是假的；外壳那一半（读文件、换角色）照外壳的顺序模拟：
// 先 playMessage，收下了再 setCharacter（外壳的 switchTo）。
//   node tests/message_page_test.cjs
'use strict'
const { makePage, WEB } = require('./page_harness.cjs')
const path = require('path')

const POSES = ['idle', 'thinking', 'writing', 'happy', 'shy', 'hum', 'sleeping', 'tired', 'surprised', 'pat']
const frames = (id, list) => Object.fromEntries(list.map(p => [p, [`${id}/${p}.webp`]]))
function manifest() {
  return { characters: {
    gpt: { name: 'GPT', greeting: 'GPT hello', lines: {}, poses: frames('gpt', POSES) },
    aria: { name: 'Aria', greeting: 'Aria hello', lines: { hum: ['啦啦～'] }, poses: frames('aria', POSES) },
  } }
}
async function fresh() {
  const e = makePage()
  e.run(`init(${JSON.stringify(manifest())})`)
  await e.advance(1000)
  e.run(`setCharacter('gpt', true)`)
  await e.advance(1000)
  return e
}
const msg = extra => JSON.stringify({ pose: 'shy', event: 'Message', line: '想你了', ts: 1, client: 'regeneration', id: 'm1', ...extra })
// 外壳的做法：playMessage 收下（返回毫秒数）才换角色
function deliver(e, character, s) {
  const r = e.run(`playMessage(${JSON.stringify(character)}, ${s})`)
  if (typeof r === 'number' && e.run('charId') !== character) e.run(`setCharacter(${JSON.stringify(character)})`)
  return r
}
function assert(c, msg) { if (!c) throw Error(msg) }

const cases = [
  ['switches_to_her_plays_pose_and_says_the_line', async e => {
    const r = deliver(e, 'aria', msg())
    assert(r === 6000, 'hold ms: ' + r)
    await e.advance(500)
    const s = e.state()
    assert(s.charId === 'aria' && s.pose === 'shy', 'state: ' + JSON.stringify(s))
    assert(s.bubble === '想你了', 'bubble: ' + s.bubble)
    assert(!e.says().some(x => x.line === 'Aria hello'), 'greeting was said: ' + JSON.stringify(e.says()))
  }],
  ['ai_states_during_hold_do_not_interrupt_then_rest', async e => {
    deliver(e, 'aria', msg())
    await e.advance(500)
    // 多模型宿主里没有对应角色的模型：由当前角色来演（current）。保底时间里不演
    e.run(`hook('current', 'writing', 'PreToolUse')`)
    await e.advance(3000)
    assert(e.state().pose === 'shy' && e.state().bubble === '想你了', 'interrupted during hold: ' + JSON.stringify(e.state()))
    e.run(`hook('current', 'happy', 'Stop')`)
    await e.advance(3000)   // 保底 6 秒到了
    const s = e.state()
    assert(s.charId === 'aria' && s.pose === 'idle' && s.bubble === '', 'after hold: ' + JSON.stringify(s))
    e.run(`hook('current', 'writing', 'PreToolUse')`)
    await e.advance(100)
    assert(e.state().pose === 'writing', 'not back to normal rules after hold: ' + e.state().pose)
  }],
  ['same_id_plays_once', async e => {
    deliver(e, 'aria', msg())
    await e.advance(7000)
    e.run(`setCharacter('gpt', true)`)
    await e.advance(500)
    const r = deliver(e, 'aria', msg())
    assert(r === 'seen', 'second delivery: ' + r)
    await e.advance(500)
    assert(e.state().charId === 'gpt', 'switched again for a seen id')
    assert(typeof deliver(e, 'aria', msg({ id: 'm2' })) === 'number', 'new id refused')
  }],
  ['current_character_plays_right_away_and_picks_her_line', async e => {
    e.run(`setCharacter('aria', true)`)
    await e.advance(1000)
    const r = deliver(e, 'aria', msg({ pose: 'hum', line: undefined, id: 'm3' }))
    assert(r === 6000, 'hold ms: ' + r)
    const s = e.state()
    assert(s.pose === 'hum' && s.bubble === '啦啦～', 'state: ' + JSON.stringify(s))
  }],
  ['unknown_character_is_ignored', async e => {
    const r = deliver(e, 'nobody', msg())
    assert(r === 'no-character', 'result: ' + r)
    await e.advance(500)
    assert(e.state().charId === 'gpt', 'switched for an unknown character')
  }],
  ['queued_message_expires_if_she_is_not_switched_in', async e => {
    e.run(`playMessage('aria', ${msg({ id: 'm4' })})`)   // 外壳收下后没换（比如被别的换走了）
    await e.advance(5000)
    e.run(`setCharacter('aria')`)
    await e.advance(500)
    const s = e.state()
    assert(s.pose !== 'shy' && s.bubble !== '想你了', 'stale message played late: ' + JSON.stringify(s))
  }],
  // 反馈记录：页面只告诉外壳「被摸头 / 戳了」（主桌宠 touched，额外那只 patted / poked），记不记、记到哪由外壳定（Reactions.swift，tests/reactions_mac.sh 测）
  ['pat_and_poke_on_the_main_pet_are_told_to_the_shell', async e => {
    deliver(e, 'aria', msg())
    await e.advance(500)
    const before = e.msgs().length
    e.run(`handleClick('pat', null, null)`)
    e.run(`handleClick('poke')`)
    e.run(`handleClick('drag')`)
    const touched = e.msgs().slice(before).filter(m => m.touched).map(m => m.touched)
    assert(JSON.stringify(touched) === '["pat","poke"]', 'touched: ' + JSON.stringify(touched))
  }],
  ['clicks_on_the_news_card_or_an_egg_are_not_touches', async e => {
    e.run(`egg = { host: 'gpt' }; catchEgg = () => {}`)
    const before = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`egg = null`)
    assert(!e.msgs().slice(before).some(m => m.touched), 'egg catch sent touched')
  }],
  ['companion_pages_tell_pats_and_pokes_as_patted_poked', async e => {
    e.run(`role = 'companion'`)
    const before = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`handleClick('poke')`)
    const sent = e.msgs().slice(before)
    assert(!sent.some(m => m.touched) && sent.some(m => m.patted) && sent.some(m => m.poked), 'companion: ' + JSON.stringify(sent))
  }],
  ['companion_pages_do_not_play_messages', async e => {
    e.run(`role = 'companion'`)
    assert(e.run(`playMessage('aria', ${msg({ id: 'm5' })})`) === 'companion', 'companion accepted')
  }],
]

;(async () => {
  const failures = []
  for (const [name, fn] of cases) {
    const e = await fresh()
    try {
      await fn(e)
      if (e.errors.length) throw Error(`page errors: ${JSON.stringify(e.errors)}`)
    } catch (err) { failures.push({ name, error: err.message }) }
  }
  console.log(JSON.stringify({ file: path.join(WEB, 'index.html'), passed: cases.length - failures.length, failed: failures.length, failures }, null, 2))
  if (failures.length) process.exitCode = 1
})()
