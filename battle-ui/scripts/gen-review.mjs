import fs from 'node:fs'

const R = JSON.parse(fs.readFileSync('/tmp/reg-build/registry.json', 'utf8'))
const TYPE = { passive: '被动', command: '指挥', active: '主动', pursuit: '追击' }
const MODE = { random_single: '单体', group: '群体', all: '全体', self: '自己' }
const SIDE = { enemy: '敌军', ally: '友军', self: '自己' }
const CN = {
  damage_reduce: '减伤', damage_boost: '增伤', attack_buff: '攻击', defense_buff: '防御',
  strategy_buff: '谋略', speed_buff: '速度', range_buff: '攻击距离', skill_range_buff: '战法距离',
  cowardice: '怯战', hesitation: '犹豫', confusion: '混乱', rampage: '暴走', taunt: '挑衅', siege: '围困',
  burning: '燃烧', panic: '恐慌', unrest: '动摇', sorcery: '妖术', ignite: '火攻',
  evasion: '规避', combo: '连击', split: '分兵', counter: '反击', cover: '援护', insight: '洞察',
  priority: '先手', ignore_evasion: '无视规避', cowardice_immune: '免疫怯战', trigger_boost: '发动率',
  morale_boost: '士气', rest: '休整', heal_up: '治疗', retaliate: '反击', jump_prep: '跳过准备',
}
const gtxt = (g) => (g == null ? '' : `+${Math.round(g * 1000) / 1000}%/点`)
const pct = v => (typeof v === 'number' && Math.abs(v) <= 1 ? `${Math.round(v * 100)}%` : String(v))
const dur = d => (d === 999 ? '永久' : Array.isArray(d) ? `${d.join('-')}回合` : `${d ?? 1}回合`)
const st = x => `${CN[x.type] ?? x.type}${x.rate != null ? pct(x.rate) : x.amount != null ? x.amount : ''}(${dur(x.duration)})`

const DT = { physical: '攻击', strategy: '策略' }
const stf = x => {
  const t = CN[x.type] ?? x.type
  const raw = x.rate != null ? x.rate : x.amount
  const v = x.rate != null
    ? (Math.abs(x.rate) <= 1 ? Math.round(x.rate * 100) + '%' : x.rate + '%')
    : (raw ?? '')
  const d = x.damageType ? `[${DT[x.damageType] ?? x.damageType}]` : ''
  const extra = x.decayFifths ? `衰减1/${x.decayFifths}` : ''
  return `${t}${d}${v}${gtxt(x.growthRate)}(${dur(x.duration)}${extra ? '，' + extra : ''})`
}

function eff(e) {
  switch (e.kind) {
    case 'physical_damage':
    case 'positional_physical_damage': {
      let s = `物攻${e.rate ?? 100}%`
      s += gtxt(e.growthRate)
      if (e.repeats) s += `×${e.repeats}`
      if (e.ratePerRepeat) s += `+${e.ratePerRepeat}/次`
      return s
    }
    case 'strategy_damage': {
      let s = `策攻${e.rate ?? 100}%`
      s += gtxt(e.growthRate)
      return s
    }
    case 'heal': {
      let s = `治疗${e.rate ?? 100}%`
      s += gtxt(e.growthRate)
      return s
    }
    case 'inflict_status': {
      const list = Array.isArray(e.status) ? e.status : e.status ? [e.status] : []
      const names = list.map(stf)
      return `施加[${names.join('|')}]`
    }
    case 'conditional': {
      const k = Object.keys(e.require ?? e.unless ?? {}).join('/') || '?'
      return `条件(${k})`
    }
    case 'chance_group': return `分支${Math.round((e.chance ?? 1) * 100)}%`
    case 'random_pick': return `随机${(e.options ?? []).length}选1`
    case 'morale_branch': return '士气分支'
    case 'remove_debuffs': return '净化自身'
    case 'remove_buffs': return '移除增益'
    case 'grant_evasion': return `给规避${e.stacks ?? 1}层`
    case 'grant_damage_boost': return `增伤${e.rate ?? ''}%` + gtxt(e.growthRate)
    case 'grant_first_aid': return '急救'
    case 'schedule_strike': return '延迟打击'
    default: return `⚠${e.kind}`
  }
}

