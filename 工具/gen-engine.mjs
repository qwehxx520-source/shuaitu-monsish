import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const TMP = '/tmp/reg-build'
fs.rmSync(TMP, { recursive: true, force: true })
fs.mkdirSync(`${TMP}/engine`, { recursive: true })
fs.mkdirSync(`${TMP}/data`, { recursive: true })

fs.writeFileSync(`${TMP}/engine/types.ts`, 'export type CreateStatus=any;export type Skill=any;export type SkillOutput=any')
fs.writeFileSync(`${TMP}/engine/formulas.ts`, 'export const HUGE_MODIFIER_RATE=999')
fs.writeFileSync(`${TMP}/data/baijia.ts`, 'export const BAIJIA_SKILLS:any[]=[]')

let src = fs.readFileSync('/root/workspace/battle-sim/skills.ts', 'utf8')
src = src.replace("from '../engine/types'", "from '../engine/types.ts'")
  .replace("from '../engine/formulas'", "from '../engine/formulas.ts'")
  .replace("from './baijia'", "from './baijia.ts'")
fs.writeFileSync(`${TMP}/data/skills.ts`, src)

const dump = `${TMP}/dump.mjs`
fs.writeFileSync(dump, `import { SKILL_REGISTRY } from './data/skills.ts';import fs from 'node:fs';fs.writeFileSync('${TMP}/registry.json', JSON.stringify(Object.values(SKILL_REGISTRY)))`)
execFileSync('node', [dump], { stdio: 'inherit' })

const R = JSON.parse(fs.readFileSync(`${TMP}/registry.json`, 'utf8'))

/**
 * 黑名单：只丢掉确定没用的字段，其余全部保留。
 * 以前用白名单，漏字段时静默丢数据（firstGuaranteed / oddRounds / roundRepeat 都栽过）。
 */
const DROP = new Set(['tags'])

const out = R.map(s => {
  const o = {}
  for (const [k, v] of Object.entries(s)) {
    if (DROP.has(k)) continue
    o[k] = v
  }
  return o
})

const js = `// 自动生成，请勿手改。来源 skills.txt\n// 字段策略：黑名单之外全部保留（DROP = ${[...DROP].join(', ')}）\nimport type { EngineSkill } from './types'\n\nexport const ENGINE_SKILLS = ${JSON.stringify(out)} as unknown as EngineSkill[]\n`
fs.writeFileSync('./src/engine/skilldata.ts', js)

// 统计：打印字段清单，方便发现新增字段
const fieldCount = {}
for (const s of R) for (const k of Object.keys(s)) fieldCount[k] = (fieldCount[k] || 0) + 1
const fields = Object.keys(fieldCount).sort()
console.log('战法', out.length, '字节', js.length, '字段种类', fields.length)
console.log('保留字段:', fields.filter(f => !DROP.has(f)).join(' '))
console.log('丢弃字段:', [...DROP].join(' ') || '（无）')
