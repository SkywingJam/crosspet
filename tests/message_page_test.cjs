// 外部消息（event: "Message"）在页面里怎么演：到了先不演，挂在她身上的气泡显示「…」（几条没点开是「…N」）；点她 = 点开，
// 演最早那条、记一行 read；主桌宠不换，桌面上没有她就临时叫出一只，有没点开的一直等、全部点开演完 20 秒后走；
// 主桌宠 AI 在干活时不挂「…」；有没点开 / 正在演的不参与对话和反应；没点开的存 localStorage、重启读回来、24 小时丢；摸头 / 戳的反馈记录。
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
    bea: { name: 'Bea', greeting: 'Bea hello', lines: {}, poses: frames('bea', POSES), reportTo: 'otherapp' },
  } }
}
async function boot(e, main = 'gpt') {
  e.run(`init(${JSON.stringify(manifest())})`)
  await e.advance(1000)
  e.run(`setCharacter(${JSON.stringify(main)}, true)`)
  await e.advance(1000)
  return e
}
const fresh = main => boot(makePage(), main)
// 发一条：时间按页面的钟（ts 是秒），和 messages.jsonl 的一行一样
const deliver = (e, character, extra = {}) => e.run(`playMessage(${JSON.stringify(character)},
  Object.assign({ pose: 'shy', event: 'Message', line: '想你了', ts: Date.now() / 1000, client: 'myapp', id: 'm1' }, ${JSON.stringify(extra)}), 'myapp')`)
const since = (e, n) => e.msgs().slice(n)
const lists = ms => ms.filter(m => m.companions).map(m => m.companions)
const lastList = e => lists(e.msgs()).at(-1) || []
const petOf = (e, ch) => lastList(e).find(p => p.character === ch)
const leaves = ms => ms.filter(m => m.companionLeave).map(m => m.companionLeave)
const shows = ms => ms.filter(m => m.companionCall?.fn === 'showMessage').map(m => m.companionCall)
const reactions = ms => ms.filter(m => m.reaction).map(m => m.reaction)
const queue = e => JSON.parse(e.run(`localStorage.getItem('crosspet-message-queue')`) || 'null')
function assert(c, m) { if (!c) throw Error(m) }
const J = JSON.stringify
// 叫出一只临时的 aria，等她进了名单
async function visitor(e, extra) {
  const r = deliver(e, 'aria', extra)
  assert(r === 'call', 'route: ' + r)
  await e.advance(100)
}

// 纪念日（她自己写了台词的认识天数）：aria 写了 days100，bea 没写。firstMet 往前推 days 天
const DAY = 24 * 3600_000
async function anniversary({ days, main = 'gpt', ch = 'aria', pats = 0 }) {
  const e = makePage(), m = manifest()
  m.characters.aria.milestones = { days100: '一百天啦', pats100: '一百下' }
  const now = e.run('Date.now()')
  e.run(`restoreNotebook(${J({ v: 1, installedAt: 0, liveSince: now - 200 * DAY, backfilled: true, chars: { [ch]: { firstMet: now - days * DAY, minutes: 5, rounds: 0, workMs: 0, pats, milestones: { days7: 'x', days30: 'x' } } } })})`)
  e.run(`init(${J(m)})`)
  await e.advance(1000)
  e.run(`setCharacter(${J(main)}, true)`)
  e.run('setPageHidden(false)')   // 外壳说桌宠看得见；藏着时不看日子
  await e.advance(1000)
  return e
}
// 过好几天：中间藏着（看得见时特效逐帧跑，假时钟跑不动），最后两分钟露出来
async function skip(e, ms) {
  e.run('setPageHidden(true)')
  for (let left = ms - 120_000; left > 0; left -= 3600_000) await e.advance(Math.min(left, 3600_000))
  e.run('setPageHidden(false)'); await e.advance(120_000)
}
const noted = (e, ch) => JSON.parse(e.run(`localStorage.getItem('crosspet-notebook')`)).chars[ch].milestones

