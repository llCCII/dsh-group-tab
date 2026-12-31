// WG64 离线回归：多行技能描述、能力缺口提示与咨询/实作分流。
// 每个用例使用独立临时 DSH_HOME；不读写真实工作群配置、不联网、不安装技能。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { teamConfig, skillChoices } from '../lib/team.mjs'
import { roleIndex, selectSkills, skillAdvice } from '../lib/crew/role-index.mjs'
import { planFor } from '../lib/crew/crew-strategy.mjs'

function withHome(skills, fn) {
  const prev = process.env.DSH_HOME
  const prevResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  const home = mkdtempSync(join(tmpdir(), 'wg64-core-'))
  process.env.DSH_HOME = home
  // 隔离宿主随安装包注入的 office 技能，使空目录用例可复现。
  Object.defineProperty(process, 'resourcesPath', { value: join(home, '__no_resources__'), configurable: true, writable: true })
  try {
    mkdirSync(join(home, 'skills'), { recursive: true })
    for (const [id, text] of Object.entries(skills)) {
      mkdirSync(join(home, 'skills', id), { recursive: true })
      writeFileSync(join(home, 'skills', id, 'SKILL.md'), text, 'utf8')
    }
    return fn(home)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
    if (prevResources) Object.defineProperty(process, 'resourcesPath', prevResources)
    else delete process.resourcesPath
    rmSync(home, { recursive: true, force: true })
  }
}

const PONYTAIL_FOLDED = [
  '---',
  'name: ponytail',
  'description: >-',
  '  最小实现与代码改动',
  '  约束开发范围',
  '---',
  '正文不参与描述解析。',
  '',
].join('\n')

const CORDIS_FOLDED = [
  '---',
  'name: cordis-plugin-development',
  'description: >-',
  '  Cordis 插件开发评审',
  '  工具与扩展接入',
  '---',
  '',
].join('\n')

const WIDGET_FOLDED = [
  '---',
  'name: widget-gap-skill',
  'description: >-',
  '  编程规范',
  '  严格遵守交付物结构清单',
  '---',
  '',
].join('\n')

test('去掉行内注释和标量引号，保留引号中的井号',()=>{
  withHome({plain:'---\nname: plain\ndescription: 说明 # 注\n---',quoted:'---\nname: quoted\ndescription: "主题 # 1" # 注\n---'},home=>{
    const {catalog}=teamConfig(home)
    assert.equal(catalog.get('plain'),'说明');assert.equal(catalog.get('quoted'),'主题 # 1')
  })
})
const LONG_HEAD = `${'甲'.repeat(20)}${'乙'.repeat(320)}`
const LONG_TAIL = '丙'.repeat(1300)

