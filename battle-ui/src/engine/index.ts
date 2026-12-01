import { troopByName, TROOP_RANGE_DELTA } from '../troops'
import { chizhongBonus } from '../traitGrowth'
import { HEROES, calcTroops, isFemaleHero, type UnitCfg } from '../data'
import { ENGINE_SKILLS } from './skilldata'

const SKILL_NAME: Record<string, string> = Object.fromEntries(ENGINE_SKILLS.map(s => [s.id, s.name]))
import { engineSkill, runBattle, type LogGroup, type UnitSeed } from './battle'

/**
 * 真引擎入口：把 UI 的 UnitCfg 转成战斗单位，跑 N 场，返回胜率与一份样例战报。
 * 战法效果只解释伤害 / 治疗 / 状态三类，其余复杂分支按第一条支路近似。
 */
export interface SimResult {
  n: number
  winRate: number
  ci: number
  draws: number
  ms: number
  log: string[]
  groups: LogGroup[]
  sides: Record<string, 'atk' | 'def'>
  rounds: number
  /** 本次运行使用的基准种子（可用于复现） */
  seed: number
  /** 样例对局的胜负（大营阵亡判胜负，8 回合双方大营都在判平） */
  result: 'win' | 'lose' | 'draw'
  /** 样例对局的统计：普攻次数/伤害、各战法释放次数/伤害/治疗、跨武将伤害 */
  stats: import('./battle').BattleStats
  /** 样例战报的结构化事件（用于导出/换格式） */
  events: import('./events').BattleEvent[]
  /** 本次运行实际使用的阵容（快照，便于核对战报是否过期） */
  lineup: { side: 'atk' | 'def'; name: string; skills: string[] }[]
  final: { name: string; side: 'atk' | 'def'; pos: number; hp: number; maxHp: number; alive: boolean; morale: number; wounded: number }[]
}

/** splitmix32 终混：把相邻输入打散，避免相邻场次种子相关 */
export function splitmix32(x: number): number {
  x = (x + 0x9e3779b9) | 0
  let z = x
  z ^= z >>> 16; z = Math.imul(z, 0x21f0aaad)
  z ^= z >>> 15; z = Math.imul(z, 0x735a2d97)
  z ^= z >>> 15
  return z >>> 0
}

function factionBonus(ids: string[]): Map<string, number> {
  const cnt = new Map<string, number>()
  for (const id of ids) {
    const h = HEROES.find(x => x.id === id)
    if (h) cnt.set(h.faction, (cnt.get(h.faction) ?? 0) + 1)
  }
  const out = new Map<string, number>()
  for (const [f, n] of cnt) out.set(f, n >= 3 ? 0.1 : n === 2 ? 0.08 : 0)
  return out
}

