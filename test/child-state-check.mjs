// 判活决策表自检：验证 childState 的四种情形 + 失联过期
const now = Date.parse('2026-10-26T23:20:00+08:00')
const CHILD_HEARTBEAT_MS = 300000
const STALLED_DROP_MS = 1800000

function childState(childLive, summary, rootActive) {
  const claimed = childLive.running !== undefined ? childLive.running === true : summary.running === true
  if (!claimed) return { running: false, stalled: false, age: 0 }
  const beat = (typeof childLive.lastEventTime === 'number' && childLive.lastEventTime > 0)
    ? childLive.lastEventTime
    : ((typeof summary.lastEventTime === 'number' && summary.lastEventTime > 0) ? summary.lastEventTime : 0)
  if (beat === 0) return { running: rootActive, stalled: false, age: 0 }
  const age = now - beat
  if (age < CHILD_HEARTBEAT_MS) return { running: true, stalled: false, age }
  return { running: false, stalled: true, age }
}

const beatLongAgo = Date.parse('2026-10-26T22:47:00+08:00')
const cases = [
  ['真在跑（心跳 30s 前）', childState({ running: true, lastEventTime: now - 30000 }, {}, true), 'running'],
  ['僵尸（心跳 33 分钟前，父代理在忙）', childState({ running: true, lastEventTime: beatLongAgo }, {}, true), 'stalled'],
  ['刚拉起（无心跳，父代理在忙）', childState({ running: true }, {}, true), 'running'],
  ['刚拉起（无心跳，父代理空闲）', childState({ running: true }, {}, false), 'idle'],
  ['宿主已报结束', childState({ running: false }, {}, true), 'idle'],
]
let ok = true
for (const [name, st, want] of cases) {
  const got = st.running ? 'running' : (st.stalled ? 'stalled' : 'idle')
  const pass = got === want
  ok = ok && pass
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(34)} → ${got}${st.age ? `  age=${Math.round(st.age / 60000)}m` : ''}`)
}
const z = childState({ running: true, lastEventTime: beatLongAgo }, {}, true)
const gone = z.stalled && z.age > STALLED_DROP_MS
console.log(`${gone ? 'PASS' : 'FAIL'}  失联超过 30 分钟自动丢卡              → gone=${gone}`)
ok = ok && gone
process.exit(ok ? 0 : 1)
