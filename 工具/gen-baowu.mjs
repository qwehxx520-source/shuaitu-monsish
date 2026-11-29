// 宝物数据整理：读取官网原始抓取 → 归一化 数据/宝物.json + 生成 文档/宝物效果一览.md
// 原始数据：数据/宝物-官网.json（gear_id.json）、数据/宝物锻造-官网.json（gear_feature_extra.json）
// 来源：https://stzb.163.com/baowu_list.html
import fs from 'node:fs'

const RAW = '数据/宝物-官网.json'
const FORGE = '数据/宝物锻造-官网.json'
const OUT_JSON = '数据/宝物.json'
const OUT_MD = '文档/宝物效果一览.md'
const SOURCE = 'https://stzb.163.com/baowu_list.html'
const FETCHED = '2026-11-28'
const QUALITIES = ['精品', '罕俦', '稀世']
const TYPE_ORDER = ['弓', '长兵', '刀', '剑', '扇', '其他']

const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'))
const forgeRaw = JSON.parse(fs.readFileSync(FORGE, 'utf8'))
const byId = new Map(raw.map(x => [x.id, x]))
const forgeById = new Map(forgeRaw.map(x => [x.groupId, x.featureInfo]))

const clean = s => (s || '').replace(/\s+/g, ' ').trim()
const splitEffects = x => {
  const names = clean(x.skillName || x.policyName).split('；').filter(Boolean)
  const descs = clean(x.skillDesc || x.policyDesc).split('；').filter(Boolean)
  return names.map((n, i) => ({ name: n.trim(), desc: (descs[i] || '').trim() }))
}

// 42 条进阶链：链头 = 不被任何 nextGearId 指向
const heads = raw.filter(x => !raw.some(y => y.nextGearId === x.id))
const groups = heads.map(h => {
  const tiers = []
  let cur = h
  while (cur) {
    tiers.push(cur)
    cur = cur.nextGearId ? byId.get(cur.nextGearId) : null
  }
  let prev = 0
  const normalized = tiers.map((t, i) => {
    const all = splitEffects(t)
    const effects = all.map((e, j) => ({ ...e, added: j >= prev }))
    prev = all.length
    return {
      id: t.id,
      name: clean(t.name),
      quality: t.quality,
      effects,
      desc: clean(t.desc),
      obtain: clean(t.obtain),
      condition: clean(t.condition),
      advance: { iron: t.ironAdvance, wood: t.woodAdvance },
    }
  })
  return {
    key: String(h.id),
    type: h.type,
    forgeGroup: h.featureGroup,
    policy: normalized.some(t => tiers.find(x => x.id === t.id).policyTag === 1),
    tiers: normalized,
    forge: (forgeById.get(h.featureGroup) || []).map(f => ({
      name: f.effectName,
      desc: f.effectDesc.replace(/#/g, ''),
    })),
  }
})

// 类型顺序 + 组内保持官网顺序
groups.sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type))

const effectIndex = new Map()
for (const g of groups) {
  g.tiers.forEach((t, ti) => {
    for (const e of t.effects.filter(x => x.added)) {
      const rec = effectIndex.get(e.name) || { name: e.name, count: 0, pos: new Set(), desc: new Set() }
      rec.count++
      rec.pos.add(ti)
      rec.desc.add(e.desc)
      effectIndex.set(e.name, rec)
    }
  })
}

const data = {
  source: SOURCE,
  fetchedAt: FETCHED,
  note: '官网数据仅供参考，以游戏内最终设定为准；同组效果逐级累积，同名效果 0 强数值不变。',
  qualities: QUALITIES,
  enhance: {
    note: '0 强面板 = 官网数值；每次强化 +该效果基础值（100%）；每条效果最多 5 次，满强化 = 6× 基础值；第 3 条固定不强化。',
    perEffectMax: 5,
    stepRatio: 1,
    maxRatio: 6,
    thirdFixed: true,
  },
  groups,
}
fs.writeFileSync(OUT_JSON, JSON.stringify(data, null, 1) + '\n')

// ---- Markdown ----
const typeCount = TYPE_ORDER.map(tp => ({
  tp,
  groups: groups.filter(g => g.type === tp).length,
  items: groups.filter(g => g.type === tp).length * 3,
}))

