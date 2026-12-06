// 自定义角色在 character.json 里写的每对台词（pairs，pair-chat.js 的 customLines）和起始心数（bond，friendship.js 的 bonds / withBonds）
const test = require('node:test')
const assert = require('node:assert/strict')
const P = require('../app/web/pair-chat.js')
const F = require('../app/web/friendship.js')

// 两个自定义角色 aria、bea（id 按字母序，键是 aria+bea），各写自己那一半；claude 是内置的
const characters = {
  aria: {
    name: 'Aria',
    pairs: { bea: [
      [[['self', '你好呀'], ['other', '你好']]],
      [[['self', '今天也一起吧', 'happy'], ['other', '好呀', null]]],
      [[['other', '姐姐'], ['self', '嗯？'], ['other', '没事～']]],
    ] },
    bond: { bea: 10 },
  },
  bea: {
    name: 'Bea',
    pairs: { aria: [
      [[['self', '初次见面'], ['other', '请多指教']], [['self', 3], ['other', '写坏了']]],   // 第二段有一句写坏了：整段不要
      [],
      [[['bea', '靠一会儿'], ['aria', '好']]],   // 也可以直接写两边的 id
    ] },
    bond: { aria: 4 },
  },
  claude: { name: 'Claude' },
  ghost: { name: 'Ghost', pairs: { aria: [[[['self', '在吗'], ['other', '在']]]] }, bond: { aria: 10 }, egg: true },
  lonely: { name: 'Lonely', pairs: { nobody: [[[['self', '有人吗'], ['other', '……']]]] }, bond: { nobody: 10 } },
}

test('customLines：两边写的同一对合在一起，self / other 换成角色 id，写坏的段整段不要', () => {
  const c = P.customLines(characters)
  assert.deepEqual(Object.keys(c), ['aria+bea'])   // 彩蛋写的、对方没装的不算
  const [t0, t1, t2] = c['aria+bea']
  assert.deepEqual(t0.map(x => x.lines), [
    [['aria', '你好呀'], ['bea', '你好']],
    [['bea', '初次见面'], ['aria', '请多指教']],
  ])
  assert.deepEqual(t1.map(x => x.lines), [[['aria', '今天也一起吧', 'happy'], ['bea', '好呀', null]]])
  assert.deepEqual(t2.map(x => x.lines), [
    [['bea', '姐姐'], ['aria', '嗯？'], ['bea', '没事～']],
    [['bea', '靠一会儿'], ['aria', '好']],
  ])
  const ids = [t0, t1, t2].flat().map(x => x.id)
  assert.equal(new Set(ids).size, ids.length, '段的 id 不重复：' + ids)
})

test('customLines：写错类型的不报错，直接不算', () => {
  assert.deepEqual(P.customLines({ a: { pairs: 'x' }, b: { pairs: { a: 'x' } } }), {})
  assert.deepEqual(P.customLines({ a: { pairs: { b: [[['self', '缺一层']]] } }, b: {} }), {})
  assert.deepEqual(P.customLines({ a: { pairs: { b: [[[['nobody', '谁？']]]] } }, b: {} }), {})
  assert.deepEqual(P.customLines({ a: { pairs: { a: [[[['self', '自己'], ['other', '和自己']]]] } } }), {})
  assert.deepEqual(P.customLines(undefined), {})
})

test('bonds：两边写的不一样取大的；对方没装、彩蛋、写坏的不算；超过 10 按 10', () => {
  assert.deepEqual(F.bonds(characters), { 'aria+bea': 10 })
  assert.deepEqual(F.bonds({ a: { bond: { b: 3 } }, b: { bond: { a: 7.9 } } }), { 'a+b': 7 })
  assert.deepEqual(F.bonds({ a: { bond: { b: 99 } }, b: {} }), { 'a+b': 10 })
  assert.deepEqual(F.bonds({ a: { bond: { b: '5' } }, b: {} }), { 'a+b': 5 })
  assert.deepEqual(F.bonds({ a: { bond: { b: 0, c: -1, d: 'x', a: 5 } }, b: {}, c: {}, d: {} }), {})
  assert.deepEqual(F.bonds({ a: { bond: [10] }, b: {} }), {})
})