test('多行技能描述：折叠/字面/注释/缩进/CRLF/BOM/长文件，禁用与缺描述边界', () => {
  const fixtures = {
    'fold-strip': '---\nname: fold-strip\ndescription: >-\n  第一行技能描述\n  第二行关键字代码改动\n---\n正文\n',
    'fold-keep': '---\nname: fold-keep\ndescription: >\n  折叠保留\n  第二行\n\n  第二段\n---\n',
    'fold-comment': '---\nname: fold-comment\ndescription: >- # 折叠注释\n  带注释的折叠描述\n  第二行\n---\n',
    'literal-block': '---\nname: literal-block\ndescription: |\n  第一行可视化\n  第二行统计图表\n---\n',
    'plain-multi': '---\nname: plain-multi\ndescription: 普通首行\n  缩进续行\n  再续一行\n---\n',
    'crlf-skill': '---\r\nname: crlf-skill\r\ndescription: >-\r\n  CRLF 折叠第一行\r\n  第二行\r\n---\r\n',
    'bom-skill': '\uFEFF---\nname: bom-skill\ndescription: >-\n  带 BOM 的首行\n  第二行\n---\n',
    'long-desc': `---\nname: long-desc\ndescription: >-\n  ${LONG_HEAD}\n  ${LONG_TAIL}\n---\n`,
    'no-desc-skill': '---\nname: no-desc-skill\n---\n',
    'one-line': '---\nname: one-line\ndescription: 单行描述含冒号: 值\n---\n',
    'disabled-skill': '---\nname: disabled-skill\ndescription: >-\n  不应入目录\n  第二行\ndisable-model-invocation: true\n---\n',
  }
  assert.ok(Buffer.byteLength(fixtures['long-desc']) > 4096)
  assert.ok(Buffer.byteLength(fixtures['long-desc']) < 16384)

  withHome(fixtures, (home) => {
    const c = teamConfig(home)
    assert.equal(c.catalog.get('fold-strip'), '第一行技能描述 第二行关键字代码改动')
    assert.equal(c.catalog.get('fold-keep'), '折叠保留 第二行\n第二段')
    assert.equal(c.catalog.get('fold-comment'), '带注释的折叠描述 第二行')
    assert.equal(c.catalog.get('literal-block'), '第一行可视化\n第二行统计图表')
    assert.equal(c.catalog.get('plain-multi'), '普通首行 缩进续行 再续一行')
    assert.equal(c.catalog.get('crlf-skill'), 'CRLF 折叠第一行 第二行')
    assert.equal(c.catalog.get('bom-skill'), '带 BOM 的首行 第二行')
    assert.equal(c.catalog.get('long-desc'), `${LONG_HEAD} ${LONG_TAIL}`.slice(0, 360))
    assert.equal(c.catalog.get('long-desc').length, 360)
    assert.equal(c.catalog.get('no-desc-skill'), '')
    assert.equal(c.catalog.get('one-line'), '单行描述含冒号: 值')
    assert.equal(c.catalog.has('disabled-skill'), false)
    assert.equal(c.catalog.size, 10)
  })
})

test('多行描述真正进入角色选技与 selectSkills 的关系匹配', () => {
  withHome({ ponytail: PONYTAIL_FOLDED, 'widget-gap-skill': WIDGET_FOLDED }, (home) => {
    const c = teamConfig(home)
    assert.equal(c.catalog.get('widget-gap-skill'), '编程规范 严格遵守交付物结构清单')
    const goal = '开发时请遵守编程规范，严格遵守交付物结构清单'
    const idx = roleIndex(c, '1')
    assert.ok(idx.direct.includes('widget-gap-skill'), '描述里的开发规范应贡献岗位直接匹配分')
    assert.deepEqual(skillChoices(c, 1, goal, []), ['widget-gap-skill'])
    const picked = selectSkills(c, '1', goal, [], [])
    assert.equal(picked[0], 'widget-gap-skill', '描述 bigram 关系命中应排在仅靠核心目录的 ponytail 前')
    assert.ok(picked.includes('ponytail'))
  })
})

const EXACT_CONSULT = '想想工作群还有哪些还没达到我的要求的 可以结合工作群中类似的GitHub的高star考虑 列一个清单给我'

test('原句及同类要求盘点只给咨询方案：不派三人开发、不设助手、不自动安装', () => {
  const variants = [
    EXACT_CONSULT,
    '盘点工作群还有哪些能力没达到我的要求，给我一份清单',
    '分析工作群还缺什么技能，列个清单',
    '帮我规划工作群还缺哪些能力',
    '工作群目前未达到要求的地方，列出来',
    '给我列一个清单看看工作群还缺什么',
    '工作群还缺什么技能？',
  ]
  withHome({}, () => {
    for (const goal of variants) {
      for (const mode of [undefined, '调度审查', '亲自执行']) {
        const p = planFor({ goal, ...(mode ? { mode } : {}) })
        assert.equal(p.kind, '咨询', goal)
        assert.equal(p.mode, '亲自执行', goal)
        assert.deepEqual(p.roles, [], goal)
        assert.deepEqual(p.team, [], goal)
        assert.equal(p.assistantLimit, 0, goal)
        assert.equal(p.independent, false, goal)
        assert.equal('hints' in p, false, goal)
        assert.match(p.reason, /清单/, goal)
        assert.match(p.reason, /crew_task skills/, goal)
        assert.match(p.reason, /检索/, goal)
        assert.doesNotMatch(p.reason, /安装|install|npm|pnpm|yarn/i, goal)
      }
    }
  })
})