const line = s => {
  const parts = []
  parts.push(`距${s.range ?? 0}`)
  parts.push(`${Math.round(Math.min(1, s.triggerRate ?? 1) * 100)}%`)
  if (s.targetMode === 'self') parts.push('自己')
  else {
    const side = SIDE[s.targetSide ?? 'enemy'] ?? ''
    const mode = MODE[s.targetMode ?? 'random_single'] ?? ''
    if (mode) parts.push(side + mode)
  }
  if (s.prepare) parts.push('准备1回合')
  const outs = (s.output ?? []).map(eff).filter(Boolean)
  const extra = []
  for (const [k, label] of [['onHurt', '受伤时'], ['roundStartRepeat', '回合开始'], ['roundStartChance', '回合开始'], ['afterActive', '主动后'], ['onBasicHit', '普攻命中'], ['onPursuitAttempt', '追击判定'], ['onActiveAttempt', '主动判定'], ['onHeal', '治疗时'], ['onDotReceived', '受伤持续'], ['afterEnemyAct', '敌行动后'], ['hurtEvery', '受伤累计'], ['afterAct', '行动后'], ['lastActStrike', '行动末'], ['healOnDamage', '受伤回血'], ['roundEndOutput', '回合结束'], ['prepOutput', '准备阶段']]) {
    if (s[k]?.output?.length) extra.push(`${label}:${s[k].output.map(eff).join('+')}`)
  }
  if (s.delayedOutput?.output) extra.push(`第${s.delayedOutput.atRound}回合:${s.delayedOutput.output.map(eff).join('+')}`)
  for (const d of s.delayedOutputs ?? []) if (d.output) extra.push(`第${d.atRound}回合:${d.output.map(eff).join('+')}`)
  if (s.roundRepeat) extra.push(`每回合重复${s.roundRepeat.startRound}-${s.roundRepeat.endRound}`)
  if (s.initialOutput?.length) extra.push(`初始:${s.initialOutput.map(eff).join('+')}`)
  const body = outs.length ? outs.join('；') : (extra.length ? '' : '⚠空')
  const all = [body, ...extra].filter(Boolean).join('；')
  return `${s.name} (${s.id}) | ${parts.join(' | ')} | ${all || '⚠空'}`
}

const groups = { passive: [], command: [], active: [], pursuit: [] }
for (const s of R) (groups[s.type] ?? groups.active).push(s)

let out = `战法效果校对表
========================================================================

共 395 条战法，按类型分四节。

「当前效果」= 引擎现在实际执行的效果。不对就在行尾用 -> 写正确效果。
以「⚠」开头的效果表示引擎不认识、目前直接跳过，这类最需要补。

格式：
    名称 (id) | 距离 | 发动率 | 目标 | 当前效果 [-> 正确效果]

示例：
    突进 (tujin) | 距1 | 25% | 敌军单体 | 物攻115% -> 对敌军单体造成 115% 攻击伤害

说明：
    「永久」= 持续到战斗结束
    「受伤时:」「主动后:」「普攻命中:」前缀 = 触发式效果
    「敌军单体 / 友军群体 / 自己」= 目标选择方式
    「准备1回合」= 需要准备一回合再发动

`

for (const k of ['passive', 'command', 'active', 'pursuit']) {
  const arr = groups[k]
  out += `\n\n========================================================================\n${TYPE[k]}（${arr.length}）\n========================================================================\n\n`
  for (const s of arr) out += line(s) + '\n'
}

// 绝不要覆盖用户手改的校对表：只写旁路文件
const target = '/root/workspace/战法效果-校对表.generated.txt'
fs.writeFileSync(target, out)
console.log('行数', out.split('\n').length, '字节', Buffer.byteLength(out))
const warn = R.filter(s => !(s.output ?? []).length).length
console.log('空效果战法', warn)