function build(cfgs: UnitCfg[], side: 'atk' | 'def', morale = 100, role: 'atk' | 'def' = side, terrain: 'field' | 'building' = 'field'): UnitSeed[] {
  // 阵营加成统一由 Battle.start() 施加，这里不再乘一次（避免双重计算）
  return cfgs.map((cfg, slot) => {
    const h = HEROES.find(x => x.id === cfg.heroId) ?? HEROES[0]
    const t = cfg.level - 1
    const extra = cfg.traitId === 'dili' ? (cfg.traitAlloc ?? [0, 0, 0, 0]) : [0, 0, 0, 0]
    // 精进：指定属性 = 基础值 × 5%
    const JIN = ['atk', 'def', 'strategy', 'speed']
    const jingjinIdx = cfg.traitId === 'jingjin' ? JIN.indexOf(cfg.traitOption ?? '') : -1
    const coreVal = (i: number) => Math.round(baseArr[i] + growthArr[i] * t + (cfg.points[i] ?? 0))
    const val = (i: number) => {
      // 基础属性 = 1级属性 + 成长 ×(等级-1) + 自由点（砥砺为额外加成，不计入基础值）
      const basic = baseArr[i] + growthArr[i] * t + (cfg.points[i] ?? 0)
      let v = Math.round(basic + (extra[i] ?? 0))
      // 精进固定 5%，基础属性（等级/加点）变化后随之重算
      if (i === jingjinIdx) v += Math.round(basic * 0.05)
      // 兵种特性：涣散全属性 -10%；利刃每个非主动战法攻击 +22；负重速度 -15；铁戟攻方攻击/守方防御 +8%
      if (has('涣散')) v = Math.round(v * 0.9)
      if (i === 0 && has('利刃')) v += 22 * Math.min(3, nonActive)
      if (i === 3 && has('负重')) v -= 15
      if (i === 3 && has('轻装')) v += 15
      if (i <= 2 && has('无畏')) v += 18
      // 地利：前锋防御+24；中军防御/谋略+10；大营攻防谋+6
      if (has('地利')) {
        if (posName === '前锋' && i === 1) v += 24
        if (posName === '中军' && (i === 1 || i === 2)) v += 10
        if (posName === '大营' && i <= 2) v += 6
      }
      if (has('铁戟') && i === (role === 'atk' ? 0 : 1)) v = Math.round(v * 1.08)
      return Math.max(1, v)
    }
    // 纵横：阵营改为指定阵营，参与阵营加成统计
    const faction = cfg.traitId === 'zongheng' && cfg.traitOption ? cfg.traitOption : h.faction
    // 出师·持重：基础与成长属性提升（按武将+主战法查表）
    const cz = cfg.traitId === 'chushi_chizhong' ? chizhongBonus(h.name, h.main) : undefined
    const baseArr = [0, 1, 2, 3].map(i => h.base[i] + (cz && i < 3 ? cz.base[i] : 0))
    const growthArr = [0, 1, 2, 3].map(i => h.growth[i] + (cz && i < 3 ? cz.growth[i] : 0))
    // 兵种转换：已转换则用新兵种的兵系与攻击距离修正
    const picked = cfg.troop ? troopByName(cfg.troop) : undefined
    const rangeDelta = 0
    // —— 兵种特性 ——
    const traitNames = [...(picked?.traits.map(x => x.name) ?? []), ...(cfg.learned ?? [])].filter(Boolean) as string[]
    const has = (n: string) => traitNames.includes(n)
    const rangeTraitDelta = (has('短兵') ? -1 : 0) + (has('远离') || has('策马') ? 1 : 0)
    const posName = ['大营', '中军', '前锋', '前锋', '中军', '大营'][side === 'atk' ? slot : 3 + slot]
    const nonActive = cfg.skills.filter(id => {
      if (!id) return false
      const sk = engineSkill(id)
      return sk && String(sk.type) !== '主动' && String(sk.type) !== 'active'
    }).length
    void terrain
    const traitLog = traitNames.map(n => ({ name: n, lines: [] as string[] }))
    const push = (n: string, line: string) => { const e = traitLog.find(x => x.name === n); if (e) e.lines.push(line) }
    if (has('负重')) push('负重', `【${h.name}】【负重】的效果使【${h.name}】的速度属性降低了15(${val(3)})`)
    if (has('利刃')) push('利刃', `【${h.name}】【利刃】的效果使【${h.name}】的攻击属性提高了${22 * Math.min(3, nonActive)}(${val(0)})`)
    if (has('涣散')) push('涣散', `【${h.name}】【涣散】的效果使【${h.name}】的攻击、防御、谋略、速度降低了10%`)
    if (has('护主')) push('护主', `【${h.name}】【护主】使【${h.name}】受到的追击战法伤害降低20%`)
    if (has('铁意')) {
      push('铁意', `【${h.name}】【铁意】使【${h.name}】受到攻击伤害降低6%`)
      push('铁意', `【${h.name}】【铁意】使【${h.name}】受到策略攻击伤害降低6%`)
    }
    if (has('守备')) push('守备', `【${h.name}】【守备】使【${h.name}】受到的所有伤害降低6%${role === 'def' ? '，作为防守方额外降低10%' : ''}`)
    if (has('披甲')) push('披甲', `【${h.name}】【披甲】使【${h.name}】受到的主动战法伤害降低12%`)
    if (has('长柄')) push('长柄', `【${h.name}】【长柄】使【${h.name}】造成所有伤害提高8%`)
    if (has('列阵')) push('列阵', `【${h.name}】【列阵】使【${h.name}】主动战法伤害提高10%`)
    if (has('勇毅')) push('勇毅', `【${h.name}】【勇毅】使【${h.name}】受到弓兵和步兵的策略伤害降低15%`)
    if (has('野战')) push('野战', terrain === 'field'
      ? `【${h.name}】【野战】使【${h.name}】在野地造成的所有伤害提高18%`
      : `【${h.name}】【野战】使【${h.name}】在建筑领地造成的所有伤害降低8%`)
    if (has('轻装')) push('轻装', `【${h.name}】【轻装】的效果使【${h.name}】的速度属性提高了15(${val(3)})`)
    if (has('出奇')) push('出奇', `【${h.name}】【出奇】使【${h.name}】第1回合受到的所有伤害降低60%`)
    if (has('难测')) push('难测', `【${h.name}】【难测】使【${h.name}】受到的普通攻击及追击战法伤害降低25%`)
    if (has('马铠')) push('马铠', `【${h.name}】【马铠】使【${h.name}】前3回合受到的普通攻击和追击伤害降低20%`)
    if (has('扰后')) push('扰后', `【${h.name}】【扰后】使【${h.name}】对敌军中军及大营造成的伤害提高10%`)
    if (has('短兵')) push('短兵', `【${h.name}】【短兵】使【${h.name}】的攻击距离-1(${Math.max(1, h.range + rangeTraitDelta)})`)
    if (has('远离')) push('远离', `【${h.name}】【远离】使【${h.name}】的攻击距离+1(${Math.max(1, h.range + rangeTraitDelta)})`)
    if (has('策马')) push('策马', `【${h.name}】【策马】使【${h.name}】的攻击距离+1(${Math.max(1, h.range + rangeTraitDelta)})`)
    if (has('无畏')) push('无畏', `【${h.name}】【无畏】使【${h.name}】的攻击、防御、谋略属性提高18(${val(0)})`)
    if (has('弩弓')) push('弩弓', `【${h.name}】【弩弓】使【${h.name}】造成所有伤害提高8%`)
    if (has('繁盛')) push('繁盛', `【${h.name}】【繁盛】使【${h.name}】在非建筑领地造成的所有伤害提高15%`)
    if (has('隐蔽')) push('隐蔽', `【${h.name}】【隐蔽】使【${h.name}】在非建筑领地受到的所有伤害降低10%`)
    if (has('果劲')) push('果劲', `【${h.name}】【果劲】使【${h.name}】战斗开始后前2回合受到的所有伤害降低20%`)
    if (has('观隙')) push('观隙', `【${h.name}】【观隙】使【${h.name}】造成的持续性伤害提高20%`)
    if (has('火矢')) push('火矢', `【${h.name}】【火矢】使【${h.name}】造成的火攻、燃烧伤害提高20%`)
    if (has('文韬')) push('文韬', `【${h.name}】【文韬】使【${h.name}】第3回合起每回合首次策略伤害提高15%`)
    if (has('地利')) push('地利', `【${h.name}】【地利】使【${h.name}】获得站位加成（${posName}）`)
    if (has('齐射')) push('齐射', `【${h.name}】【齐射】使【${h.name}】前3回合造成的所有伤害提高15%`)
    if (has('迂回')) push('迂回', `【${h.name}】【迂回】使【${h.name}】受到的所有伤害降低8%`)
    if (has('直射')) push('直射', `【${h.name}】【直射】使【${h.name}】正式回合起造成伤害提高10%，与目标距离每远1格降低2%`)
    if (has('散射')) push('散射', `【${h.name}】【散射】使【${h.name}】首次普通攻击同时攻击附近敌军（伤害率40%）`)
    if (has('挫锐')) push('挫锐', `【${h.name}】【挫锐】使【${h.name}】对兵力最高敌军造成的所有伤害提高18%`)
    if (has('疾射')) push('疾射', `【${h.name}】【疾射】使【${h.name}】首回合普通攻击后对目标附近敌军造成伤害（伤害率50%）`)
    if (has('固守')) push('固守', `【${h.name}】【固守】使【${h.name}】在建筑领地且为防守方时受到的所有伤害降低15%`)
    if (has('金戈')) push('金戈', `【${h.name}】【金戈】使【${h.name}】作为进攻方时前4回合每回合首次攻击伤害提高25%`)
    if (has('点燃')) push('点燃', `【${h.name}】【点燃】使【${h.name}】普通攻击后额外触发1次目标身上的燃烧效果`)
    if (has('兴仁')) push('兴仁', `【${h.name}】【兴仁】使【${h.name}】受到恢复效果后，下回合受到伤害降低6%，可叠加3层`)
    if (has('绝援')) push('绝援', `【${h.name}】【绝援】使【${h.name}】普通攻击后有20%几率令目标无法恢复兵力，持续1回合`)
    if (has('青囊')) push('青囊', `【${h.name}】【青囊】使【${h.name}】每受到2次伤害恢复兵力（恢复率60%）`)
    if (has('连射')) push('连射', `【${h.name}】【连射】使【${h.name}】每回合有30%几率进行两次普通攻击（首回合必定）`)
    if (has('毒矢')) push('毒矢', `【${h.name}】【毒矢】使【${h.name}】普通攻击后有几率令目标陷入动摇、恐慌或妖术（伤害率80%）`)
    if (has('善弓')) push('善弓', `【${h.name}】【善弓】使【${h.name}】可学习弓兵战法`)
    if (has('骑射')) push('骑射', `【${h.name}】【骑射】使【${h.name}】自身所有战法距离+1`)
    if (has('木械')) push('木械', `【${h.name}】【木械】使【${h.name}】受到妖术、恐慌、动摇伤害降低30%，受到火攻、燃烧伤害提高15%`)
    if (has('冲锋')) push('冲锋', `【${h.name}】【冲锋】使【${h.name}】首次普通攻击后令目标陷入混乱，持续1回合`)
    if (has('粮援')) push('粮援', `【${h.name}】【粮援】使【${h.name}】第2、4、6、8回合行动前恢复兵力（恢复率60%）`)
    if (has('冲阵')) push('冲阵', `【${h.name}】【冲阵】使【${h.name}】前4次造成的所有伤害提高18%`)
    if (has('横行')) push('横行', `【${h.name}】【横行】使【${h.name}】攻击时无视目标10%的防御属性`)
    if (has('迎击')) push('迎击', `【${h.name}】【迎击】使【${h.name}】前2回合受到普通攻击时进行反击（伤害率75%）`)
    if (has('疾行')) push('疾行', `【${h.name}】【疾行】使【${h.name}】前3回合优先行动`)
    if (has('先发')) push('先发', `【${h.name}】【先发】使【${h.name}】前2回合优先行动`)
    if (has('不屈')) push('不屈', `【${h.name}】【不屈】使【${h.name}】处于混乱、暴走、犹豫、怯战时受到的所有伤害降低25%`)
    if (has('野性')) {
      push('野性', `【${h.name}】【野性】使【${h.name}】不受指挥战法影响`)
      push('野性', `【${h.name}】【野性】使【${h.name}】受到的所有伤害降低10%`)
    }
    if (has('藤甲')) push('藤甲', `【${h.name}】【藤甲】使【${h.name}】受到除火攻、燃烧外的所有伤害降低30%`)
    if (has('铁戟')) push('铁戟', role === 'atk'
      ? `【${h.name}】【铁戟】的效果使【${h.name}】的攻击属性提高了8%(${val(0)})`
      : `【${h.name}】【铁戟】的效果使【${h.name}】的防御属性提高了8%(${val(1)})`)
    return {
      name: h.name,
      side,
      pos: side === 'atk' ? slot : 3 + slot,
      hp: calcTroops(cfg.level, cfg.red),
      atk: val(0),
      def: val(1),
      strategy: val(2),
      speed: val(3),
      core: { atk: coreVal(0), def: coreVal(1), strategy: coreVal(2), speed: coreVal(3) },
      range: Math.max(1, h.range + rangeTraitDelta),
      faction,
      troop: picked?.family ?? h.troop ?? '',
      troopName: picked?.name ?? ({ infantry: '步兵', cavalry: '骑兵', archer: '弓兵' } as Record<string, string>)[h.troop ?? ''] ?? '',
      troopTraits: traitNames,
      role,
      terrain,
      traitLog,
      skills: cfg.skills.map(id => engineSkill(id)).filter((s): s is NonNullable<typeof s> => !!s),
      traitId: cfg.traitId,
      morale,
      treasure: cfg.treasure,
      cost: h.cost,
      female: isFemaleHero(h),
    }
  })
}

