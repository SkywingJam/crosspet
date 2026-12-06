// 外部消息（event: "Message"）在页面里怎么演：主桌宠不换；主桌宠就是她就在主桌宠身上演，桌面上没有她就临时叫出一只，
// 那只登场时演这条、被理了 20 秒后走、没人理时你在用电脑满 3 分钟走、你回来时再说一遍；摸头 / 戳的反馈记录。
// 跑的是 app/web/index.html 里整段真实脚本（page_harness.cjs），DOM 和时钟是假的；外壳那一半（读文件、开窗口）只看页面发给外壳的消息。
//   node tests/message_page_test.cjs
'use strict'
const { makePage, WEB } = require('./page_harness.cjs')
const path = require('path')

const POSES = ['idle', 'thinking', 'writing', 'happy', 'shy', 'hum', 'sleeping', 'tired', 'surprised', 'pat', 'bye']
const frames = (id, list) => Object.fromEntries(list.map(p => [p, [`${id}/${p}.webp`]]))
function manifest() {
  return { characters: {
    gpt: { name: 'GPT', greeting: 'GPT hello', lines: {}, poses: frames('gpt', POSES) },
    aria: { name: 'Aria', greeting: 'Aria hello', lines: { hum: ['啦啦～'] }, poses: frames('aria', POSES) },
    bea: { name: 'Bea', greeting: 'Bea hello', lines: {}, poses: frames('bea', POSES), reportTo: 'regen' },
  } }
}
async function fresh(main = 'gpt') {
  const e = makePage()
  e.run(`init(${JSON.stringify(manifest())})`)
  await e.advance(1000)
  e.run(`setCharacter(${JSON.stringify(main)}, true)`)
  await e.advance(1000)
  return e
}
const msg = extra => JSON.stringify({ pose: 'shy', event: 'Message', line: '想你了', ts: 1, client: 'regeneration', id: 'm1', ...extra })
const deliver = (e, character, s) => e.run(`playMessage(${JSON.stringify(character)}, ${s}, 'regeneration')`)
const since = (e, n) => e.msgs().slice(n)
const lists = ms => ms.filter(m => m.companions).map(m => m.companions)
const leaves = ms => ms.filter(m => m.companionLeave).map(m => m.companionLeave)
const shows = ms => ms.filter(m => m.companionCall?.fn === 'showMessage').map(m => m.companionCall)
const reactions = ms => ms.filter(m => m.reaction).map(m => m.reaction)
function assert(c, m) { if (!c) throw Error(m) }
// 叫出一只临时的 aria，等她进了名单
async function visitor(e, extra) {
  const r = deliver(e, 'aria', msg(extra))
  assert(r === 'call', 'route: ' + r)
  await e.advance(100)
}