test('真正开发/制作/批处理与反例仍派实作角色', () => {
  const work = [
    { goal: '给工作群开发一个多行技能描述解析器，并补测试', kind: '开发', slot: 'dsh-default-01' },
    { goal: '给工作群开发一个新功能，用来列出还缺哪些要求', kind: '开发', slot: 'dsh-default-01' },
    { goal: '根据还缺的素材制作10页PPT，列清单', kind: '演示', slot: 'dsh-default-08' },
    { goal: '把工作群还有哪些没达到要求的地方整理成一份PPT', kind: '演示', slot: 'dsh-default-08' },
    { goal: '批量给工作群每个成员写一份差距报告，列清单', kind: '写作', slot: 'dsh-default-02' },
    { goal: '按同一模板批量生成图，另想想工作群还缺哪些能力列清单', kind: '绘图', slot: 'dsh-default-03', batch: true },
    { goal: '别只列清单了，直接开发工作群还缺的功能', kind: '开发', slot: 'dsh-default-01' },
    { goal: '列清单可以，但先修复工作群没达到要求的 bug', kind: '开发', slot: 'dsh-default-01' },
    { goal: '整理工作群还有哪些没达标并开发补齐', kind: '开发', slot: 'dsh-default-01' },
    { goal: '工作群还有哪些没达到要求的功能，开发一下', kind: '开发', slot: 'dsh-default-01' },
    { goal: '不要只想想，直接把工作群还缺的功能开发出来', kind: '开发', slot: 'dsh-default-01' },
  ]
  withHome({}, () => {
    for (const item of work) {
      const p = planFor({ goal: item.goal })
      assert.equal(p.kind, item.kind, item.goal)
      assert.equal(p.mode, '调度审查', item.goal)
      assert.ok(Array.isArray(p.team) && p.team.length > 0, item.goal)
      assert.ok(p.team.some((t) => t.employeeId === item.slot), `${item.goal} 应含岗位 ${item.slot}`)
      if (item.batch) assert.match(p.reason, /批处理/, item.goal)
    }
    const explicit = planFor({ goal: EXACT_CONSULT, template: '开发' })
    assert.equal(explicit.kind, '开发')
    assert.deepEqual(explicit.roles, ['实现', '独立复核', '测试/文档'])
    assert.equal(explicit.mode, '调度审查')
    assert.equal(explicit.independent, true)
  })
})

test('能力缺口：缺技能给主管具体提示，只建议检索，不写目录也不加入名册', () => {
  const goal = '开发一个 Cordis 插件'
  withHome({ ponytail: PONYTAIL_FOLDED }, (home) => {
    const skillFile = join(home, 'skills', 'ponytail', 'SKILL.md')
    const before = { root: readdirSync(home).sort(), skills: readdirSync(join(home, 'skills')).sort(), body: readFileSync(skillFile, 'utf8') }
    const c = teamConfig(home)
    const advice = skillAdvice(c, '1', goal, ['ponytail', 'cordis-plugin-development'])
    assert.deepEqual(advice.skills, ['ponytail'])
    assert.deepEqual(advice.missing, ['cordis-plugin-development'])
    assert.equal(advice.hints.length, 1)
    assert.match(advice.hints[0], /cordis-plugin-development/)
    assert.match(advice.hints[0], /crew_task skills/)
    assert.match(advice.hints[0], /检索/)
    assert.match(advice.hints[0], /现有技能推进/)
    assert.match(advice.hints[0], /不改动技能配置/)
    assert.doesNotMatch(advice.hints[0], /安装|install|npm|pnpm|yarn|mkdir|writeFile/i)

    const p = planFor({ goal })
    const dev = p.team.find((t) => t.employeeId === 'dsh-default-01')
    assert.equal(p.kind, '开发')
    assert.ok(dev, '开发岗仍在')
    assert.deepEqual(dev.skills, ['ponytail'])
    assert.equal(dev.skills.includes('cordis-plugin-development'), false)
    assert.ok(Array.isArray(p.hints) && p.hints.length === 1)
    assert.match(p.hints[0], /^开发工程师：/)
    assert.match(p.hints[0], /cordis-plugin-development/)
    assert.match(p.hints[0], /crew_task skills/)
    assert.ok(p.reason.includes(p.hints[0]))
    assert.equal(c.catalog.has('cordis-plugin-development'), false)
    assert.deepEqual({ root: readdirSync(home).sort(), skills: readdirSync(join(home, 'skills')).sort(), body: readFileSync(skillFile, 'utf8') }, before)
  })
})