/** 只跑一场（用于「再打一场」）：沿用同一基准种子，取序列里的第 index 场 */
/** 单场胜负 → 战报印章 */
export function resultOf(win: string | null): 'win' | 'lose' | 'draw' {
  return win === 'atk' ? 'win' : win === 'def' ? 'lose' : 'draw'
}

export async function simulateOnce(
  ours: UnitCfg[],
  foes: UnitCfg[],
  seedBase: number,
  index: number,
  moraleAtk = 120,
  moraleDef = 120,
  role: 'atk' | 'def' = 'atk',
  terrain: 'field' | 'building' = 'field',
): Promise<{ win: string | null; final: SimResult['final']; groups: LogGroup[]; log: string[]; rounds: number }> {
  const a = build(ours, 'atk', moraleAtk, role, terrain)
  const d = build(foes, 'def', moraleDef, role === 'atk' ? 'def' : 'atk', terrain)
  const seed = (Math.imul(index + 1, 0x9e3779b1) ^ (seedBase >>> 0)) >>> 0
  const r = runBattle(seed, a, d, true)
  const rounds = r.groups.length ? r.groups[r.groups.length - 1].round : 0
  return { win: r.win, final: r.final, groups: r.groups, log: r.log, rounds }
}

export async function simulate(
  ours: UnitCfg[],
  foes: UnitCfg[],
  n: number,
  mode: 'atk' | 'def' = 'atk',
  /** 指定基准种子可复现；不传则本次随机 */
  seedBase?: number,
  /** 双方初始士气，默认各 120（低于 100 会按比例减伤） */
  moraleAtk = 120,
  moraleDef = 120,
  terrain: 'field' | 'building' = 'field',
): Promise<SimResult> {
  const base = (seedBase ?? ((Math.random() * 0x100000000) >>> 0)) >>> 0
  const t0 = performance.now()
  const a = build(ours, 'atk', moraleAtk)
  const d = build(foes, 'def', moraleDef)

  let win = 0
  let draw = 0
  const CHUNK = 250
  for (let i = 0; i < n; i++) {
    const seed = splitmix32((Math.imul(i + 1, 0x9e3779b1) ^ base) >>> 0)
    const { win: w } = runBattle(seed, a, d, false)
    if (w === 'atk') win++
    else if (w === null) draw++
    if (i % CHUNK === CHUNK - 1) await new Promise(r => setTimeout(r, 0))
  }

  const winRate = win / n
  const ci = 1.96 * Math.sqrt((winRate * (1 - winRate)) / n)
  const sample = runBattle(base, a, d, true)
  const sides: Record<string, 'atk' | 'def'> = {}
  for (const u of [...ours]) sides[u.heroId] = 'atk'
  const nameOf: Record<string, 'atk' | 'def'> = {}
  for (const s of a) nameOf[s.name] = 'atk'
  for (const s of d) nameOf[s.name] = 'def'
  const rounds = sample.groups.length ? sample.groups[sample.groups.length - 1].round : 0

  const lineup = [
    ...ours.map(c => ({ side: 'atk' as const, name: HEROES.find(h => h.id === c.heroId)?.name ?? c.heroId,
      skills: c.skills.filter(Boolean).map(id => SKILL_NAME[id!] ?? id!) })),
    ...foes.map(c => ({ side: 'def' as const, name: HEROES.find(h => h.id === c.heroId)?.name ?? c.heroId,
      skills: c.skills.filter(Boolean).map(id => SKILL_NAME[id!] ?? id!) })),
  ]

  return {
    events: sample.events,
    lineup,
    n, winRate, ci, draws: draw, ms: performance.now() - t0,
    log: sample.log, groups: sample.groups, sides: nameOf, rounds, final: sample.final, seed: base, stats: sample.stats,
    result: resultOf(sample.win),
  }
}