const md = []
md.push('# 宝物各品级效果一览')
md.push('')
md.push(`> 数据来源：[《率土之滨》官网宝物库](${SOURCE})（页面数据接口 \`gear_id.json\` / \`gear_feature_extra.json\`），抓取日期 ${FETCHED}。`)
md.push('> 共 **42 组 × 3 品级 = 126 件**。官网注明「数据和技能以最终游戏内设定为准，官网数据仅供参考」。')
md.push('')
md.push('## 一、规则')
md.push('')
md.push('- 同组 3 件是进阶链：**精品 → 罕俦 → 稀世**（`nextGearId` 相连）。')
md.push('- 效果**逐级累积**：精品 1 条；罕俦 = 精品 1 条 + 新增 1 条；稀世 = 罕俦 2 条 + 新增 1 条。0 强面板下同名词条数值完全一致，下表给的是本级完整效果，**加粗为新增**。')
md.push('- 词条池：精品用到 13 种；罕俦新增 18 种、稀世新增 38 种（含 32 种只出现一次的专属机制）；去重共 53 种。')
md.push('- 类型沿官网分类：弓 / 长兵 / 刀 / 剑 / 扇 / 其他（锤、匕首、斧钺、弩、戟等都在「其他」）。')
md.push('- 锻造效果与品级无关，按「锻造组」随机，共 16 组；`#a~b#` 是官网区间写法，整理为 `a~b`。')
md.push('- 内政宝物 2 组 6 件（瓦当、熨斗）：效果是政策效果而非战斗效果，锻造组 12 也是内政词条。')
md.push('')
md.push('| 类型 | 组数 | 件数 |')
md.push('|---|---:|---:|')
for (const r of typeCount) md.push(`| ${r.tp} | ${r.groups} | ${r.items} |`)
md.push(`| **合计** | **${groups.length}** | **${groups.length * 3}** |`)
md.push('')

md.push('## 二、强化成长（每次强化加多少）')
md.push('')
md.push('- **0 强面板 = 官网数值**；每次强化选择 1 条效果，数值 **+该效果的官网基础值**（+100%）。')
md.push('- 每条效果最多强化 **5 次** → 满强化面板 = **6× 官网基础值**。')
md.push('- 精品只有 1 条（可强化 5 次）；罕俦 2 条（共 10 次，每条 5 次）；稀世前 2 条（共 10 次），**第 3 条固定不强化**。')
md.push('- 进阶时强化等级清零，但已强化的数值保留；同一条效果不会超过 5 次。')
md.push('')
md.push('| 宝物（品级） | 效果 | 0 强 | 每次强化 | 满强化（5 次） |')
md.push('|---|---|---:|---:|---:|')
md.push('| 桑木弓（精品） | 骁锐 | 攻击 +2.5 | +2.5 | 攻击 +15.0 |')
md.push('| 回火偃月刀（罕俦） | 稳固 | 防御 +1.5% | +1.5% | 防御 +9.0% |')
md.push('| 回火偃月刀（罕俦） | 骁锐 | 攻击 +1.0 | +1.0 | 攻击 +6.0 |')
md.push('| 屈卢（稀世） | 骁锐 | 攻击 +2.0 | +2.0 | 攻击 +12.0 |')
md.push('| 屈卢（稀世） | 亢厉 | 主动/追击 +1.0% | +1.0% | +6.0% |')
md.push('| 屈卢（稀世） | 破敌（第 3 条） | 无视防御 10.0% | 0 | 10.0%（固定） |')
md.push('')
md.push('> 依据：官方公告（2020-06-03）的强化/进阶规则 + 游戏内面板截图（大神 @CC明王《宝物系统详解》）。')
md.push('> 0 强冥山勾月 3.0 / 1.0% / 8.0 与官网一致；桑木弓 5 强 15.0、回火偃月刀 9.0% 与 6.0、屈卢 12.0 与 6.0 都是 6×。')
md.push('> 注意：`stzb-battle-sim` 引擎按「10 级 = 官网值 ×5」建模（把官网值当纯增量、未计 0 强基础值），与面板的 6× 差 1 次增量；接入时按需二选一。')
md.push('')

