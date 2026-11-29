import fs from 'node:fs'
const R = JSON.parse(fs.readFileSync('/tmp/reg-build/registry.json', 'utf8'))
const TYPE = { passive: '被动', command: '指挥', active: '主动', pursuit: '追击' }
const FLAGS = ['attackScaled', 'strategyScaled', 'defenseScaled', 'speedScaled']

function effText(o) {
  if (o.type && !o.kind) {
    const v = o.rate ?? o.amount ?? ''
    return `状态[${o.type} ${v}]`
  }
  switch (o.kind) {
    case 'physical_damage': case 'positional_physical_damage': return `物攻${o.rate ?? 100}%`
    case 'strategy_damage': return `策攻${o.rate ?? 100}%`
    case 'heal': return `治疗${o.rate ?? 100}%`
    case 'grant_damage_boost': return `增伤${o.rate ?? ''}%`
    case 'inflict_status': {
      const list = Array.isArray(o.status) ? o.status : o.status ? [o.status] : []
      return '施加[' + list.map(x => `${x.type} ${x.rate ?? x.amount ?? ''}`).join('|') + ']'
    }
    default: return o.kind
  }
}

const missing = []   // 有成长率但没标属性
const noGrowthSkills = []

for (const s of R) {
  let hasGrowth = false
  const walk = (o, top) => {
    if (!o || typeof o !== 'object') return
    if (Array.isArray(o)) { o.forEach(x => walk(x, false)); return }
    if (o.growthRate) {
      hasGrowth = true
      if ((o.kind || o.type) && !FLAGS.some(f => o[f])) missing.push({ skill: s, text: effText(o), growth: o.growthRate })
    }
    Object.values(o).forEach(v => walk(v, false))
  }
  walk(s, true)
  if (!hasGrowth) noGrowthSkills.push(s)
}

let out = `成长率与固定值清单
========================================================================

当前引擎规则：
    1. 没有标注 growthRate 的效果 → 按固定值处理。
    2. 有 growthRate、但没标注受哪项属性影响 → 也按固定值处理，等你确认。
    3. 只有同时标了 growthRate 和 attackScaled / strategyScaled / defenseScaled / speedScaled 的，
       才按「初始值 + 成长率 × (对应属性 - 80)」计算。

共 ${R.length} 条战法。


========================================================================
一、有成长率、但没有标注受哪项属性影响（${missing.length} 条）
    这些现在按固定值算，需要你补「受什么影响」
========================================================================

`
for (const x of missing) {
  out += `${x.skill.name} (${x.skill.id}) [${TYPE[x.skill.type]}] | ${x.text} | 成长率 ${x.growth}\n`
}

out += `

========================================================================
二、整条战法没有任何成长率（${noGrowthSkills.length} 条）—— 全部按固定值
========================================================================

`
for (const s of noGrowthSkills) {
  out += `${s.name} (${s.id}) [${TYPE[s.type]}]\n`
}

fs.writeFileSync('/root/workspace/成长率与固定值.txt', out)
console.log('一', missing.length, '二', noGrowthSkills.length, '字节', Buffer.byteLength(out))
