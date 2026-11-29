// 生成战斗引擎用的宝物结构化数据：数据/宝物.json + 数据/宝物锻造-官网.json
// 输出：battle-ui/src/engine/treasure-data.ts
import fs from 'node:fs'

const SRC = '数据/宝物.json'
const FORGE = '数据/宝物锻造-官网.json'
const OUT = 'battle-ui/src/engine/treasure-data.ts'

const data = JSON.parse(fs.readFileSync(SRC, 'utf8'))
const forgeRaw = JSON.parse(fs.readFileSync(FORGE, 'utf8'))

/** 所有数字（含百分号），按出现顺序 */
function numbers(text) {
  const out = []
  for (const m of String(text).matchAll(/-?\d+(?:\.\d+)?%?/g)) {
    const raw = m[0]
    const pct = raw.endsWith('%')
    out.push({ v: parseFloat(raw), pct })
  }
  return out
}

/** 主数值：默认取第一个百分数，否则第一个数字 */
const SPECIAL = {
  虎啸: { value: 1, unit: 'percent' },
  谋断: { value: null, unit: 'point' },
  劲弩: { value: null, unit: 'point' },
  迸发: { value: null, unit: 'point' },
  护主: { value: null, unit: 'point' },
  避险: { value: null, unit: 'point' },
  破障: { value: null, unit: 'point' },
}

function primary(name, text) {
  if (SPECIAL[name]) return SPECIAL[name]
  const ns = numbers(text)
  const pick = ns.find(x => x.pct) ?? ns[0]
  if (!pick) return { value: null, unit: 'point' }
  return { value: pick.v, unit: pick.pct ? 'percent' : 'point' }
}

function parseRange(desc) {
  const m = String(desc).match(/#\s*([\d.]+)\s*(%?)\s*(?:[~\-]\s*([\d.]+)\s*(%?))?\s*#/)
  if (!m) return { min: 0, max: 0, unit: 'point' }
  const min = parseFloat(m[1])
  const max = m[3] === undefined ? min : parseFloat(m[3])
  const pct = Boolean(m[2] || m[4])
  return { min, max, unit: pct ? 'percent' : 'point' }
}

const defs = []
for (const g of data.groups) {
  for (const t of g.tiers) {
    const effects = t.effects.map((e, i) => {
      const p = primary(e.name, e.desc)
      return {
        slot: i + 1,
        name: e.name,
        text: e.desc,
        value: p.value,
        unit: p.unit,
        numbers: numbers(e.desc).map(x => x.v),
      }
    })
    defs.push({
      id: t.id,
      name: t.name,
      quality: t.quality,
      type: g.type,
      fg: g.forgeGroup,
      policy: g.policy,
      effects,
      forgePool: g.forge.map(f => f.name),
    })
  }
}

// 锻造词条按名去重；同名在不同组区间一致
const affixes = {}
for (const g of forgeRaw) {
  for (const f of g.featureInfo) {
    if (!affixes[f.effectName]) {
      const r = parseRange(f.effectDesc)
      affixes[f.effectName] = { name: f.effectName, desc: f.effectDesc, min: r.min, max: r.max, unit: r.unit }
    }
  }
}

const header = `// 自动生成，勿手改：node 工具/gen-treasure-data.mjs
// 数据源：数据/宝物.json、数据/宝物锻造-官网.json
// value = 0 强主数值；numbers = 文案中全部数字（顺序）
export type TreasureUnit = 'point' | 'percent'

export interface TreasureEffectData {
  slot: 1 | 2 | 3
  name: string
  text: string
  value: number | null
  unit: TreasureUnit
  numbers: number[]
}

export interface TreasureDefData {
  id: number
  name: string
  quality: '精品' | '罕俦' | '稀世'
  type: string
  /** 锻造组 */
  fg: number
  /** 内政宝物：不参与战斗 */
  policy: boolean
  effects: TreasureEffectData[]
  /** 本宝物可锻造出的词条名 */
  forgePool: string[]
}

export interface ForgeAffixData {
  name: string
  desc: string
  min: number
  max: number
  unit: TreasureUnit
}

`

const body =
  `export const TREASURE_DEFS: Record<number, TreasureDefData> = {\n` +
  defs.map(d => `  ${d.id}: ${JSON.stringify(d)},`).join('\n') +
  `\n}\n\n` +
  `export const FORGE_AFFIXES: Record<string, ForgeAffixData> = {\n` +
  Object.values(affixes).map(a => `  ${JSON.stringify(a.name)}: ${JSON.stringify(a)},`).join('\n') +
  `\n}\n`

fs.writeFileSync(OUT, header + body)
console.log(`defs=${defs.length} affixes=${Object.keys(affixes).length} -> ${OUT}`)