const cases = [
  ['message_for_the_main_character_plays_on_the_main_pet', async e => {
    const r = deliver(e, 'gpt', msg())
    assert(r === 'main', 'route: ' + r)
    const s = e.state()
    assert(s.charId === 'gpt' && s.pose === 'shy' && s.bubble === '想你了', 'state: ' + JSON.stringify(s))
    assert(!lists(e.msgs()).length, 'companions were sent for a main-pet message')
  }],
  ['ai_states_during_the_message_do_not_interrupt_then_back_to_normal', async e => {
    deliver(e, 'gpt', msg())
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(3000)
    assert(e.state().pose === 'shy' && e.state().bubble === '想你了', 'interrupted: ' + JSON.stringify(e.state()))
    await e.advance(3500)
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(100)
    assert(e.state().pose === 'writing' && e.state().bubble === '', 'after the message: ' + JSON.stringify(e.state()))
  }],
  ['absent_character_comes_as_a_visitor_and_the_main_pet_stays', async e => {
    const n = e.msgs().length
    await visitor(e)
    const s = e.state()
    assert(s.charId === 'gpt' && s.bubble !== '想你了', 'main pet changed: ' + JSON.stringify(s))
    const l = lists(since(e, n))
    const pet = l[0]?.find(p => p.character === 'aria')
    assert(pet && pet.id === 'aria@gather', 'companions: ' + JSON.stringify(l))
    assert(JSON.stringify(pet.message) === JSON.stringify({ pose: 'shy', line: '想你了', holdMs: 6000 }), 'message: ' + JSON.stringify(pet))
    assert(since(e, n).some(m => m.gathering === true), 'menu not told about gathering')
    // 临时叫的不存：重启后不叫回来
    assert(!JSON.parse(e.run(`localStorage.getItem('crosspet-gathered')`) || '[]').includes('aria'), 'visitor was persisted')
  }],
  ['new_message_while_she_stands_plays_on_the_same_one_and_ids_play_once', async e => {
    await visitor(e)
    const n = e.msgs().length
    assert(deliver(e, 'aria', msg({ id: 'm2', line: '还在呢', pose: 'hum' })) === 'pet', 'second route')
    assert(JSON.stringify(shows(since(e, n))) === JSON.stringify([{ id: 'aria@gather', fn: 'showMessage', args: ['hum', '还在呢', 6000] }]), 'calls: ' + JSON.stringify(since(e, n)))
    assert(deliver(e, 'aria', msg({ id: 'm2' })) === 'seen', 'same id played twice')
  }],
  ['touched_visitor_leaves_20s_later_and_the_reaction_carries_the_message_id', async e => {
    await visitor(e)
    await e.advance(10_000)
    const n = e.msgs().length
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(JSON.stringify(reactions(since(e, n))) === JSON.stringify([{ client: 'regeneration', character: 'aria', action: 'pat', message_id: 'm1' }]), 'reaction: ' + JSON.stringify(since(e, n)))
    await e.advance(15_000)
    assert(!leaves(since(e, n)).length, 'left too early')
    await e.advance(10_000)   // 每 5 秒看一次：20～25 秒之间走
    assert(JSON.stringify(leaves(since(e, n))) === '["aria@gather"]', 'leaves: ' + JSON.stringify(leaves(since(e, n))))
    // 走了以后：同一个窗口 id 不再带着那条消息（没写 reportTo 就不记）
    const m = e.msgs().length
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(!reactions(since(e, m)).length, 'reaction after she left')
  }],
  ['untouched_visitor_leaves_after_3_minutes_of_use_and_waits_while_you_are_away', async e => {
    await visitor(e)
    e.run(`setUserIdle(3)`)
    const n = e.msgs().length
    await e.advance(150_000)
    e.run(`setUserIdle(200)`)   // 你走开了
    await e.advance(20 * 60_000)
    assert(!leaves(since(e, n)).length, 'left while you were away')
    assert(!shows(since(e, n)).length, 'repeated while you were away')
    e.run(`setUserIdle(1)`)     // 回来了：气泡早收了，再说一遍
    await e.advance(5_000)
    const again = shows(since(e, n))
    assert(again.length === 1 && again[0].args[1] === '想你了', 'repeat: ' + JSON.stringify(again))
    await e.advance(25_000)
    assert(!leaves(since(e, n)).length, 'left before 3 minutes of use')
    await e.advance(10_000)
    assert(JSON.stringify(leaves(since(e, n))) === '["aria@gather"]', 'did not leave: ' + JSON.stringify(leaves(since(e, n))))
    assert(shows(since(e, n)).length === 1, 'repeated more than once')
  }],
  ['calling_her_yourself_turns_the_visitor_into_yours', async e => {
    await visitor(e)
    assert(e.run(`callCompanion('aria')`) === true, 'callCompanion refused')
    const n = e.msgs().length
    await e.advance(10 * 60_000)
    assert(!leaves(since(e, n)).length, 'your own companion left on the visitor timer')
    assert(JSON.parse(e.run(`localStorage.getItem('crosspet-gathered')`)).includes('aria'), 'not saved as yours')
  }],
  ['message_for_your_own_companion_plays_there_without_timers', async e => {
    e.run(`callCompanion('aria')`)
    await e.advance(100)
    const n = e.msgs().length
    assert(deliver(e, 'aria', msg()) === 'pet', 'route')
    assert(shows(since(e, n)).length === 1, 'not shown on her')
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    await e.advance(10 * 60_000)
    assert(!leaves(since(e, n)).length, 'your own companion left')
    assert(reactions(since(e, n))[0]?.message_id === 'm1', 'reaction: ' + JSON.stringify(reactions(since(e, n))))
  }],
  ['send_home_and_dismiss_end_the_visit', async e => {
    await visitor(e)
    e.run(`sendHome('aria@gather')`)
    await e.advance(100)
    assert(JSON.stringify(leaves(e.msgs())) === '["aria@gather"]', 'send home')
    assert(e.run(`Object.keys(visits).length`) === 0, 'visit kept after send home')
    const f = await fresh()
    await visitor(f)
    f.run(`dismiss()`)
    await f.advance(3000)
    assert(JSON.stringify(leaves(f.msgs())) === '["aria@gather"]', 'dismiss')
    assert(f.run(`Object.keys(visits).length`) === 0, 'visit kept after dismiss')
  }],
  ['report_to_records_every_touch_and_the_main_message_id_until_she_is_switched_away', async e => {
    e.run(`setCharacter('bea', true)`)
    await e.advance(1000)
    let n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(JSON.stringify(reactions(since(e, n))) === JSON.stringify([{ client: 'regen', character: 'bea', action: 'pat', message_id: '' }]), 'no message: ' + JSON.stringify(since(e, n)))
    deliver(e, 'bea', msg({ id: 'b1' }))
    n = e.msgs().length
    e.run(`handleClick('poke')`)
    assert(reactions(since(e, n))[0]?.message_id === 'b1', 'with message: ' + JSON.stringify(reactions(since(e, n))))
    e.run(`setCharacter('gpt', true)`); await e.advance(1000)
    e.run(`setCharacter('bea', true)`); await e.advance(1000)
    n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(reactions(since(e, n))[0]?.message_id === '', 'message id kept after switching away: ' + JSON.stringify(reactions(since(e, n))))
    // 额外那只（外壳转来）也记
    n = e.msgs().length
    e.run(`noteTouch('bea', 'poke', 'bea@codex')`)
    assert(reactions(since(e, n))[0]?.client === 'regen', 'companion with reportTo not recorded')
  }],
  ['no_report_to_and_no_message_records_nothing', async e => {
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`handleClick('poke')`)
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(!reactions(since(e, n)).length, 'recorded: ' + JSON.stringify(reactions(since(e, n))))
  }],
  ['clicks_on_an_egg_are_not_touches', async e => {
    e.run(`setCharacter('bea', true)`)
    await e.advance(1000)
    e.run(`egg = { host: 'bea' }; catchEgg = () => {}`)
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`egg = null`)
    assert(!reactions(since(e, n)).length, 'egg catch recorded')
  }],
  ['unknown_character_is_ignored', async e => {
    assert(deliver(e, 'nobody', msg()) === 'no-character', 'result')
    assert(!lists(e.msgs()).length, 'called someone')
  }],
  ['companion_pages_do_not_route_messages', async e => {
    e.run(`role = 'companion'`)
    assert(e.run(`playMessage('aria', ${msg({ id: 'm5' })}, 'regeneration')`) === 'companion', 'companion accepted')
  }],
]