test('withBonds：不到起始心数的按起始心数算，到了的不动；别的字段照抄，原来的记录不改', () => {
  const store = { 'aria+bea': { points: 20, day: '2026-12-01', today: 5, lastCowork: 0, shown: 1 }, 'claude+gpt': { points: 100 } }
  const frozen = JSON.stringify(store)
  const v = F.withBonds(store, { 'aria+bea': 10 })
  assert.equal(F.hearts(v['aria+bea'].points), 10)
  assert.equal(v['aria+bea'].shown, 1)
  assert.equal(v['claude+gpt'], store['claude+gpt'])
  assert.equal(JSON.stringify(store), frozen)
  // 真实的分数更高：按真实的
  assert.equal(F.withBonds({ 'a+b': { points: 300 } }, { 'a+b': 4 })['a+b'].points, 300)
  assert.equal(F.withBonds(store, {}), store)
  // 还没有记录的一对：按起始心数补一条，记账函数接着用也没问题
  const fresh = F.withBonds({}, { 'a+b': 4 })
  assert.equal(F.hearts(fresh['a+b'].points), 4)
  assert.equal(F.partial(fresh['a+b'].points), 0)
  assert.deepEqual(F.rows(fresh, { a: 'A', b: 'B' }).map(r => [r.label, r.hearts]), [['A ♥ B', 4]])
})

test('pick：自定义的一对两只都在、都闲着时能被挑中，按 bond 补过的心数选档；只说自己写的', () => {
  const custom = P.customLines(characters), view = F.withBonds({}, F.bonds(characters))
  const base = { present: ['aria', 'bea'], nowMs: 10 * P.GAP_MS, lastAt: 0, custom, hearts10: key => F.hearts(view[key]?.points || 0),
                 extra: () => [{ id: 'data/x', lines: [['aria', '看数字'], ['bea', '嗯']] }] }
  const got = P.pick({ ...base, rnd: () => 0 })
  assert.equal(got.key, 'aria+bea')
  assert.equal(got.tier, 2)   // bond 10：挚友那档
  assert.deepEqual(got.lines, [['bea', '姐姐', null], ['aria', '嗯？', 'listening'], ['bea', '没事～', 'happy']])
  // 档里每段都挑得到，看数字说话（extra）不混进来
  const ids = new Set()
  for (let i = 0; i < 20; i++) { const r = [0, i / 20]; let k = 0; ids.add(P.pick({ ...base, rnd: () => r[Math.min(k++, 1)] }).id) }
  assert.deepEqual([...ids].sort(), custom['aria+bea'][2].map(x => x.id).sort())
  // 节奏照旧：间隔不够、掷骰子没中、有一只在忙、只有一只在场，都不说
  assert.equal(P.pick({ ...base, lastAt: base.nowMs - P.GAP_MS + 1, rnd: () => 0 }), null)
  assert.equal(P.pick({ ...base, rnd: () => P.CHANCE }), null)
  assert.equal(P.pick({ ...base, busy: ['bea'], rnd: () => 0 }), null)
  assert.equal(P.pick({ ...base, present: ['aria', 'claude'], rnd: () => 0 }), null)
  // 不给 custom：和以前一样挑不中
  assert.equal(P.pick({ ...base, custom: undefined, rnd: () => 0 }), null)
})

test('pick：这一档一段都没写时，从最近的档借', () => {
  const custom = P.customLines({ a: { pairs: { b: [[], [], [[['self', '最亲'], ['other', '嗯']]]] } }, b: {} })
  const got = P.pick({ present: ['a', 'b'], nowMs: P.GAP_MS, custom, hearts10: () => 0, rnd: () => 0 })
  assert.equal(got.tier, 0)
  assert.deepEqual(got.lines.map(l => l[1]), ['最亲', '嗯'])
})

test('pick：内置的一对也能加自己写的段，和内置的合在一起', () => {
  const custom = P.customLines({ claude: { pairs: { gpt: [[[['self', '自己写的一段'], ['other', '嗯']]], [], []] } }, gpt: {} })
  const ids = new Set()
  for (let i = 0; i < 40; i++) { let k = 0; ids.add(P.pick({ present: ['claude', 'gpt'], nowMs: P.GAP_MS, custom, hearts10: () => 0, rnd: () => (k++ ? i / 40 : 0) }).id) }
  assert.ok([...ids].some(id => id.startsWith('claude:claude+gpt/0/')), 'custom segment never picked: ' + [...ids])
  assert.ok([...ids].some(id => id.startsWith('claude+gpt/0/')), 'builtin segments gone')
})