const cases = [
  ['an_anniversary_with_her_own_line_calls_her_out_and_waits_for_the_click', async () => {
    const e = await anniversary({ days: 99 })
    await e.advance(10 * 60_000)
    assert(!petOf(e, 'aria') && !queue(e)?.length, 'came a day early: ' + J(lastList(e)))
    await skip(e, DAY)
    let p = petOf(e, 'aria')
    assert(p && p.hint === 1, 'not called out with a hint: ' + J(lastList(e)))
    assert(e.state().charId === 'gpt', 'the main pet changed')
    assert(noted(e, 'aria').days100, 'not noted: ' + J(noted(e, 'aria')))
    assert(!e.msgs().some(m => J(m).includes('一百天啦')), 'said before the click')
    // 三天没点也不丢、不走，也不再来一条
    await skip(e, 3 * DAY)
    assert(petOf(e, 'aria')?.hint === 1 && queue(e).length === 1, 'after three days: ' + J([lastList(e), queue(e)]))
    const n = e.msgs().length
    assert(e.run(`openMessage('aria', ${J(petOf(e, 'aria').id)})`) === true, 'click not taken')
    const s = shows(since(e, n))[0]
    assert(s && s.args[0] === 'happy' && s.args[1] === '一百天啦', 'shown: ' + J(shows(since(e, n))))
    await e.advance(40_000)
    assert(leaves(since(e, n)).length === 1 && !queue(e).length, 'did not go home: ' + J(since(e, n).slice(-3)))
    await skip(e, DAY)
    assert(!queue(e).length && shows(since(e, n)).length === 1, 'came twice')
    if (e.errors.length) throw Error(J(e.errors))
  }],
  ['an_anniversary_survives_a_restart_unopened', async () => {
    const e = await anniversary({ days: 100 })
    await e.advance(61_000)
    assert(queue(e)?.length === 1, 'queue: ' + J(queue(e)))
    const item = queue(e)[0]
    const f = makePage()
    f.run(`localStorage.setItem('crosspet-message-queue', ${J(J([{ ...item, at: item.at - 5 * DAY }, { ...item, id: 'old', keep: undefined, at: item.at - 5 * DAY }]))})`)
    await boot(f)
    await f.advance(5000)
    assert(J(queue(f).map(x => x.id)) === J(['milestone-days100']) && petOf(f, 'aria')?.hint === 1, 'restored: ' + J([queue(f), lastList(f)]))
  }],
  ['an_anniversary_hangs_on_the_main_pet_when_it_is_her', async () => {
    const e = await anniversary({ days: 100, main: 'aria' })
    await e.advance(61_000)
    assert(e.state().charId === 'aria' && e.state().bubble === '…', 'state: ' + J(e.state()))
    e.run(`handleClick('pat')`)
    assert(e.state().bubble === '一百天啦', 'line: ' + J(e.state()))
  }],
  ['a_hidden_pet_waits_until_it_is_shown_again', async () => {
    const e = await anniversary({ days: 100 })
    e.run('setPageHidden(true)')
    await e.advance(10 * 60_000)
    assert(!queue(e)?.length && !noted(e, 'aria').days100, 'fired while hidden: ' + J(queue(e)))
    e.run('setPageHidden(false)')
    await e.advance(61_000)
    assert(queue(e)?.length === 1 && petOf(e, 'aria')?.hint === 1, 'after showing: ' + J([queue(e), lastList(e)]))
  }],
  ['an_anniversary_hangs_on_an_extra_pet_already_on_the_desktop', async () => {
    const e = await anniversary({ days: 99 })
    e.run(`summon('aria')`)
    await e.advance(5000)
    const id = petOf(e, 'aria')?.id
    assert(id && !petOf(e, 'aria').hint, 'aria out: ' + J(lastList(e)))
    await skip(e, DAY)
    assert(petOf(e, 'aria')?.id === id && petOf(e, 'aria').hint === 1 && queue(e).length === 1, 'hint: ' + J([lastList(e), queue(e)]))
  }],
  ['a_pat_just_after_midnight_does_not_take_the_anniversary_line', async () => {
    const e = await anniversary({ days: 100, main: 'aria' })
    e.run(`noteBump('aria', 'pats')`)   // 还没到每分钟那一下
    assert(queue(e)?.length === 1 && e.state().bubble === '…', 'state: ' + J([queue(e), e.state()]))
  }],
  ['pats100_is_still_said_on_the_spot_and_a_character_without_lines_gets_no_message', async () => {
    const e = await anniversary({ days: 10, main: 'aria', pats: 99 })
    e.run(`noteBump('aria', 'pats')`)
    assert(e.state().bubble === '一百下' && !queue(e)?.length, 'pats100: ' + J([e.state(), queue(e)]))
    const f = await anniversary({ days: 100, ch: 'bea' })
    await f.advance(5 * 60_000)
    assert(!petOf(f, 'bea') && !queue(f)?.length, 'bea: ' + J([lastList(f), queue(f)]))
  }],
  ['message_for_the_main_character_waits_with_a_hint_and_does_not_play', async e => {
    const n = e.msgs().length
    const r = deliver(e, 'gpt')
    assert(r === 'main', 'route: ' + r)
    let s = e.state()
    assert(s.charId === 'gpt' && s.pose === 'idle' && s.bubble === '…', 'state: ' + J(s))
    assert(!lists(since(e, n)).length && !reactions(since(e, n)).length, 'sent: ' + J(since(e, n)))
    // 一直挂着：不收、不哼歌、不睡着（15 分钟）
    await e.advance(15 * 60_000)
    s = e.state()
    assert(s.pose === 'idle' && s.bubble === '…', 'after 15 minutes: ' + J(s))
  }],
  ['a_sleeping_main_pet_wakes_to_show_the_hint', async e => {
    await e.advance(11 * 60_000)
    assert(e.state().pose === 'sleeping', 'not asleep: ' + J(e.state()))
    deliver(e, 'gpt')
    assert(e.state().pose === 'idle' && e.state().bubble === '…', 'state: ' + J(e.state()))
  }],
  ['two_unread_show_the_count_and_a_click_opens_the_earliest', async e => {
    deliver(e, 'gpt', { id: 'm1', line: '第一句', pose: 'shy' })
    deliver(e, 'gpt', { id: 'm2', line: '第二句', pose: 'hum' })
    assert(e.state().bubble === '…2', 'hint: ' + J(e.state()))
    let n = e.msgs().length
    e.run(`handleClick('pat')`)
    let s = e.state()
    assert(s.pose === 'shy' && s.bubble === '第一句', 'first: ' + J(s))
    assert(J(reactions(since(e, n))) === J([{ client: 'myapp', character: 'gpt', action: 'read', message_id: 'm1' }]), 'read: ' + J(since(e, n)))
    assert(!since(e, n).some(m => m.patted), 'counted as a pat')
    // 演着时再点：忽略（不打断、不记）
    await e.advance(3000)
    n = e.msgs().length
    e.run(`handleClick('pat')`); e.run(`handleClick('poke')`)
    assert(e.state().bubble === '第一句' && e.state().pose === 'shy', 'interrupted: ' + J(e.state()))
    assert(!reactions(since(e, n)).length, 'click during playback recorded: ' + J(since(e, n)))
    // 停 8 秒（最少）：演完回到「…」（还剩一条）
    await e.advance(4900)
    assert(e.state().bubble === '第一句', 'gone before 8 s: ' + J(e.state()))
    await e.advance(200)
    s = e.state()
    assert(s.pose === 'idle' && s.bubble === '…', 'back to the hint: ' + J(s))
    // 再点：演第二条
    n = e.msgs().length
    e.run(`handleClick('poke')`)
    assert(e.state().pose === 'hum' && e.state().bubble === '第二句', 'second: ' + J(e.state()))
    assert(reactions(since(e, n))[0]?.message_id === 'm2', 'second read: ' + J(reactions(since(e, n))))
    await e.advance(8100)
    assert(e.state().bubble === '' && e.state().pose === 'idle', 'after all: ' + J(e.state()))
    assert(J(queue(e)) === '[]', 'queue: ' + J(queue(e)))
    // 都点开了：单击就是摸头
    n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(e.state().pose === 'pat', 'pat after all read: ' + J(e.state()))
  }],
  ['long_lines_stay_up_to_15_seconds', async e => {
    deliver(e, 'gpt', { line: '一'.repeat(60) })
    e.run(`handleClick('pat')`)
    await e.advance(14_900)
    assert(e.state().bubble === '一'.repeat(60), 'gone early: ' + J(e.state()))
    await e.advance(200)
    assert(e.state().bubble === '', 'still up: ' + J(e.state()))
  }],
  ['main_pet_hides_the_hint_while_the_ai_works_and_shows_it_when_idle', async e => {
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(100)
    deliver(e, 'gpt')
    assert(e.state().pose === 'writing' && e.state().bubble !== '…', 'while working: ' + J(e.state()))
    await e.advance(5000)
    assert(e.state().bubble !== '…', 'hint shown while working: ' + J(e.state()))
    e.run(`hook('gpt', 'happy', 'Stop')`)
    await e.advance(6000)   // 开心 5 秒后回到常态
    assert(e.state().pose === 'idle' && e.state().bubble === '…', 'idle again: ' + J(e.state()))
    // 又开始干活：收起
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(3000)
    assert(e.state().pose === 'writing' && e.state().bubble !== '…', 'working again: ' + J(e.state()))
  }],
  ['a_click_while_the_ai_works_opens_and_ai_states_wait_until_it_ends', async e => {
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(100)
    deliver(e, 'gpt')
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(e.state().pose === 'shy' && e.state().bubble === '想你了', 'not opened: ' + J(e.state()))
    assert(reactions(since(e, n))[0]?.action === 'read', 'no read: ' + J(since(e, n)))
    e.run(`hook('gpt', 'thinking', 'PostToolUse')`)
    await e.advance(5000)
    assert(e.state().pose === 'shy' && e.state().bubble === '想你了', 'interrupted: ' + J(e.state()))
    await e.advance(3500)
    e.run(`hook('gpt', 'writing', 'PreToolUse')`)
    await e.advance(100)
    assert(e.state().pose === 'writing', 'after the message: ' + J(e.state()))
  }],
  ['absent_character_comes_as_a_visitor_with_a_hint_and_the_main_pet_stays', async e => {
    const n = e.msgs().length
    await visitor(e)
    const s = e.state()
    assert(s.charId === 'gpt' && s.bubble === '', 'main pet changed: ' + J(s))
    const pet = lists(since(e, n)).at(-1)?.find(p => p.character === 'aria')
    assert(pet && pet.id === 'aria@gather' && pet.hint === 1 && !('message' in pet), 'companions: ' + J(lists(since(e, n))))
    assert(!shows(since(e, n)).length, 'played on arrival: ' + J(since(e, n)))
    assert(since(e, n).some(m => m.gathering === true), 'menu not told about gathering')
    // 临时叫的不进集合名单
    assert(!JSON.parse(e.run(`localStorage.getItem('crosspet-gathered')`) || '[]').includes('aria'), 'visitor was persisted')
  }],
  ['new_message_while_she_stands_raises_the_count_and_ids_queue_once', async e => {
    await visitor(e)
    const n = e.msgs().length
    assert(deliver(e, 'aria', { id: 'm2', line: '还在呢', pose: 'hum' }) === 'pet', 'second route')
    assert(!shows(since(e, n)).length, 'played without a click')
    assert(petOf(e, 'aria')?.hint === 2, 'hint: ' + J(lastList(e)))
    assert(deliver(e, 'aria', { id: 'm2' }) === 'seen', 'same id queued twice')
    assert(petOf(e, 'aria')?.hint === 2, 'count changed: ' + J(lastList(e)))
  }],
  ['opening_on_the_visitor_plays_the_earliest_and_records_read', async e => {
    await visitor(e)
    deliver(e, 'aria', { id: 'm2', line: '还在呢', pose: 'hum' })
    let n = e.msgs().length
    assert(e.run(`openMessage('aria', 'aria@gather')`) === true, 'not opened')
    assert(J(shows(since(e, n))) === J([{ id: 'aria@gather', fn: 'showMessage', args: ['shy', '想你了', 8000] }]), 'calls: ' + J(since(e, n)))
    assert(J(reactions(since(e, n))) === J([{ client: 'myapp', character: 'aria', action: 'read', message_id: 'm1' }]), 'read: ' + J(since(e, n)))
    assert(petOf(e, 'aria')?.hint === 1, 'hint after opening one: ' + J(lastList(e)))
    // 演着时外壳又转来一下：忽略
    n = e.msgs().length
    assert(e.run(`openMessage('aria', 'aria@gather')`) === true, 'second open during playback')
    assert(!shows(since(e, n)).length && !reactions(since(e, n)).length, 'played twice: ' + J(since(e, n)))
    await e.advance(8100)
    n = e.msgs().length
    e.run(`openMessage('aria', 'aria@gather')`)
    assert(shows(since(e, n))[0]?.args[1] === '还在呢' && reactions(since(e, n))[0]?.message_id === 'm2', 'second: ' + J(since(e, n)))
    assert(!('hint' in (petOf(e, 'aria') || {})), 'hint left: ' + J(lastList(e)))
  }],
  ['unread_visitor_never_leaves_on_a_timer', async e => {
    await visitor(e)
    const n = e.msgs().length
    await e.advance(6 * 3600_000)   // 六个小时
    assert(!leaves(since(e, n)).length, 'left with an unread message: ' + J(leaves(since(e, n))))
    assert(petOf(e, 'aria')?.hint === 1, 'hint: ' + J(lastList(e)))
  }],
  ['visitor_leaves_about_20s_after_the_last_message_is_read', async e => {
    await visitor(e)
    const n = e.msgs().length
    e.run(`openMessage('aria', 'aria@gather')`)
    await e.advance(8000 + 19_000)   // 演 8 秒，之后 19 秒：还在
    assert(!leaves(since(e, n)).length, 'left too early')
    await e.advance(6000)            // 每 5 秒看一次：20～25 秒之间走
    assert(J(leaves(since(e, n))) === '["aria@gather"]', 'leaves: ' + J(leaves(since(e, n))))
    // 走了以后：同一个窗口 id 不再带着那条消息（没写 reportTo 就不记）
    const m = e.msgs().length
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(!reactions(since(e, m)).length, 'reaction after she left')
  }],
  ['touching_after_all_read_restarts_the_20s_and_carries_the_message_id', async e => {
    await visitor(e)
    const n = e.msgs().length
    e.run(`openMessage('aria', 'aria@gather')`)
    await e.advance(8000 + 15_000)
    const m = e.msgs().length
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(J(reactions(since(e, m))) === J([{ client: 'myapp', character: 'aria', action: 'pat', message_id: 'm1' }]), 'pat: ' + J(since(e, m)))
    await e.advance(15_000)
    assert(!leaves(since(e, n)).length, 'left before 20 s after the pat')
    await e.advance(10_000)
    assert(J(leaves(since(e, n))) === '["aria@gather"]', 'did not leave: ' + J(leaves(since(e, n))))
  }],
  ['calling_her_yourself_turns_the_visitor_into_yours', async e => {
    await visitor(e)
    assert(e.run(`callCompanion('aria')`) === true, 'callCompanion refused')
    const n = e.msgs().length
    e.run(`openMessage('aria', 'aria@gather')`)
    await e.advance(10 * 60_000)
    assert(!leaves(since(e, n)).length, 'your own companion left on the visitor timer')
    assert(JSON.parse(e.run(`localStorage.getItem('crosspet-gathered')`)).includes('aria'), 'not saved as yours')
  }],
  ['message_for_your_own_companion_hangs_on_her_without_timers', async e => {
    e.run(`callCompanion('aria')`)
    await e.advance(100)
    const n = e.msgs().length
    assert(deliver(e, 'aria') === 'pet', 'route')
    assert(petOf(e, 'aria')?.hint === 1 && !shows(since(e, n)).length, 'not hung on her: ' + J(lastList(e)))
    e.run(`openMessage('aria', 'aria@gather')`)
    assert(shows(since(e, n)).length === 1, 'not shown on her')
    await e.advance(10 * 60_000)
    assert(!leaves(since(e, n)).length, 'your own companion left')
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(reactions(since(e, n)).map(r => r.action + ':' + r.message_id).join() === 'read:m1,pat:m1', 'reactions: ' + J(reactions(since(e, n))))
  }],
  ['send_home_and_dismiss_end_the_visit_and_keep_unread_messages', async e => {
    await visitor(e)
    e.run(`sendHome('aria@gather')`)
    await e.advance(100)
    assert(J(leaves(e.msgs())) === '["aria@gather"]', 'send home')
    assert(e.run(`Object.keys(visits).length`) === 0, 'visit kept after send home')
    assert(queue(e)?.length === 1, 'unread dropped: ' + J(queue(e)))
    // 她下次再出现（你叫她出来）：还是挂着「…」
    e.run(`callCompanion('aria')`)
    await e.advance(100)
    assert(petOf(e, 'aria')?.hint === 1, 'hint when she comes back: ' + J(lastList(e)))
    const f = await fresh()
    await visitor(f)
    f.run(`dismiss()`)
    await f.advance(3000)
    assert(J(leaves(f.msgs())) === '["aria@gather"]', 'dismiss')
    assert(f.run(`Object.keys(visits).length`) === 0, 'visit kept after dismiss')
  }],
  ['busy_characters_sit_out_pair_chats_and_reactions', async e => {
    e.run(`pageHidden = false; speakingUntil = 0
      var __present = [], __react = []
      PairChat.levelUp = o => { __present.push(['levelUp', o.present.slice()]); return null }
      PetTalk.groupPick = o => { __present.push(['group', o.present.slice()]); return null }
      PairChat.pick = o => { __present.push(['pick', o.present.slice()]); return null }
      PetTalk.react = o => { __react.push([o.actor, o.present.slice()]); return null }`)
    await visitor(e)
    const tried = () => { e.run(`__present = []; pairChatAt = 0; tryPairChat()`); return e.run(`__present`) }
    let got = tried()
    assert(got.length && got.every(([, p]) => J(p) === '["gpt"]'), 'unread aria in a chat: ' + J(got))
    e.run(`friendEvent('aria', 'poke'); friendEvent('gpt', 'poke')`)
    let r = e.run(`__react`)
    assert(J(r) === J([['gpt', ['gpt']]]), 'reactions with unread aria: ' + J(r))
    // 点开、正在演：还是不在场
    e.run(`openMessage('aria', 'aria@gather')`)
    got = tried()
    assert(got.every(([, p]) => J(p) === '["gpt"]'), 'playing aria in a chat: ' + J(got))
    // 演完、都点开了：回来了（20 秒后才走）
    await e.advance(8100)
    got = tried()
    assert(got.some(([, p]) => J(p) === '["gpt","aria"]'), 'aria not back: ' + J(got))
    e.run(`__react = []; friendEvent('aria', 'poke')`)
    r = e.run(`__react`)
    assert(r.length === 1 && J(r[0][1]) === '["gpt","aria"]', 'reaction after reading: ' + J(r))
    // 一段对话说到一半她来了消息：她那几句不说
    deliver(e, 'aria', { id: 'm9' })
    const n = e.msgs().length
    e.run(`chatAs('aria', '你好呀', null)`)
    assert(!since(e, n).some(m => m.companionCall?.fn === 'chat'), 'chat line sent to a busy pet: ' + J(since(e, n)))
  }],
  ['the_queue_is_saved_and_read_back_after_a_restart', async e => {
    await visitor(e)                                      // aria：不在桌面上，临时叫的
    deliver(e, 'gpt', { id: 'g1', line: '主桌宠这条' })    // 主桌宠就是她
    const saved = queue(e)
    assert(saved?.length === 2 && saved.map(x => x.id).join() === 'm1,g1', 'saved: ' + J(saved))
    // 重启：同一份 localStorage，新的页面
    const f = makePage(e.clk.now() + 60_000)
    for (const k of ['crosspet-message-queue', 'crosspet-message-seen', 'crosspet-gathered'])
      f.run(`localStorage.setItem(${J(k)}, ${J(e.run(`localStorage.getItem(${J(k)})`) || '[]')})`)
    await boot(f)
    const pet = petOf(f, 'aria')
    assert(pet && pet.id === 'aria@gather' && pet.hint === 1, 'visitor not called back: ' + J(lists(f.msgs())))
    assert(f.run(`!!visits.aria`), 'not a visitor')
    assert(f.state().bubble === '…', 'main hint: ' + J(f.state()))
    // 收过的 id 还记着：外壳重启后把 messages.jsonl 整份再交一遍也不会再进队
    assert(deliver(f, 'aria', { id: 'm1' }) === 'seen' && deliver(f, 'gpt', { id: 'g1' }) === 'seen', 'seen lost')
    // 还能点开
    const n = f.msgs().length
    f.run(`handleClick('pat')`)
    assert(f.state().bubble === '主桌宠这条' && reactions(since(f, n))[0]?.message_id === 'g1', 'open after restart: ' + J(since(f, n)))
  }],
  ['unread_older_than_24h_is_dropped_on_restart_and_on_the_timer', async e => {
    deliver(e, 'gpt', { id: 'old' })
    await visitor(e, { id: 'a1' })
    const saved = queue(e)
    // 重启时：一条过期了（25 小时前），一条还在
    const f = makePage(e.clk.now() + 60_000)
    const aged = saved.map(x => x.id === 'old' ? { ...x, at: x.at - 25 * 3600_000 } : x)
    f.run(`localStorage.setItem('crosspet-message-queue', ${J(J(aged))})`)
    await boot(f)
    assert(J(queue(f).map(x => x.id)) === '["a1"]', 'restart: ' + J(queue(f)))
    assert(f.state().bubble === '', 'expired hint on the main pet: ' + J(f.state()))
    // 定时：放着不点，过了 24 小时丢掉、提示收起；临时那只随后走
    const n = e.msgs().length
    await e.advance(24 * 3600_000 + 10_000)
    assert(J(queue(e)) === '[]', 'timer: ' + J(queue(e)))
    assert(e.state().bubble === '', 'hint left on the main pet: ' + J(e.state()))
    assert(!('hint' in (petOf(e, 'aria') || {})), 'hint left on the visitor: ' + J(lastList(e)))
    await e.advance(30_000)   // 没有要等的了：和全部点开一样，20 秒后走
    assert(J(leaves(since(e, n))) === '["aria@gather"]', 'visitor kept: ' + J(leaves(since(e, n))))
    // 太旧的行（ts 早于 24 小时）根本不收
    assert(deliver(e, 'gpt', { id: 'older', ts: e.clk.now() / 1000 - 25 * 3600 }) === 'expired', 'old line accepted')
  }],
  ['seen_ids_cover_a_whole_messages_file_handed_again', async e => {
    // messages.jsonl 留最近 50 行，文件一变外壳就把每行再交一遍：60 条之后，最早那条还认得
    for (let i = 0; i < 60; i++) deliver(e, 'gpt', { id: 'r' + i })
    assert(deliver(e, 'gpt', { id: 'r0' }) === 'seen' && deliver(e, 'gpt', { id: 'r10' }) === 'seen', 'forgot an id within the file')
    assert(e.state().bubble === '…60', 'count: ' + J(e.state()))
  }],
  ['report_to_records_every_touch_and_opening_records_read', async e => {
    e.run(`setCharacter('bea', true)`)
    await e.advance(1000)
    let n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(J(reactions(since(e, n))) === J([{ client: 'otherapp', character: 'bea', action: 'pat', message_id: '' }]), 'no message: ' + J(since(e, n)))
    await e.advance(5000)
    deliver(e, 'bea', { id: 'b1' })
    n = e.msgs().length
    e.run(`handleClick('poke')`)   // 有没点开的：戳也是点开
    assert(J(reactions(since(e, n))) === J([{ client: 'otherapp', character: 'bea', action: 'read', message_id: 'b1' }]), 'read: ' + J(since(e, n)))
    await e.advance(8100)
    n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(J(reactions(since(e, n))) === J([{ client: 'otherapp', character: 'bea', action: 'pat', message_id: 'b1' }]), 'pat after reading: ' + J(since(e, n)))
    e.run(`setCharacter('gpt', true)`); await e.advance(1000)
    e.run(`setCharacter('bea', true)`); await e.advance(1000)
    n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(reactions(since(e, n))[0]?.message_id === '', 'message id kept after switching away: ' + J(reactions(since(e, n))))
    // 额外那只（外壳转来）也记
    n = e.msgs().length
    e.run(`noteTouch('bea', 'poke', 'bea@codex')`)
    assert(reactions(since(e, n))[0]?.client === 'otherapp', 'companion with reportTo not recorded')
  }],
  ['switching_the_main_pet_to_her_shows_her_hint', async e => {
    e.run(`callCompanion('aria')`)
    await e.advance(100)
    deliver(e, 'aria')
    e.run(`setCharacter('aria', true)`)
    await e.advance(1000)
    assert(e.state().charId === 'aria' && e.state().bubble === '…', 'main as her: ' + J(e.state()))
    e.run(`setCharacter('gpt', true)`)
    await e.advance(1000)
    assert(e.state().bubble === '', 'hint followed to someone else: ' + J(e.state()))
  }],
  ['no_report_to_and_no_message_records_nothing', async e => {
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`handleClick('poke')`)
    e.run(`noteTouch('aria', 'pat', 'aria@gather')`)
    assert(!reactions(since(e, n)).length, 'recorded: ' + J(reactions(since(e, n))))
  }],
  ['clicks_on_an_egg_are_not_touches_or_openings', async e => {
    e.run(`setCharacter('bea', true)`)
    await e.advance(1000)
    deliver(e, 'bea', { id: 'b1' })
    e.run(`egg = { host: 'bea' }; catchEgg = () => {}`)
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`egg = null`)
    assert(!reactions(since(e, n)).length, 'egg catch recorded')
    assert(queue(e)?.length === 1, 'opened through an egg')
  }],
  ['unknown_character_is_ignored', async e => {
    assert(deliver(e, 'nobody') === 'no-character', 'result')
    assert(!lists(e.msgs()).length, 'called someone')
  }],
  ['companion_pages_do_not_route_messages', async e => {
    e.run(`role = 'companion'`)
    assert(deliver(e, 'aria', { id: 'm5' }) === 'companion', 'companion accepted')
  }],
]