// 额外那只的页面：登场时演 setRole 带来的那条、不打招呼；showMessage 在她身上演；被摸 / 戳告诉外壳 patted / poked
async function companionPage(message) {
  const e = makePage()
  e.run(`setRole('companion', ${JSON.stringify({ id: 'aria@gather', key: 'aria@gather', character: 'aria', client: null, label: '', ...(message ? { message } : {}) })})`)
  e.run(`init(${JSON.stringify(manifest())})`)
  e.run(`setCharacter('aria')`)
  await e.advance(500)
  return e
}
const companionCases = [
  ['arrives_playing_the_message_instead_of_greeting', async () => {
    const e = await companionPage({ pose: 'shy', line: '想你了', holdMs: 6000 })
    const s = e.state()
    assert(s.charId === 'aria' && s.pose === 'shy' && s.bubble === '想你了', 'state: ' + JSON.stringify(s))
    assert(!e.says().some(x => x.line === 'Aria hello' || x.line === 'Aria到！'), 'greeted: ' + JSON.stringify(e.says()))
    await e.advance(6000)
    assert(e.state().bubble === '' && e.state().pose === 'idle', 'after: ' + JSON.stringify(e.state()))
    return e
  }],
  ['without_a_message_she_arrives_as_before', async () => {
    const e = await companionPage(null)
    // 集合来的窗口（<角色>@gather）照旧说「（名字）到！」
    assert(e.says().some(x => x.line === 'Aria到！') && !e.says().some(x => x.line === '想你了'), 'arrival: ' + JSON.stringify(e.says()))
    return e
  }],
  ['show_message_plays_on_her', async () => {
    const e = await companionPage(null)
    await e.advance(3000)
    assert(e.run(`showMessage('hum', '还在呢', 6000)`) === true, 'refused')
    assert(e.state().pose === 'hum' && e.state().bubble === '还在呢', 'state: ' + JSON.stringify(e.state()))
    return e
  }],
  ['pat_and_poke_are_told_as_patted_poked', async () => {
    const e = await companionPage(null)
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`handleClick('poke')`)
    const sent = e.msgs().slice(n)
    assert(sent.some(m => m.patted) && sent.some(m => m.poked) && !sent.some(m => m.reaction), 'sent: ' + JSON.stringify(sent))
    return e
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
  for (const [name, fn] of companionCases) {
    try {
      const e = await fn()
      if (e.errors.length) throw Error(`page errors: ${JSON.stringify(e.errors)}`)
    } catch (err) { failures.push({ name: 'companion:' + name, error: err.message }) }
  }
  const total = cases.length + companionCases.length
  console.log(JSON.stringify({ file: path.join(WEB, 'index.html'), passed: total - failures.length, failed: failures.length, failures }, null, 2))
  if (failures.length) process.exitCode = 1
})()
