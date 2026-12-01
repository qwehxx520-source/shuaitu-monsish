import fs from 'node:fs'

const HERO_SRC = '/root/workspace/率土模拟器/数据/heroes.ts'
const SKILL_SRC = '/root/workspace/率土模拟器/数据/skills.json'
const OUT = '/root/workspace/率土模拟器/battle-ui/src/gamedata.ts'

const TYPE_MAP = { active: '主动', pursuit: '追击', command: '指挥', passive: '被动' }

function clean(raw) {
  let s = (raw || '').replace(/\s+/g, ' ').trim()
  for (const cut of ['官方：', '官方', '引擎配套', '脚本', '包内取数', '口径']) {
    const i = s.indexOf(cut)
    if (i > 12) { s = s.slice(0, i); break }
  }
  return s.trim()
}

/** 去掉开头的「名称（……）：」 */
function stripLead(desc, name) {
  let s = desc
  if (s.startsWith(name)) {
    s = s.slice(name.length)
    if (s.startsWith('（') || s.startsWith('(')) {
      const end = s.search(/[）)]/)
      if (end > 0 && end < 40) s = s.slice(end + 1)
    }
    if (s.startsWith('：') || s.startsWith(':')) s = s.slice(1)
  }
  return s.trim()
}

function clip(s, n = 96) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

const heroes = JSON.parse(fs.readFileSync(HERO_SRC, 'utf8'))
const skills = JSON.parse(fs.readFileSync(SKILL_SRC, 'utf8'))

const skillDefs = skills.map(s => {
  const type = TYPE_MAP[s.type] ?? '主动'
  let desc = stripLead(clean(s.comment), s.name)
  if (!desc) desc = '暂无描述。'
  return {
    id: s.id,
    name: s.name,
    type,
    desc: clip(desc),
    range: Number(s.flags?.range ?? 0) || 0,
  }
})

const byId = new Map(skillDefs.map(s => [s.id, s]))

const heroDefs = heroes.map(h => {
  const main = byId.get(h.mainSkillId)
  const vm = /^(SP|XP)\s*(.+)$/.exec(h.name || '')
  return {
    id: h.id,
    name: vm ? vm[2] : h.name,
    variant: vm ? vm[1] : undefined,
    faction: h.faction,
    cost: h.cost ?? 0,
    range: h.attackRange ?? 1,
    base: [h.baseAttack, h.baseDefense, h.baseStrategy, h.baseSpeed],
    growth: [h.growthAttack, h.growthDefense, h.growthStrategy, h.growthSpeed],
    main: h.mainSkillName || (main ? main.name : '主战法'),
    mainId: h.mainSkillId || `nomain:${h.id}`,
    mainKind: main ? main.type : '主动',
    troop: h.troopType || '',
  }
})

// 7 个没有主战法 id 的武将，补一条占位战法
for (const h of heroDefs) {
  if (h.mainId.startsWith('nomain:') && !byId.has(h.mainId)) {
    skillDefs.push({ id: h.mainId, name: h.main, type: h.mainKind, desc: '武将主战法（描述待补）。', range: 0 })
  }
}

const out = `// 自动生成，请勿手改。来源：heroes.txt / skills.txt
import type { Hero, SkillDef } from './data'

export const HEROES: Hero[] = ${JSON.stringify(heroDefs, null, 0).replace(/\},\{/g, '},\n{')}

export const SKILLS: SkillDef[] = ${JSON.stringify(skillDefs, null, 0).replace(/\},\{/g, '},\n{')}
`

fs.writeFileSync(OUT, out)
console.log('heroes', heroDefs.length, 'skills', skillDefs.length)
console.log('bytes', Buffer.byteLength(out))
console.log('--- 样例 ---')
console.log(JSON.stringify(skillDefs.slice(0, 3), null, 1))
