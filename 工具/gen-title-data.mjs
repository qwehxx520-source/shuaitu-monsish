// 武将称号（组合）数据整理
// 原始数据：数据/武将称号-官网.json（官网 hero_extra.json 的 group 字段快照）
//   官网只写“加成属性”的名字，不写数值；数值另见 REFERENCE。
// 输出：数据/武将称号.json + 文档/武将称号-数据核对表.md
//
// 用法：node 工具/gen-title-data.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RAW = path.join(ROOT, '数据/武将称号-官网.json')
const HEROES = path.join(ROOT, '数据/heroes.ts')
const OUT_JSON = path.join(ROOT, '数据/武将称号.json')
const OUT_MD = path.join(ROOT, '文档/武将称号-数据核对表.md')

const ATTR_STAT = {
  攻击: 'attack',
  防御: 'defense',
  谋略: 'strategy',
  速度: 'speed',
  攻城: 'siege',
}

const STAT_CN = {
  attack: '攻击',
  defense: '防御',
  strategy: '谋略',
  speed: '速度',
  siege: '攻城',
}

/** 3×五星档参考值（只有这一档有公开资料；本仓库名册全是五星） */
const REFERENCE = {
  // —— 有明确 3 个五星 / 全 5 星数值的组合 ——
  温侯无双: { stats: { attack: 32 } },
  苍天已死: { stats: { strategy: 24 }, special: [{ kind: 'trigger_boost', skill: '黄天当立', amount: 10, unit: 'percent' }] },
  驰马西凉: { stats: { speed: 22, defense: 18 }, note: '官网“加成属性”写速度、攻心；盘点写速度、防御，需游戏内核对' },
  惧内: {
    special: [
      { kind: 'damage_reduce', position: '前锋', dmgType: 'physical', amount: 18, unit: 'percent' },
      { kind: 'damage_reduce', position: '前锋', dmgType: 'strategy', amount: 18, unit: 'percent' },
    ],
  },
  五虎上将: { stats: { attack: 35 } },
  桃园结义: { stats: { defense: 40 } },
  三足鼎立: { stats: { attack: 25, defense: 25, strategy: 25, speed: 25, siege: 25 } },
  老当益壮: { stats: { siege: 43, defense: 29 } },
  蜀之智: { stats: { strategy: 35 }, note: '2023-12 官网平衡性调整提过该组合谋略，数值可能已变' },
  末路尽忠: {
    stats: { defense: 18, speed: 18 },
    special: [{ kind: 'cleanse', round: 3, skillTypes: ['active', 'pursuit'], desc: '第3回合武将行动前移除主动及追击战法负面效果' }],
  },
  五子良将: { stats: { attack: 29 }, note: '2022 年资料为 25，需核对现版本' },
  司马氏霸府: { stats: { defense: 17, strategy: 19 } },
  魏之智: { stats: { strategy: 32 }, verified: '2026-11-30 游戏内截图核对' },
  魏武强将: { stats: { attack: 22, speed: 23 } },
  孟德之子: { stats: { attack: 23, strategy: 23 } },
  东吴大都督: { stats: { strategy: 20, speed: 19 } },
  苦肉计: { stats: { attack: 20, defense: 20 } },
  二乔: { stats: { strategy: 33 } },
  枭雄父子: { stats: { attack: 39 } },
  吴之智: { stats: { strategy: 33 } },
}

const REF_SOURCE = 'https://ds.163.com/article/656922077a8f06000103bafc/（大神 @军师团漫步《一文盘点率土所有武将称号组合及推荐队伍》2023-11-27）'

const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'))
const heroes = JSON.parse(fs.readFileSync(HEROES, 'utf8'))

const normName = (n) => String(n || '').replace(/^\s*(SP|XP)/i, '').trim()

const localByKey = new Map()
for (const h of heroes) {
  const k = `${normName(h.name)}|${h.faction}`
  if (!localByKey.has(k)) localByKey.set(k, [])
  localByKey.get(k).push(h)
}

const byId = new Map()
const idOf = new Map()
for (const h of raw.heroes) {
  const names = String(h.groupName || '').split('、').filter(Boolean)
  const ids = String(h.groupId || '').split(',').filter(Boolean)
  if (names.length === ids.length) names.forEach((n, i) => idOf.set(n.trim(), Number(ids[i])))
  byId.set(h.id, h)
}

const parseMembers = (s) => {
  const out = []
  for (const piece of String(s).split('、')) {
    const m = piece.trim().match(/^(.+?)\((.+?)\)$/)
    if (m) out.push({ name: normName(m[1]), faction: m[2].trim() })
  }
  return out
}

const titles = new Map()
for (const h of raw.heroes) {
  const group = String(h.group || '')
  if (!group) continue
  // 组与组之间是“)、”，但成员内部也有“(阵营)”
  for (const chunk of group.split(/\)、(?=[^,()]+\(成员:)/)) {
    const m = chunk.match(/^(.+?)\(成员:(.*),加成属性:(.*?)\)?$/)
    if (!m) continue
    const name = m[1].trim()
    const members = parseMembers(m[2])
    const attrs = m[3].split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean)
    const t = titles.get(name) || { name, id: idOf.get(name) ?? null, members: [], attrs: [] }
    for (const mem of members) {
      if (!t.members.some((x) => x.name === mem.name && x.faction === mem.faction)) t.members.push(mem)
    }
    for (const a of attrs) if (!t.attrs.includes(a)) t.attrs.push(a)
    titles.set(name, t)
  }
}