// 额外那只的页面：setRole 带来的 hint 挂成「…N」、登场不打招呼；点她告诉外壳 opened（不当摸头）；showMessage 演点开的那条
async function companionPage(hint) {
  const e = makePage()
  e.run(`setRole('companion', ${J({ id: 'aria@gather', key: 'aria@gather', character: 'aria', client: null, label: '', hint })})`)
  e.run(`init(${J(manifest())})`)
  e.run(`setCharacter('aria')`)
  await e.advance(500)
  return e
}
const companionCases = [
  ['arrives_with_the_hint_instead_of_greeting', async () => {
    const e = await companionPage(1)
    const s = e.state()
    assert(s.charId === 'aria' && s.pose === 'idle' && s.bubble === '…', 'state: ' + J(s))
    assert(!e.says().some(x => x.line === 'Aria hello' || x.line === 'Aria到！'), 'greeted: ' + J(e.says()))
    await e.advance(60_000)
    assert(e.state().bubble === '…', 'hint gone: ' + J(e.state()))
    return e
  }],
  ['count_and_updates_come_through_set_role', async () => {
    const e = await companionPage(2)
    assert(e.state().bubble === '…2', 'two: ' + J(e.state()))
    e.run(`setRole('companion', ${J({ id: 'aria@gather', key: 'aria@gather', character: 'aria', client: null, label: '', hint: 0 })})`)
    assert(e.state().bubble === '', 'cleared: ' + J(e.state()))
    return e
  }],
  ['click_with_a_hint_is_opened_not_patted', async () => {
    const e = await companionPage(1)
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    const sent = e.msgs().slice(n)
    assert(sent.some(m => m.opened) && !sent.some(m => m.patted || m.poked || m.reaction), 'sent: ' + J(sent))
    assert(e.state().pose !== 'pat', 'played the pat: ' + J(e.state()))
    return e
  }],
  ['show_message_plays_on_her_then_back_to_the_hint', async () => {
    const e = await companionPage(2)
    // 主桌宠页面点开了一条：条数先变成 1，再让她演
    e.run(`setRole('companion', ${J({ id: 'aria@gather', key: 'aria@gather', character: 'aria', client: null, label: '', hint: 1 })})`)
    assert(e.run(`showMessage('hum', '还在呢', 8000)`) === true, 'refused')
    assert(e.state().pose === 'hum' && e.state().bubble === '还在呢', 'state: ' + J(e.state()))
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    assert(!e.msgs().slice(n).length, 'click during playback was sent: ' + J(e.msgs().slice(n)))
    e.run(`chat('别的话', null)`)
    assert(e.state().bubble === '还在呢', 'chat over the message: ' + J(e.state()))
    await e.advance(8100)
    assert(e.state().pose === 'idle' && e.state().bubble === '…', 'after: ' + J(e.state()))
    return e
  }],
  ['without_a_hint_she_arrives_as_before_and_pats_are_pats', async () => {
    const e = await companionPage(0)
    // 集合来的窗口（<角色>@gather）照旧说「（名字）到！」
    assert(e.says().some(x => x.line === 'Aria到！'), 'arrival: ' + J(e.says()))
    const n = e.msgs().length
    e.run(`handleClick('pat')`)
    e.run(`handleClick('poke')`)
    const sent = e.msgs().slice(n)
    assert(sent.some(m => m.patted) && sent.some(m => m.poked) && !sent.some(m => m.reaction || m.opened), 'sent: ' + J(sent))
    return e
  }],
]

;(async () => {
  const failures = []
  for (const [name, fn] of cases) {
    const e = await fresh()
    try {
      await fn(e)
      if (e.errors.length) throw Error(`page errors: ${J(e.errors)}`)
    } catch (err) { failures.push({ name, error: err.message }) }
  }
  for (const [name, fn] of companionCases) {
    try {
      const e = await fn()
      if (e.errors.length) throw Error(`page errors: ${J(e.errors)}`)
    } catch (err) { failures.push({ name: 'companion:' + name, error: err.message }) }
  }
  const total = cases.length + companionCases.length
  console.log(J({ file: path.join(WEB, 'index.html'), passed: total - failures.length, failed: failures.length, failures }, null, 2))
  if (failures.length) process.exitCode = 1
})()