test('能力已被目录覆盖时无缺口提示，不误报缺技能', () => {
  const goal = '开发一个 Cordis 插件'
  withHome({ ponytail: PONYTAIL_FOLDED, 'cordis-plugin-development': CORDIS_FOLDED }, (home) => {
    const c = teamConfig(home)
    const advice = skillAdvice(c, '1', goal, ['ponytail', 'cordis-plugin-development'])
    assert.deepEqual(advice.skills, ['ponytail', 'cordis-plugin-development'])
    assert.deepEqual(advice.missing, [])
    assert.deepEqual(advice.hints, [])
    const p = planFor({ goal })
    assert.equal(p.kind, '开发')
    const dev = p.team.find((t) => t.employeeId === 'dsh-default-01')
    assert.deepEqual(dev.skills, ['ponytail', 'cordis-plugin-development'])
    assert.equal('hints' in p, false)
    assert.doesNotMatch(p.reason, /能力缺口提示/)
  })
})

test('完全无可用技能：通用分工也有主管提示；开发岗列出所需技能但不虚报已加载', () => {
  withHome({}, (home) => {
    const c = teamConfig(home)
    assert.equal(c.catalog.size, 0)
    const genericAdvice = skillAdvice(c, '0', '请给我讲讲牛顿第一定律', [])
    assert.deepEqual(genericAdvice.skills, [])
    assert.deepEqual(genericAdvice.missing, [])
    assert.equal(genericAdvice.hints.length, 1)
    assert.match(genericAdvice.hints[0], /现有技能目录没有与任务\/岗位匹配的可用项/)
    assert.match(genericAdvice.hints[0], /crew_task skills/)
    assert.match(genericAdvice.hints[0], /不改动技能配置/)
    assert.doesNotMatch(genericAdvice.hints[0], /安装|install|npm|pnpm|yarn/i)

    const generic = planFor({ goal: '请给我讲讲牛顿第一定律' })
    assert.equal(generic.kind, '通用')
    assert.ok(Array.isArray(generic.hints) && generic.hints.length === 1)
    assert.match(generic.hints[0], /^主管分工提示：/)
    assert.match(generic.hints[0], /crew_task skills/)
    assert.ok(generic.reason.includes(generic.hints[0]))
    assert.doesNotMatch(generic.hints[0], /安装|install|npm|pnpm|yarn/i)

    const dev = planFor({ goal: '开发一个 Cordis 插件' })
    const first = dev.team.find((t) => t.employeeId === 'dsh-default-01')
    assert.equal(dev.kind, '开发')
    assert.deepEqual(first.skills, [])
    assert.ok(Array.isArray(dev.hints) && dev.hints.length >= 1)
    assert.match(dev.hints[0], /ponytail/)
    assert.match(dev.hints[0], /cordis-plugin-development/)
    assert.match(dev.hints[0], /crew_task skills/)
    assert.match(dev.hints[0], /仅检索现有目录，不改动技能配置/)
    assert.doesNotMatch(dev.hints[0], /安装|install|npm|pnpm|yarn|mkdir|writeFile/i)
    assert.ok(dev.reason.includes(dev.hints[0]))
    assert.deepEqual(readdirSync(home).sort(), ['skills'])
    assert.deepEqual(readdirSync(join(home, 'skills')).sort(), [])
  })
})