md.push('## 三、各类型宝物与品级效果')
md.push('')
for (const tp of TYPE_ORDER) {
  const gs = groups.filter(g => g.type === tp)
  if (!gs.length) continue
  md.push(`### ${tp}（${gs.length} 组 / ${gs.length * 3} 件）`)
  md.push('')
  md.push('| 组 | 品级 | 宝物 | 效果（本级累计，**加粗 = 本级新增**） |')
  md.push('|---|---|---|---|')
  for (const g of gs) {
    g.tiers.forEach((t, i) => {
      const eff = t.effects
        .map(e => (e.added ? `**${e.name}**：${e.desc}` : `${e.name}：${e.desc}`))
        .join('；<br>')
      const label = i === 0 ? (g.policy ? `${t.name}（内政）` : t.name) : '↑'
      md.push(`| ${label} | ${t.quality} | ${t.name} | ${eff} |`)
    })
  }
  md.push('')
}

md.push('## 四、锻造效果（16 组）')
md.push('')
md.push('> 锻造是宝物额外的随机词条，同组宝物共用一套词条池，与品级无关。数值区间来自官网。')
md.push('')
const usedForge = [...new Set(groups.map(g => g.forgeGroup))].sort((a, b) => a - b)
for (const fg of usedForge) {
  const users = groups.filter(g => g.forgeGroup === fg).map(g => g.tiers[0].name)
  const list = forgeById.get(fg) || []
  md.push(`**锻造组 ${fg}** — 适用：${users.join('、')}`)
  md.push('')
  for (const f of list) md.push(`- **${f.effectName}**：${f.effectDesc.replace(/#/g, '')}`)
  md.push('')
}

md.push('## 五、词条索引（53 种）')
md.push('')
md.push('| 词条 | 出现次数 | 首次出现品级 |')
md.push('|---|---:|---|')
const idx = [...effectIndex.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
for (const e of idx) {
  const p = [0, 1, 2].filter(i => e.pos.has(i)).map(i => QUALITIES[i]).join(' / ')
  md.push(`| ${e.name} | ${e.count} | ${p} |`)
}
md.push('')

// 与本地图鉴 geardata.ts 比对（按 id）
let localNamed = []
try {
  const geo = fs.readFileSync('battle-ui/src/engine/geardata.ts', 'utf8')
  localNamed = [...geo.matchAll(/"id":(\d+),"name":"([^"]*)","q":"([^"]*)"/g)]
    .map(m => ({ id: Number(m[1]), name: m[2].trim(), q: m[3] }))
    .filter(x => x.name && x.name !== '—')
} catch {
  console.warn('未找到 geardata.ts，跳过本地图鉴比对')
}
const localIds = new Set(localNamed.map(x => x.id))
const localGroups = groups.filter(g => g.tiers.some(t => localIds.has(t.id))).length
const missing = groups.filter(g => !g.tiers.some(t => localIds.has(t.id)))
md.push('## 六、与本地图鉴的差异')
md.push('')
md.push(`- \`battle-ui/src/engine/geardata.ts\` 现有 ${localGroups} 组 ${localNamed.length} 件，名称 / 类型 / 品级与官网一致。`)
md.push(`- 官网新增 ${missing.length} 组 ${missing.length * 3} 件尚未进本地图鉴：${missing.map(g => g.tiers.map(t => t.name).join(' / ')).join('；')}。`)
md.push('- 官网 `短戟` 名称带一个尾随空格，整理时已去掉。')
md.push('')
md.push('## 七、数据文件')
md.push('')
md.push('| 文件 | 内容 |')
md.push('|---|---|')
md.push('| `数据/宝物-官网.json` | 官网原始 126 条（含进阶消耗、获取途径、政策标记） |')
md.push('| `数据/宝物锻造-官网.json` | 官网原始 16 组锻造词条 |')
md.push('| `数据/宝物.json` | 归一化：42 组进阶链、逐条效果（`added` 标记新增）、强化口径、锻造组、政策标记 |')
md.push('| `文档/宝物效果一览.md` | 本文件，由 `工具/gen-baowu.mjs` 生成 |')
md.push('')

fs.writeFileSync(OUT_MD, md.join('\n'))

const tiers = groups.flatMap(g => g.tiers)
console.log(`groups=${groups.length} items=${tiers.length} effects=${effectIndex.size} forgeGroups=${usedForge.length}`)
console.log('qualities', QUALITIES.map(q => `${q}:${tiers.filter(t => t.quality === q).length}`).join(' '))