const out = []
for (const t of titles.values()) {
  const members = t.members.map((mem) => {
    const locals = localByKey.get(`${mem.name}|${mem.faction}`) || []
    return { ...mem, local: locals.length > 0, heroIds: locals.map((h) => h.id) }
  })
  const localNames = [...new Set(members.filter((m) => m.local).map((m) => m.name))]
  const ref = REFERENCE[t.name]
  const stats = t.attrs.map((a) => ATTR_STAT[a]).filter(Boolean)
  out.push({
    id: t.id,
    name: t.name,
    members,
    attrs: t.attrs,
    stats,
    specials: t.attrs.filter((a) => !ATTR_STAT[a]),
    localNames,
    missingNames: members.filter((m) => !m.local).map((m) => `${m.name}(${m.faction})`),
    fieldable: localNames.length >= 3,
    reference: ref
      ? {
          tier: '3x5',
          stats: ref.stats || {},
          special: ref.special || [],
          source: REF_SOURCE,
          verified: ref.verified || null,
          note: ref.note || null,
        }
      : null,
  })
}

out.sort((a, b) => (a.id ?? 99) - (b.id ?? 99))

const fieldable = out.filter((t) => t.fieldable)
const withRef = out.filter((t) => t.reference)

const doc = {
  meta: {
    generated: new Date().toLocaleDateString('sv-SE'),
    source: raw.source,
    endpoint: raw.endpoint,
    fetched: raw.fetched,
    valueSource: REF_SOURCE,
    rule: {
      activation: '同一部队中配置 3 名名称互不相同的武将，且这 3 人都在该组合的成员表内（按 名称+阵营 匹配）时激活；同名武将（含 SP/XP 变体）不能重复计数。',
      nameDistinct: true,
      tier: '加成数值随参与武将的稀有度变化，官网不提供数值',
      tiers: ['3x5', '2x5+1x4', '1x5+2x4', '3x4', '...'],
      allFiveStar: '本仓库武将名册目前全部为五星，因此实际只用 3x5 档',
    },
    notes: [
      '官方 group 字段只写属性名，不写数值。',
      'reference 里的数值来自 2023-11 玩家盘点，标 verified 的才经过游戏内截图核对。',
      '官网“加成属性”与盘点数值偶尔不一致（如驰马西凉写攻心/速度，盘点写速度/防御），接入前需按游戏内逐条核对。',
      '攻城（siege）不在战斗属性里，先只做展示，不参与伤害计算。',
    ],
  },
  statKeys: ATTR_STAT,
  summary: {
    total: out.length,
    fieldable: fieldable.length,
    withReference: withRef.length,
    missingReference: fieldable.filter((t) => !t.reference).map((t) => t.name),
  },
  titles: out,
}

fs.writeFileSync(OUT_JSON, JSON.stringify(doc, null, 1) + '\n')

// —— 核对表 ——
const yes = '✅'
const no = '—'
const scope = (t) => (t.fieldable ? `${t.localNames.length} 人可组` : t.localNames.length ? `缺 ${3 - t.localNames.length} 人` : '本名册无')
const refText = (t) => {
  if (!t.reference) return '**待补**'
  const parts = Object.entries(t.reference.stats).map(([k, v]) => `${STAT_CN[k]}+${v}`)
  for (const s of t.reference.special) {
    if (s.kind === 'trigger_boost') parts.push(`【${s.skill}】发动率+${s.amount}%`)
    else if (s.kind === 'cleanse') parts.push('第3回合移除主动/追击负面')
    else if (s.kind === 'damage_reduce') parts.push(`${s.position}受到${s.dmgType === 'physical' ? '攻击' : '策略'}伤害-${s.amount}%`)
  }
  return parts.join('　') + (t.reference.verified ? '（已核对）' : '')
}
const lines = []
lines.push('# 武将称号（组合）数据核对表')
lines.push('')
lines.push(`> 自动生成：\`node 工具/gen-title-data.mjs\`，勿手改。数据源：官网武将库 group 字段（${raw.fetched} 抓取）。`)
lines.push(`> 数值列为 2023-11 玩家盘点参考值（3 个五星档），**未标“已核对”的都要在游戏内复核**。`)
lines.push('')
lines.push(`- 组合总数：${out.length}`)
lines.push(`- 本名册（175 名五星）可组：${fieldable.length}`)
lines.push(`- 有参考数值：${withRef.length}`)
lines.push(`- 可组但缺数值：${doc.summary.missingReference.join('、') || '无'}`)
lines.push('')
lines.push('| 组合 | 官方加成属性 | 本名册可组 | 缺的成员 | 参考数值（3×五星） |')
lines.push('|---|---|---|---|---|')
const rows = [...out].sort((a, b) => Number(b.fieldable) - Number(a.fieldable)
  || Number(Boolean(b.reference)) - Number(Boolean(a.reference))
  || (a.id ?? 99) - (b.id ?? 99))
for (const t of rows) {
  lines.push(`| ${t.name} | ${t.attrs.join('、')} | ${scope(t)} | ${t.missingNames.join('、') || no} | ${refText(t)} |`)
}
lines.push('')
lines.push('> 备注：')
for (const t of out) {
  if (t.reference?.note) lines.push(`> - ${t.name}：${t.reference.note}`)
}
lines.push('')
fs.writeFileSync(OUT_MD, lines.join('\n'))

console.log(`组合 ${out.length} 个；可组 ${fieldable.length} 个；有参考数值 ${withRef.length} 个`)
console.log('可组但缺数值：', doc.summary.missingReference.join('、'))
console.log('写出：', path.relative(ROOT, OUT_JSON), path.relative(ROOT, OUT_MD))
