import * as L from './logtext'
import * as LOG from './logtext'
import { TEMPLATE_TEXT } from './logtext'
import type {
  BattleEvent, DamageEvent, DamageModifierEvent, HealEvent,
  StatusApplyEvent, StatusExpireEvent, TriggerChanceEvent, TriggerFailEvent,
  EffectChanceEvent, EffectNoneEvent, RemoveEffectEvent, RemoveNoneEvent, LineEvent,
} from './events'
import { renderEvent } from './logrender'
import { cn } from './logtext'
import type { EngineBlock, EngineEffect, EngineSkill, EngineStatus, SkillKind, TreasureHookItem, TreasureLoadout } from './types'
import { resolveTreasure, treasureBuffs, TREASURE_DEFS } from './treasure'
import { ENGINE_SKILLS } from './skilldata'
import { AWAKE_RULES, SKILL_PATCHES } from './patches'
import type { CounterCfg } from './patches'

export type Side = 'atk' | 'def'
export type Win = Side | null

const MAX_ROUND = 8
const WOUND_RATIO = 0.8257
const WOUND_DECAY = 0.13
const MOD_FLOOR = -0.9
/** 战法类型优先级：被动 > 指挥 > 主动 > 追击 */
type CounterDir = 'dealDamage' | 'takeDamage' | 'active' | 'pursuit' | 'basicAttack' | 'allyActive' | 'activeAttempt'
const PRIO: Record<SkillKind, number> = { passive: 4, command: 3, active: 2, pursuit: 1 }
/** 例外：被动战法但镇静按主动优先级处理 */
const CLEANSE_AS_ACTIVE = new Set(['leishi_yingji'])
const TROOP_MAGIC = { a: 178, b: 6459 }
const TROOP_PHYS = { a: 373, b: 7700 }
const TROOP_MAIN = { a: 300, b: 3500 }

/** 百分比展示：保留 1 位小数 */
function pctNum(v: number): number {
  return Math.round(v * 10) / 10
}

/** 八舍九入：小数 >= 0.9 才进位，得到整数百分比 */
function roundPct(v: number): number {
  const x = v * 100
  const base = Math.floor(x)
  return base + (x - base >= 0.9 ? 1 : 0)
}

/** 数值字段可能是数组（多段），取最后一个 */
function num(v: unknown, d = 0): number {
  if (typeof v === 'number') return v
  if (Array.isArray(v) && v.length) {
    const last = v[v.length - 1]
    return typeof last === 'number' ? last : d
  }
  return d
}

export interface ModEntry { who: string; skill: string; value: number }
export interface ModDetail { up: ModEntry[]; down: ModEntry[]; upTotal: number; downTotal: number }
export interface LogLine { text: string; detail?: ModDetail; indent?: number; skip?: boolean; section?: boolean; /** 固定层级：0 标题/行动、1 发动判定、2 效果与数值 */ level?: number }

export interface SkillStat {
  skillId: string
  name: string
  casts: number
  damage: number
  heal: number
}

export interface UnitStat {
  uid: number
  name: string
  side: Side
  pos: number
  basicCount: number
  basicDamage: number
  skills: SkillStat[]
  /** 宝物直接造成的伤害/治疗（额外攻击、归心/燮理等） */
  treasureDamage: number
  treasureHeal: number
}

/** A 通过 B 的战法造成的伤害 */
export interface CrossStat {
  dealerUid: number
  dealerName: string
  ownerUid: number
  ownerName: string
  skillId: string
  skillName: string
  damage: number
}

export interface BattleStats {
  units: UnitStat[]
  cross: CrossStat[]
}

export interface LogGroup {
  round: number
  title: string
  side: Side
  hp: number
  lines: LogLine[]
  kind?: 'section' | 'turn'
}


/** pos → 站位名（攻方 0/1/2，守方 3/4/5） */
function posName(pos: number): string {
  return ['大营', '中军', '前锋', '前锋', '中军', '大营'][pos] ?? ''
}

const CONTROL = new Set(['cowardice', 'hesitation', 'confusion', 'rampage', 'taunt', 'siege',
  'self_cowardice', 'self_hesitation'])
const DOT = new Set(['burning', 'panic', 'unrest', 'sorcery', 'ignite', 'curse'])
/** 受到指定持续伤害增加的 5 种状态 */
const TAKEN_KIND: Record<string, 'physical' | 'strategy'> = {
  damage_taken_physical: 'physical', damage_taken_strategy: 'strategy',
}
/** 兼容旧数据：统一视为「受到两种伤害增加」 */
const isTakenType = (t: string) => t === 'damage_taken_up' || t in TAKEN_KIND
const DOT_TAKEN: Record<string, string> = {
  dot_taken_ignite: 'ignite', dot_taken_panic: 'panic', dot_taken_burning: 'burning',
  dot_taken_sorcery: 'sorcery', dot_taken_unrest: 'unrest',
}
const STAT = new Set(['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff', 'damage_boost', 'damage_reduce'])

/** 冲突作用域：unique 全域互斥；typeOnly 同战法类型互斥；typeMax 数值替换取高 */
const UNIQUE_STATUS = new Set([
  'evasion', 'combo', 'split', 'insight', 'priority', 'ignore_evasion',
  'counter', 'cover', 'cowardice_immune', 'jump_prep', 'repeat_strategy', 'control_spread',
  'damage_share', 'evade_chance',
])

function conflictScope(type: string): 'unique' | 'typeOnly' | 'typeMax' | 'never' {
  if (CONTROL.has(type) || UNIQUE_STATUS.has(type)) return 'unique'
  if (type === 'effect_chance') return 'unique'          // 生效几率：任意类型不叠加
  if (type === 'command_immune') return 'never'
  if (type === 'siege' || type === 'siege_immune' || type === 'heal_boost') return 'typeOnly'
  if (type === 'hurt_control') return 'never'   // 不是状态：多个可共存，各自触发
  if (type === 'trigger_boost') return 'typeOnly'        // 发动率：相同战法类型不叠加
  if (type === 'damage_boost' || type === 'damage_reduce' || isTakenType(type)) return 'typeOnly'
  return 'typeMax'
}

const SKILL_BY_ID = new Map<string, EngineSkill>(ENGINE_SKILLS.map(s => [s.id, s]))

export function engineSkill(id: string | null | undefined): EngineSkill | null {
  if (!id) return null
  return SKILL_BY_ID.get(id) ?? null
}

export interface UnitSeed {
  name: string
  side: Side
  pos: number
  hp: number
  atk: number
  def: number
  strategy: number
  speed: number
  range: number
  faction: string
  troop: string
  skills: EngineSkill[]
  /** 特性 id（昂扬/审慎/砥砺…），用于增减伤与建面 */
  traitId?: string
  /** 初始士气，缺省 100 */
  morale?: number
  /** 兵种名（展示用）与已生效的特性名 */
  troopName?: string
  troopTraits?: string[]
  /** 宝物载荷；P0 只透传，P1 起在 Battle.start 结算 */
  treasure?: TreasureLoadout
  /** 武将初始统率值（宝物条件用） */
  cost?: number
  /** 女性武将（矜节/阵舞） */
  female?: boolean
  terrain?: 'field' | 'building'
  /** 冲阵：已造成的伤害次数 */
  hits?: number
  /** 冲锋：首次普攻是否已触发 */
  chargeUsed?: boolean
  /** 青囊：累计受到伤害次数 */
  takenHits?: number
  /** 文韬/金戈：本回合是否已触发 */
  wenTaoRound?: number
  goldenRound?: number
  role?: 'atk' | 'def'
  /** 散射：首次普攻是否已触发 */
  scatterUsed?: boolean
  traitLog?: { name: string; lines: string[] }[]
}

interface Buff {
  type: string
  srcUid?: number
  srcName: string
  srcSkill: string
  dmgType?: string
  stack?: boolean
  maxStacks?: number
  layers?: number
  markPos?: string
  perStackRate?: number
  percent?: boolean
  chance?: number
  every?: number
  inc?: number
  hits?: number
  srcSkillId?: string
  flatDot?: boolean
  rateInc?: number
  independent?: boolean
  fromRound?: number
  toRound?: number
  output?: EngineEffect[]
  controls?: string[]
  steps?: { low?: number; high?: number }[]
  decay?: number
  decayBase?: number
  hitChance?: number
  consume?: boolean
  skillTypes?: string[]
  /** 正始之变：持续 1 回合内每次发动都再发动一次 */
  everyCast?: boolean
  /** 汜水关（关羽）：持续伤害生效时移除目标有益效果 */
  clearBuffsOnTick?: boolean
  /** 尽言直谏：只对指定战法槽生效 */
  skillIds?: string[]
  /** 未雨绸缪：再次发动几率 / 无视谋略比例 */
  recastRate?: number
  ignoreStrategyPct?: number
  clock?: 'round' | 'turn'
  charges?: number
  damageKind?: string
  seal?: boolean
  turns?: number
  mainSkillOnly?: boolean
  attackOnly?: boolean
  /** 宝物效果：不参与冲突、不可被清除 */
  treasure?: boolean
  /** 只对需要准备的战法生效（发动率加成） */
  preparedOnly?: boolean
  /** 谋断：第一次准备主动先不跳，第二次才跳 */
  skipFirst?: number
  /** 援护只保护指定站位（宝物·护主 = 大营） */
  coverPos?: string
  /** 只对指定 DoT 类型增伤（炎势/睚眦/驱火/炫惑） */
  dotTypes?: string[]
  kind: 'control' | 'dot' | 'buff'
  amount: number
  remaining: number
  srcType: SkillKind
  srcStrategy: number
  srcHp: number
}

interface Unit {
  treasure?: TreasureLoadout
  cost?: number
  female?: boolean
  /** 已解析的宝物词条，条件/计数类钩子读取 */
  treasureItems?: TreasureHookItem[]
  /** 每回合重置的宝物计数（强固/破浪等） */
  treasureRound?: Record<string, number>
  /** 整场累计的宝物计数（善战/穿影/归心等） */
  treasureTotal?: Record<string, number>
  /** 整场只触发一次的宝物标记 */
  treasureUsed?: Set<string>
  traitId?: string
  hits?: number
  chargeUsed?: boolean
  takenHits?: number
  scatterUsed?: boolean
  wenTaoRound?: number
  goldenRound?: number
  role?: 'atk' | 'def'
  troopName?: string
  troopTraits?: string[]
  terrain?: 'field' | 'building'
  traitLog?: { name: string; lines: string[] }[]
  uid: number
  side: Side
  pos: number
  name: string
  hp: number
  maxHp: number
  wounded: number
  base: { atk: number; def: number; strategy: number; speed: number; range: number }
  /** 本体基础（仅等级/成长/加点，不含特性与宝物） */
  core?: { atk: number; def: number; strategy: number; speed: number }
  faction: string
  troop: string
  morale: number
  buffs: Buff[]
  skills: EngineSkill[]
  alive: boolean
  pending: { due: number; skill: EngineSkill }[]
  /** 雪奋短兵：随回合下降的攻击距离 */
  rangePenalty?: number
}

/** 兵种：骑兵 > 步兵 > 弓兵 > 骑兵（克制方对被克制方增伤，被克制方伤害降低） */
const TROOP_CN: Record<string, string> = { cavalry: '骑兵', infantry: '步兵', archer: '弓兵' }
const TROOP_BEATS: Record<string, string> = { cavalry: 'infantry', infantry: 'archer', archer: 'cavalry' }

/** 率土只有两种伤害：攻击伤害、策略伤害 */
function attName(kind: 'physical' | 'strategy'): string {
  return kind === 'physical' ? '攻击伤害' : '策略伤害'
}

function troopBase(kind: 'physical' | 'strategy', troops: number, dot: boolean): number {
  const k = kind === 'physical' ? TROOP_PHYS : TROOP_MAGIC
  const v = (k.a * troops) / (k.b + troops)
  return dot ? v / 3 : v
}

function mainBase(troops: number): number {
  return (TROOP_MAIN.a * troops) / (TROOP_MAIN.b + troops)
}

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function statOf(u: Unit, key: 'atk' | 'def' | 'strategy' | 'speed'): number {
  const base = u.base[key]
  const core = u.core?.[key] ?? base
  let v = base
  const tag = ATTR_BUFF[key]
  for (const b of u.buffs) {
    if (b.kind !== 'buff' || b.type !== tag) continue
    // percent: true 时按「基础属性 × 百分比」计算
    // 百分比一律按「本体基础」计算（特性/宝物加成不参与）
    v += b.percent === true ? (core * b.amount) / 100 : b.amount
  }
  return v
}

/**
 * 士气对发动率的增幅
 * f(x) = 201(x − 100) / (201 + x)，保留 1 位小数
 * a = (f + 100) / 100
 */
export function moraleTriggerFactor(morale: number): number {
  const f = Math.round((201 * (morale - 100)) / (201 + morale) * 10) / 10
  return (f + 100) / 100
}
const moraleRateMul = moraleTriggerFactor

/** 属性键 → 数据里的 buff 类型名（数据用 attack_buff / defense_buff） */
const ATTR_BUFF: Record<'atk' | 'def' | 'strategy' | 'speed', string> = {
  atk: 'attack_buff', def: 'defense_buff', strategy: 'strategy_buff', speed: 'speed_buff',
}

/** 攻击距离 = 基础 + range_buff 加成，最低 1 */
function rangeOf(u: Unit): number {
  const add = u.buffs.reduce((a, b) => a + (b.type === 'range_buff' ? b.amount : 0), 0)
  return Math.max(1, u.base.range + add - (u.rangePenalty ?? 0))
}

/** 战法有效距离 = 战法自身（或攻击距离）+ skill_range_buff 加成，最低 1 */
function skillRangeOf(u: Unit, skillRange?: number): number {
  const add = u.buffs.reduce((a, b) => a + (b.type === 'skill_range_buff' ? b.amount : 0), 0)
  return Math.max(1, (skillRange || rangeOf(u)) + add)
}

function hasBuff(u: Unit, type: string) {
  for (const b of u.buffs) if (b.kind === 'control' && b.type === type) return true
  return false
}

/** 任意类型的状态（控制 / buff 都算） */
function hasType(u: Unit, type: string) {
  for (const b of u.buffs) if (b.type === type) return true
  return false
}

export class Battle {
  private readonly rng: () => number
  round = 0
  units: Unit[]
  log: string[] = []
  groups: LogGroup[] = []
  cur: LogGroup | null = null
  capture: boolean
  depth = 0
  firedOnce = new Set<string>()
  indentBase = 0
  curSkill = ''
  curType: SkillKind | 'basic' = 'active'
  curSkillId = ''
  curSkillObj: EngineSkill | null = null
  afterActiveUsed = new Map<string, number>()
  firstActiveDone = new Set<string>()
  onceFired = new Set<string>()
  pendingStrikes: { dueUid: number; casterUid: number; output: EngineEffect[]; srcType: SkillKind; skillName: string; selfBound: boolean; round: number; fromCommand?: boolean }[] = []
  counters = new Map<string, number>()
  damageThisCast = false
  chanceApplied = false
  lifesteal = new Map<number, { name: string; rate: number; max: number; used: number; selfOnly?: boolean; startRound?: number; key?: string; owner?: number; moraleReduce?: number; moraleMax?: number }[]>()
  lifestealShared = new Map<string, number>()
  sealDebt = new Map<number, number>()
  spreading = 0
  hookBump = 0
  healOnHitHits = new Map<string, number>()
  private stats = new Map<number, UnitStat>()
  private cross = new Map<string, CrossStat>()
  private curSkillOwner: Unit | null = null
  private forceIgnoreEvasion = false
  /** 未雨绸缪再次发动：额外无视目标谋略比例 */
  private forceIgnoreStrategy = 0
  /** 是否为「正式回合前的伤害」：在指挥回合完成计算、之后才结算 */
  private preRoundDamage = false
  private suppressCharge = false
  /** 每个武将某战法已发动次数（发动率递减用） */
  private skillCasts = new Map<string, number>()
  /** 每个武将累计造成伤害次数（伤害后提升发动率用） */
  private damageDealt = new Map<number, number>()
  private lastDotMod = 0
  private lastDotKind: 'physical' | 'strategy' = 'strategy'
  private mainStack = new Map<string, number>()
  /** onHurt.victim==='locked'：施法时锁定的受击目标 */
  private lockedVictims = new Map<string, Set<number>>()
  /** 本次普攻实际承受伤害的目标（援护后），追击以此为目标 */
  private lastBasicTarget: Unit | null = null
  /** 受伤幅度触发（避锐治气）：每名被施加的友军独立登记 */
  private magnitudeTriggers: {
    casterUid: number; skillId: string; skillName: string; allies: Set<number>
    threshold: number; chance: number; endRound: number; output: EngineEffect[]
    retain: boolean; roundEndExtra: boolean
  }[] = []
  /** 动态发动率：连续未生效的次数 */
  private rateFails = new Map<string, number>()
  roundTargets = new Map<number, Set<number>>()
  lastRoundTargets = new Map<number, Set<number>>()
  appliedStatuses: string[] = []
  repeating = false
  damageScale = 1
  skipCounter = false
  triggerUpCount = new WeakMap<object, Map<number, number>>()
  triggerUpBonus = new WeakMap<object, Map<number, number>>()
  inTurn = false
  /** 审时定计触发中，避免追加的易伤再次触发自身 */
  private inSpecial = false
  /** 其徐如林溅射中，避免递归 */
  private inSplash = false
  /** 治疗触发中，避免「赏顺伐逆」自我递归 */
  private inOnHeal = false
  /** 兵力阈值只触发一次（甚陷不惧） */
  private hpBoostFired = new Map<string, Set<number>>()
  /** 光武中兴：本回合已触发的组合标签 */
  private comboKeys = new Map<Side, Set<string>>()
  /** 连锁战法递归保护（河内世泽 / 连环计） */
  private chaining = 0
  /** 奇门遁甲复制主动战法的递归保护 */
  private copying = 0
  /** 兵者诡道：每 N 次试图发动主动/追击 */
  private attemptCounts = new Map<string, number>()
  /** 徽言龙凤：友军累计伤害次数 */
  private teamDamageCounts = new Map<string, number>()
  /** 奇正之势：本回合已触发的高攻友军 */
  private allyStrikeUsed = new Set<string>()
  /** 七步释嫌：友军累计行动次数 */
  private allyActCounts = new Map<string, number>()
  /** 鏖兵卫主：大营兵力阈值已触发 */
  private allyTroopThresholdFired = new Set<string>()
  /** 勇挚刚毅/登锋陷阵：自身兵力阈值已触发 */
  private troopThresholdFired = new Set<string>()
  /** 伏波扬砂：扬砂层数与累计增伤 */
  private stacksConsumeState = new Map<string, { stacks: number; acc: number }>()
  /** 尽言直谏：被选中的战法槽与是否发动 */
  private slotBoostState = new Map<string, { pending: Set<string>; fired: boolean }>()
  /** 以直报怨：每回合首次造成伤害 / 首次受到伤害 */
  private dealFirstFired = new Set<string>()
  private hurtOnceFired = new Set<string>()
  /** settleOnFirstRound：准备回合挂起，首回合开始才结算 */
  private pendingSettleFirst: { ownerUid: number; skillId: string }[] = []
  /** 奋疾先登：行动层数 */
  private actLayerState = new Map<string, number>()
  private consumeGuard = false
  private comboFired = new Set<string>()
  /** 正始之变：敌军每回合累计伤害次数 / 下回合待触发 */
  private thresholdCounts = new Map<string, number>()
  private pendingThreshold = new Map<string, { due: number; ownerUid: number; skillId: string }>()
  /** 天子诏令：本回合的诏令目标与首次攻击/主动伤害使用情况 */
  private imperial: {
    ownerUid: number; skillId: string; targetUid: number; hits: number
    basicUsed: Set<number>; activeUsed: Set<number>; punished: boolean
  } | null = null
  /** 当阳桥这类「N 回合后延迟结算」 */
  private pendingRoundOutputs: {
    due: number; ownerUid: number; skillId: string; output: EngineEffect[]
    targetSide?: string; targetMode?: string; groupCount?: number | number[]
  }[] = []
  /** 七擒七纵：前 N 次伤害/控制逐个 50% 规避/抵御 */
  private instanceGuards = new Map<string, {
    ownerUid: number; skillId: string; used: number; count: number; rate: number
    allies: Set<number>; punish: EngineEffect[]
  }>()
  /** 各阵营累计承受的伤害来源（七擒七纵选人用） */
  private damageToSide = new Map<Side, Map<number, number>>()
  react = 0
  triggeringSkill = ''

  constructor(seed: number, ours: UnitSeed[], foes: UnitSeed[], capture: boolean) {
    this.rng = mulberry32(seed)
    this.capture = capture
    this.units = [...ours, ...foes].map((s, i) => ({
      uid: i,
      side: s.side,
      pos: s.pos,
      name: s.name,
      hp: s.hp,
      maxHp: s.hp,
      wounded: 0,
      base: { atk: s.atk, def: s.def, strategy: s.strategy, speed: s.speed, range: s.range },
      core: (s as { core?: { atk: number; def: number; strategy: number; speed: number } }).core
        ?? { atk: s.atk, def: s.def, strategy: s.strategy, speed: s.speed },
      faction: s.faction,
      troop: s.troop,
      morale: s.morale ?? 100,
      buffs: [],
      skills: s.skills,
      treasure: s.treasure,
      cost: s.cost,
      female: s.female,
      treasureItems: [],
      treasureRound: {},
      treasureTotal: {},
      treasureUsed: new Set(),
      traitId: s.traitId,
      troopName: s.troopName,
      troopTraits: s.troopTraits,
      role: s.role,
      terrain: s.terrain,
      traitLog: s.traitLog,
      alive: true,
      pending: [],
    }))
  }

  /** 战法标题：写明本次生效的效果名（没记录到状态时退回原写法） */
  private effectHeader(uName: string, skillName: string): string[] {
    const names = [...new Set(this.appliedStatuses)]
    if (!names.length) return [`【${uName}】的【${skillName}】已生效。`]
    // 几个效果就写几行
    return names.map(n => `【${uName}】的【${skillName}】的【${n}】效果已生效。`)
  }

  /** 结构化事件（供导出 / 换格式） */
  readonly events: BattleEvent[] = []

  /** 发事件：记录数据，并按渲染器输出文案 */
  /** 长尾文案：key 为 logtext 里的模板名（如 M123），params 原样传入 */
  say(key: string, params: unknown[], detail?: ModDetail, extra = 0) {
    this.emit({ type: 'line', key, params } satisfies LineEvent, detail, extra)
  }

  /** 按事件类型定层级，不依赖文案内容 */
  private levelOf(ev: BattleEvent): number {
    switch (ev.type) {
      case 'trigger_chance':
      case 'trigger_fail':
      case 'effect_chance':
      case 'effect_none':
        return 1
      case 'line': {
        const tpl = TEMPLATE_TEXT[ev.key] ?? ''
        return /发动率|生效几率|没有发动|没有生效|攻击距离内没有目标|已存在/.test(tpl) ? 1 : 2
      }
      default:
        return 2
    }
  }

  emit(ev: BattleEvent, detail?: ModDetail, extra = 0) {
    if (!this.capture) return
    this.events.push(ev)
    const level = this.levelOf(ev)
    for (const text of renderEvent(ev)) {
      const line: LogLine = { text, detail, indent: this.indentBase + extra, level }
      if (!this.cur) this.cur = { round: this.round, title: '准备阶段', side: 'atk', hp: 0, lines: [] }
      if (this.cur.lines.length < 500) this.cur.lines.push(line)
    }
  }

  note(s: string, detail?: ModDetail, extra = 0) {
    if (!this.capture) return
    const level = s.startsWith('【') ? 2 : 0
    const line: LogLine = { text: s, detail, indent: this.indentBase + extra, level }
    if (!this.cur) this.cur = { round: this.round, title: '准备阶段', side: 'atk', hp: 0, lines: [] }
    if (this.cur.lines.length < 500) this.cur.lines.push(line)
  }

  /** 未生效类提示：不算「产生了效果」 */
  private noteSkip(s: string) {
    if (!this.capture) return
    this.skipCount++
    this.note(s)
  }

  private skipCount = 0

  private flush() {
    if (this.cur && this.cur.lines.length) this.groups.push(this.cur)
    this.cur = null
  }

  private beginSection(title: string) {
    if (!this.capture) return
    this.flush()
    this.cur = { round: this.round, title, side: 'atk', hp: 0, lines: [], kind: 'section' }
  }

  private endSection() {
    // 阶段即使没有内容也要保留标题，战报结构才完整
    if (this.cur) { this.groups.push(this.cur); this.cur = null }
  }

  private beginTurn(u: Unit) {
    // 行动时钟：上一次行动施加的效果，在此刻判定失效（先写日志，再切新分组）
    for (const b of u.buffs) {
      if ((b.clock ?? 'turn') !== 'turn' || b.remaining > 0) continue
      const expireEv = { type: 'status_expire', unitName: u.name, skill: b.srcSkill, status: cn(b.type) } satisfies StatusExpireEvent
      if (this.capture) this.events.push(expireEv)
      const text = renderEvent(expireEv)[0]
      if (this.cur) this.note(text)
      else if (this.capture) {
        const last = this.groups[this.groups.length - 1]
        if (last) last.lines.push({ text, indent: 0, level: 2 })
      }
    }
    u.buffs = u.buffs.filter(b => (b.clock ?? 'turn') !== 'turn' || b.remaining > 0)
    this.flush()
    if (this.capture) this.cur = { round: this.round, title: `${u.name} 行动阶段`, side: u.side, hp: u.hp, lines: [], kind: 'turn' }
    this.inTurn = true
    this.say('M016', [((u.name))])
    const qy = this.treasureItem(u, '清毅')
    if (qy && this.round >= (qy.numbers[0] ?? 5) && this.round <= (qy.numbers[1] ?? 8) && !hasType(u, 'insight')) {
      u.buffs.push({
        type: 'insight', srcName: u.name, srcSkill: '宝物·清毅', kind: 'buff',
        srcUid: u.uid, amount: 1, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
      })
      this.say('M017', [((u.name))], undefined, 1)
    }
    // 粮援：第 2/4/6/8 回合行动前恢复自身兵力（恢复率 60%）
    if ((u.troopTraits ?? []).includes('粮援') && this.round >= 2 && this.round <= 8 && this.round % 2 === 0) {
      const prev = this.curSkill
      this.curSkill = '粮援'
      this.heal(u, u, 60)
      this.curSkill = prev
    }
    // 首行动触发的犹豫（反计之策这类）
    if (u.buffs.some(b => b.type === 'hesitation_pending')) {
      u.buffs = u.buffs.filter(b => b.type !== 'hesitation_pending')
      if (!u.buffs.some(b => b.kind === 'control' && b.type === 'hesitation')) {
        u.buffs.push({
          type: 'hesitation', srcName: u.name, srcSkill: '反计之策', srcUid: u.uid,
          kind: 'control', amount: 0, remaining: 1, srcType: 'command', srcStrategy: 0, srcHp: 0,
        })
        this.emit({ type: 'status_apply', toName: u.name, status: '犹豫' } satisfies StatusApplyEvent)
      }
    }
    // 时机迁移：原本回合开始的被动，改到行动时
    for (const sk of u.skills) {
      if (SKILL_PATCHES[sk.id]?.timingShift !== 'turn') continue
      const at = this.cur ? this.cur.lines.length : 0
      const prevS = this.curSkill
      const prevIndent = this.indentBase
      this.appliedStatuses = []
      this.indentBase += 1          // 效果行整体缩进，标题单独写回原级
      this.hookBump = 1
      this.curSkill = sk.name
      const rp = (sk as { roundStartRepeat?: { output?: EngineEffect[] } }).roundStartRepeat
      const patch = SKILL_PATCHES[sk.id]
      const ramp = (sk as { roundRampingChance?: { base?: number; increment?: number } }).roundRampingChance
      if (ramp) {
        const ch = Math.max(0, Math.min(1, num(ramp.base, 1) + num(ramp.increment, 0) * (this.round - 1)))
        this.emit({ type: 'trigger_chance', unitName: u.name, skill: sk.name, chance: Math.round(ch * 100) } satisfies TriggerChanceEvent, undefined, 1)
        if (this.rng() > ch) {
          this.emit({ type: 'trigger_fail', unitName: u.name, skill: sk.name } satisfies TriggerFailEvent, undefined, 1)
          this.indentBase = prevIndent
          this.curSkill = prevS
          continue
        }
      }
      const mainOut = patch?.output !== undefined
        ? patch.output
        : (sk.output ?? [])
      if (mainOut.length) {
        this.noteChance(u, sk.name, mainOut)
        this.output(u, this.targetsFor(u, sk), mainOut, sk.type)
      }
      if (rp?.output) this.output(u, this.targetsFor(u, sk), rp.output, sk.type)
      const needPos = SKILL_PATCHES[sk.id]?.requirePositions
      const myPos = posName(u.pos)
      if (needPos && !needPos.includes(myPos)) continue
      const patchStart = SKILL_PATCHES[sk.id]?.roundStart
      if (patchStart) {
        const from = patchStart.from ?? 1
        const to = patchStart.to ?? MAX_ROUND
        if (this.round >= from && this.round <= to) {
          this.noteChance(u, sk.name, patchStart.output)
          this.output(u, this.targetsFor(u, sk), patchStart.output, sk.type)
        }
      }
      this.curSkill = prevS
      this.indentBase = prevIndent
      this.hookBump = 0
    }

    // 延迟打击（道行险阻、凤仪亭这类）：在目标/自身下次行动前结算
    const dueNow = this.pendingStrikes.filter(p => p.dueUid === u.uid && (!p.round || this.round === p.round))
    if (dueNow.length) {
      this.pendingStrikes = this.pendingStrikes.filter(p =>
        p.dueUid !== u.uid || (p.round && this.round > p.round))
      for (const p of dueNow) {
        const owner = this.units.find(x => x.uid === p.casterUid)
        if (!owner?.alive) continue
        const prevS9 = this.curSkill
        const prevT9 = this.curType
        const prevSettle = this.preRoundDamage
        this.preRoundDamage = p.fromCommand === true && this.round > 0
        this.curSkill = p.skillName
        this.curType = p.srcType
        const tgtList = p.selfBound ? this.targetsFor(owner, { name: p.skillName, range: 4 } as EngineSkill) : [u]
        this.output(owner, tgtList.length ? tgtList : [u], p.output, p.srcType)
        this.curSkill = prevS9
        this.curType = prevT9
        this.preRoundDamage = prevSettle
      }
    }

    // 每回合行动时治疗，次数随回合提升（胜敌益强这类）
    for (const sk of u.skills) {
      const th = SKILL_PATCHES[sk.id]?.turnHeal
      if (!th) continue
      const steps = th.schedule ?? [2, 4, 6]
      const times = 1 + steps.filter(t => this.round >= t).length
      const prevS8 = this.curSkill
      this.curSkill = sk.name
      for (let i = 0; i < times; i++) {
        this.say('M021', [((u.name)), ((sk.name)), ((i + 1)), ((times))], undefined, 1)
        this.heal(u, u, num(th.rate, 120))
      }
      this.curSkill = prevS8
    }

    // 攻击友军大营上回合打过的目标（持刀从武这类）
    for (const sk of u.skills) {
      const la = (sk as { lastActStrike?: { attempts?: number; chance?: number; rate?: number; ratePerRepeatOnControl?: number } }).lastActStrike
      if (!la) continue
      const campPos = u.side === 'atk' ? 0 : 5
      const camp = this.units.find(x => x.side === u.side && x.pos === campPos)
      const uids = [...(this.lastRoundTargets.get(camp?.uid ?? -1) ?? [])]
      const cands = uids.map(id => this.units.find(x => x.uid === id)).filter((x): x is Unit => !!x && x.alive && x.side !== u.side)
      if (!cands.length) continue
      const prevS = this.curSkill
      const prevT = this.curType
      this.curSkill = sk.name
      this.curType = sk.type
      const times = num(la.attempts, 3)
      const seen = new Map<number, number>()
      for (let i = 0; i < times; i++) {
        if (this.rng() > num(la.chance, 0.75)) continue
        const t = cands[Math.floor(this.rng() * cands.length)]
        const rep = seen.get(t.uid) ?? 0
        seen.set(t.uid, rep + 1)
        const controlled = t.buffs.some(b => b.kind === 'control')
        const rate = num(la.rate, 100) + (controlled ? num(la.ratePerRepeatOnControl, 20) * rep : 0)
        this.damage(u, t, 'physical', rate)
      }
      this.curSkill = prevS
      this.curType = prevT
    }

    // 行动时按回合段执行（onActSegments：始计、定军山这类指挥）
    for (const sk of u.skills) {
      const segs = (sk as { onActSegments?: { startRound?: number; endRound?: number; rate?: number; output?: EngineEffect[] }[] }).onActSegments
        ?? SKILL_PATCHES[sk.id]?.onActSegments
      if (!segs?.length) continue
      const prevS = this.curSkill
      this.curSkill = sk.name
      for (let si = 0; si < segs.length; si++) {
        const seg = segs[si]
        const from = seg.startRound ?? 1
        const to = seg.endRound ?? MAX_ROUND
        if (this.round < from || this.round > to) continue
        if ((seg as { once?: boolean }).once) {
          const okey = `${u.uid}:${sk.id}:${si}`
          if (this.onceFired.has(okey)) continue
          this.onceFired.add(okey)
        }
        if (seg.rate !== undefined && this.rng() > num(seg.rate, 1)) {
          this.say('M022', [((u.name)), ((sk.name))], undefined, 1)
          continue
        }
        this.output(u, this.targetsFor(u, sk), seg.output ?? [], sk.type)
      }
      this.curSkill = prevS
    }

    // 行动开始时触发（枭雄这类）
    for (const sk of u.skills) {
      const ts = SKILL_PATCHES[sk.id]?.onTurnStart
      if (!ts) continue
      if (ts.until && this.round > ts.until) continue
      if (this.rng() > ts.rate) continue
      const prevS = this.curSkill
      this.curSkill = sk.name
      this.output(u, [u], ts.output, sk.type)
      this.curSkill = prevS
    }

    // 每回合重复类效果：在目标自己行动时判定（战必断金这类）
    for (const b of [...u.buffs]) {
      if (b.type !== 'repeat_schedule') continue
      const from = b.fromRound ?? 1
      const to = b.toRound ?? 8
      if (this.round < from || this.round > to) continue
      const src = this.units.find(x => x.uid === b.srcUid)
      const inc = (b.rateInc ?? 0) * Math.max(0, this.round - from)
      // 每回合的提升是「百分点」，直接加在乘过士气的基础值上
      const ch = Math.min(1, this.chanceWithMorale(src ?? u, b.amount ?? 1) + inc)
      this.say('M023', [((u.name)), ((b.srcName)), ((b.srcSkill)), ((Math.round(ch * 100)))])
      if (!src || this.rng() > ch) {
        this.emit({ type: 'effect_none', unitName: b.srcName, skill: b.srcSkill } satisfies EffectNoneEvent)
        continue
      }
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = b.srcSkill
      if (b.independent) {
        for (const eff of b.output ?? []) {
          if (this.rng() > ch) {
            this.emit({ type: 'effect_none', unitName: b.srcName, skill: b.srcSkill } satisfies EffectNoneEvent, undefined, 1)
            continue
          }
          this.output(src, [u], [eff], b.srcType)
        }
      } else {
        this.output(src, [u], b.output ?? [], b.srcType)
      }
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
    if (this.round > 8) u.buffs = u.buffs.filter(b => b.type !== 'repeat_schedule')


  }

  /** 敌方行动结束后触发（俭仪蹈和这类） */
  private afterEnemyActed(u: Unit) {
    for (const e of this.units) {
      if (!e.alive || e.side === u.side) continue
      for (const sk of e.skills) {
        const cfg = (sk as { afterEnemyAct?: { chance?: number; statuses?: Record<string, unknown>[]; startRound?: number; endRound?: number } }).afterEnemyAct
        if (!cfg) continue
        if (cfg.startRound && this.round < cfg.startRound) continue
        if (cfg.endRound && this.round > cfg.endRound) continue
        const ch = this.chanceWithMorale(e, cfg.chance === undefined ? 1 : num(cfg.chance, 1))
        this.say('M024', [((e.name)), ((sk.name)), ((Math.round(ch * 100)))], undefined, 1)
        if (this.rng() > ch) continue
        const list = cfg.statuses ?? []
        if (!list.length) continue
        const st = list[Math.floor(this.rng() * list.length)]
        const prevS = this.curSkill
        const prevT = this.curType
        this.curSkill = sk.name
        this.curType = sk.type
        this.applyStatus(e, u, st as unknown as import('./types').EngineStatus, sk.type)
        this.curSkill = prevS
        this.curType = prevT
      }
    }
  }

  private endTurn(u: Unit) {
    this.inTurn = false
    if (!this.capture || !this.cur) return
    this.say('M025', [((u.name))])
    this.cur.hp = u.hp
    this.groups.push(this.cur)
    this.cur = null
  }

  aliveOf(side: Side) {
    return this.units.filter(u => u.alive && u.side === side).length
  }

  /** 兵力归零：立即阵亡并播报 */
  private die(u: Unit, indent = 0) {
    if (!u.alive) return
    u.alive = false
    u.hp = 0
    this.say('M026', [((u.name))], undefined, indent)
  }

  /** 大营是否阵亡：攻方大营 = pos 0，守方大营 = pos 5 */
  private campDown(side: Side): boolean {
    const team = this.units.filter(x => x.side === side)
    if (!team.length) return true
    // 标准 3v3 是大营在最后；人数不足时取最靠后的那个
    const pos = side === 'atk' ? Math.min(...team.map(t => t.pos)) : Math.max(...team.map(t => t.pos))
    const u = team.find(x => x.pos === pos)
    return !!u && !u.alive
  }

  /** 手动推演用：返回当前胜负（大营阵亡即分胜负） */
  manualWinner(): Side | null {
    if (this.campDown('def')) return 'atk'
    if (this.campDown('atk')) return 'def'
    return null
  }

  candidates(u: Unit, range: number, includeAllies: boolean): Unit[] {
    const out: Unit[] = []
    for (const x of this.units) {
      if (!x.alive || x === u) continue
      if (Math.abs(x.pos - u.pos) > range) continue
      if (!includeAllies && x.side === u.side) continue
      out.push(x)
    }
    return out
  }

  pick(pool: Unit[], k: number): Unit[] {
    const arr = pool.slice()
    const out: Unit[] = []
    for (let i = 0; i < k && i < arr.length; i++) {
      const j = i + Math.floor(this.rng() * (arr.length - i))
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t
      out.push(arr[i])
    }
    return out
  }

  /* ---------------- 伤害 ---------------- */

  /** 无视防御/谋略：只统计匹配伤害类型的来源；未标类型的旧数据仍全类型生效 */
  private ignoreDefOf(u: Unit, kind: 'physical' | 'strategy'): number {
    return u.buffs.reduce((a, b) =>
      a + (b.type === 'ignore_def' && (!b.dmgType || b.dmgType === kind)
        && (!b.attackOnly || this.curType === 'basic') ? b.amount : 0), 0)
  }

  /* ---------------- 宝物 P2 钩子 ---------------- */

  private treasureItem(u: Unit, name: string): TreasureHookItem | undefined {
    return u.treasureItems?.find(x => x.name === name)
  }

  /** 条件增伤：逐胜/奇袭/迅猛/击虚 */
  private treasureMods(src: Unit, tgt: Unit, kind?: string): number {
    let m = 0
    const zs = this.treasureItem(src, '逐胜')
    if (zs && tgt.side !== src.side) {
      const foes = this.units.filter(u => u.alive && u.side === tgt.side)
      const lowest = Math.min(...foes.map(u => u.hp))
      if (tgt.hp <= lowest + 1e-6) m += zs.value / 100
    }
    const qx = this.treasureItem(src, '奇袭')
    if (qx && kind === 'physical' && this.curType !== 'command') {
      m += (qx.value / 100) * Math.abs(src.pos - tgt.pos)
    }
    const mx = this.treasureItem(src, '迅猛')
    if (mx && this.curType === 'basic' && src.buffs.some(b => b.type === 'combo')) m += mx.value / 100
    const jx = this.treasureItem(src, '击虚')
    if (jx) {
      const kinds = new Set(tgt.buffs.filter(b => b.kind === 'control' || b.kind === 'dot').map(b => b.type))
      m += Math.min(5, kinds.size) * (jx.value / 100)
    }
    return m
  }

  /** 受伤前减免：安贞 / 威势 / 强固（每回合首次） */
  private treasureTakenCut(tgt: Unit, src: Unit): { cut: number; entries: ModEntry[] } {
    let cut = 0
    const entries: ModEntry[] = []
    const az = this.treasureItem(tgt, '安贞')
    if (az && tgt.buffs.some(b => b.kind === 'control')) {
      cut += az.value / 100
      entries.push({ who: tgt.name, skill: '宝物·安贞', value: az.value / 100 })
    }
    const ws = this.treasureItem(tgt, '威势')
    if (ws && (src.cost ?? 3) < (tgt.cost ?? 3)) {
      cut += ws.value / 100
      entries.push({ who: tgt.name, skill: '宝物·威势', value: ws.value / 100 })
    }
    const qg = this.treasureItem(tgt, '强固')
    if (qg) {
      tgt.treasureRound = tgt.treasureRound ?? {}
      if (!tgt.treasureRound['强固']) {
        tgt.treasureRound['强固'] = 1
        cut += qg.value / 100
        entries.push({ who: tgt.name, skill: '宝物·强固', value: qg.value / 100 })
      }
    }
    return { cut: Math.min(0.9, cut), entries }
  }

  /** 受伤后：破浪 / 不屈 / 避险 */
  private treasureAfterHurt(tgt: Unit) {
    tgt.treasureRound = tgt.treasureRound ?? {}
    const pl = this.treasureItem(tgt, '破浪')
    if (pl) {
      const n = tgt.treasureRound['破浪'] ?? 0
      if (n < 10) {
        tgt.treasureRound['破浪'] = n + 1
        tgt.buffs.push({
          type: 'damage_boost', srcName: tgt.name, srcSkill: '宝物·破浪', kind: 'buff',
          srcUid: tgt.uid, amount: pl.value / 100, remaining: 1, clock: 'round',
          srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
        })
        this.say('M027', [((tgt.name)), ((pctNum(pl.value))), ((n + 1))], undefined, 1)
      }
    }
    const bq = this.treasureItem(tgt, '不屈')
    if (bq) {
      const n = tgt.treasureRound['不屈'] ?? 0
      if (n < 10) {
        tgt.treasureRound['不屈'] = n + 1
        tgt.buffs.push({
          type: 'damage_reduce', srcName: tgt.name, srcSkill: '宝物·不屈', kind: 'buff',
          srcUid: tgt.uid, amount: bq.value / 100, remaining: 1, clock: 'round',
          srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
        })
        this.say('M028', [((tgt.name)), ((pctNum(bq.value))), ((n + 1))], undefined, 1)
      }
    }
    const bx = this.treasureItem(tgt, '避险')
    if (bx && !tgt.treasureUsed?.has('避险')) {
      tgt.treasureUsed?.add('避险')
      tgt.buffs.push({
        type: 'evasion', srcName: tgt.name, srcSkill: '宝物·避险', kind: 'buff',
        srcUid: tgt.uid, amount: 1, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
      })
      this.say('M029', [((tgt.name))], undefined, 1)
    }
  }

  /** 回合开始：重置每回合计数 + 再战 */
  private treasureRoundStart() {
    for (const u of this.units) {
      const prevBasic = u.treasureRound?.['basic'] === 1
      u.treasureRound = {}
      const cf = this.treasureItem(u, '藏锋')
      if (cf && this.round > 1 && !prevBasic) {
        u.buffs.push({
          type: 'ignore_def', srcName: u.name, srcSkill: '宝物·藏锋', kind: 'buff',
          srcUid: u.uid, amount: cf.value / 100, dmgType: 'physical', attackOnly: true,
          charges: 1, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
        })
        this.say('M030', [((u.name)), ((pctNum(cf.value)))], undefined, 1)
      }
    }
    for (const u of this.units) {
      const zz = this.treasureItem(u, '再战')
      if (!zz || this.round !== 5 || u.treasureUsed?.has('再战')) continue
      u.treasureUsed?.add('再战')
      if (this.rng() < zz.value / 100) {
        u.buffs.push({
          type: 'combo', srcName: u.name, srcSkill: '宝物·再战', kind: 'buff',
          srcUid: u.uid, amount: 1, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
        })
        this.say('M031', [((u.name))], undefined, 1)
      } else {
        this.say('M032', [((u.name))], undefined, 1)
      }
    }
  }

  /** 控制时长：慑心 / 观星 / 惑言 */
  private treasureControlBonus(caster: Unit, type: string): number {
    if (this.curSkillObj?.id !== caster.skills[0]?.id) return 0
    let extra = 0
    const sx = this.treasureItem(caster, '慑心')
    if (sx && this.curType === 'pursuit') extra += 1
    const gx = this.treasureItem(caster, '观星')
    if (gx && type === 'hesitation' && !caster.treasureUsed?.has('观星')) {
      caster.treasureUsed?.add('观星')
      if (this.rng() < gx.value / 100) extra += 1
    }
    const hy = this.treasureItem(caster, '惑言')
    if (hy) {
      caster.treasureTotal = caster.treasureTotal ?? {}
      const n = caster.treasureTotal['惑言'] ?? 0
      if (n < Math.max(1, Math.round(hy.value))) {
        caster.treasureTotal['惑言'] = n + 1
        extra += 1
      }
    }
    return extra
  }

  /** 普攻后：破障，移除目标 1 个增益 */
  private treasureAfterBasic(u: Unit, tgt: Unit) {
    u.treasureRound = u.treasureRound ?? {}
    u.treasureRound['basic'] = 1
    const xr = this.treasureItem(u, '蓄锐')
    if (xr) {
      u.treasureTotal = u.treasureTotal ?? {}
      const n = (u.treasureTotal['蓄锐'] ?? 0) + 1
      if (n >= 2) {
        u.treasureTotal['蓄锐'] = 0
        u.buffs.push({
          type: 'damage_boost', srcName: u.name, srcSkill: '宝物·蓄锐', kind: 'buff',
          srcUid: u.uid, amount: xr.value / 100, skillTypes: ['pursuit'], remaining: 999,
          srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true, stack: true,
        })
        this.say('M033', [((u.name)), ((pctNum(xr.value)))], undefined, 1)
      } else u.treasureTotal['蓄锐'] = n
    }
    const xf = this.treasureItem(u, '选锋')
    if (xf) {
      u.buffs.push({
        type: 'damage_boost', srcName: u.name, srcSkill: '宝物·选锋', kind: 'buff',
        srcUid: u.uid, amount: xf.value / 100, dmgType: 'strategy', charges: 1, remaining: 999,
        srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
      })
      this.say('M034', [((u.name)), ((pctNum(xf.value)))], undefined, 1)
    }
    if (!this.treasureItem(u, '破障')) return
    const BENEFIT = new Set(['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff',
      'damage_boost', 'evasion', 'combo', 'split', 'cover', 'insight', 'priority',
      'ignore_evasion', 'ignore_def', 'trigger_boost', 'heal_boost'])
    const i = tgt.buffs.findIndex(b => !b.treasure && b.kind === 'buff' && BENEFIT.has(b.type)
      && (b.srcType === 'active' || b.srcType === 'pursuit'))
    if (i < 0) return
    const [gone] = tgt.buffs.splice(i, 1)
    this.say('M035', [((u.name)), ((tgt.name)), ((cn(gone.type)))], undefined, 1)
  }

  /** 造成伤害后：善战叠层、穿影计数 */
  private treasureAfterDeal(src: Unit, kind: 'physical' | 'strategy') {
    if (!src.treasureItems?.length) return
    src.treasureTotal = src.treasureTotal ?? {}
    const sz = this.treasureItem(src, '善战')
    if (sz) {
      const n = src.treasureTotal['善战'] ?? 0
      const cap = Math.max(1, Math.round(sz.numbers[sz.numbers.length - 1] ?? 5))
      if (n < cap) {
        src.treasureTotal['善战'] = n + 1
        src.buffs.push({
          type: 'damage_boost', srcName: src.name, srcSkill: '宝物·善战', kind: 'buff',
          srcUid: src.uid, amount: sz.value / 100, dmgType: kind, remaining: 999,
          srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true, stack: true,
        })
        this.say('M036', [((src.name)), ((kind === 'physical' ? '攻击' : '策略')), ((pctNum(sz.value))), ((n + 1))], undefined, 1)
      }
    }
    const cy = this.treasureItem(src, '穿影')
    if (cy) {
      const n = (src.treasureTotal['穿影'] ?? 0) + 1
      if (n >= 4) {
        src.treasureTotal['穿影'] = 0
        const prevSkill = this.curSkill
        const prevType = this.curType
        this.curSkill = '宝物·穿影'
        this.curType = 'passive'
        const targets = this.candidates(src, 3, false)
        const t = targets.length ? targets[Math.floor(this.rng() * targets.length)] : null
        this.say('M037', [((src.name)), ((pctNum(cy.value)))], undefined, 1)
        if (t) this.damage(src, t, 'physical', cy.value)
        this.curSkill = prevSkill
        this.curType = prevType
      } else src.treasureTotal['穿影'] = n
    }
  }

  /** 主战法主动后：鸠佑叠增伤、归心计数回血 */
  private treasureAfterCast(caster: Unit, skill: EngineSkill) {
    if (skill.type !== 'active' || caster.skills[0]?.id !== skill.id) return
    const jy = this.treasureItem(caster, '鸠佑')
    if (jy) {
      caster.buffs.push({
        type: 'damage_boost', srcName: caster.name, srcSkill: '宝物·鸠佑', kind: 'buff',
        srcUid: caster.uid, amount: jy.value / 100, dmgType: 'physical', remaining: 999,
        srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true, stack: true,
      })
      this.say('M038', [((caster.name)), ((pctNum(jy.value)))], undefined, 1)
    }
    const gx = this.treasureItem(caster, '归心')
    if (gx) {
      caster.treasureTotal = caster.treasureTotal ?? {}
      const n = (caster.treasureTotal['归心'] ?? 0) + 1
      if (n >= 2) {
        caster.treasureTotal['归心'] = 0
        const prev = this.curSkill
        this.curSkill = '宝物·归心'
        this.heal(caster, caster, gx.value)
        this.curSkill = prev
      } else caster.treasureTotal['归心'] = n
    }
  }

  /** 主战法治疗：济世给目标挂下次减伤 */
  private treasureAfterHeal(src: Unit, tgt: Unit) {
    const js = this.treasureItem(src, '济世')
    if (!js || this.curSkillObj?.id !== src.skills[0]?.id) return
    tgt.buffs.push({
      type: 'damage_reduce', srcName: src.name, srcSkill: '宝物·济世', kind: 'buff',
      srcUid: src.uid, amount: js.value / 100, remaining: 999, charges: 1,
      srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true, stack: true,
    })
    this.say('M039', [((tgt.name)), ((pctNum(js.value)))], undefined, 1)
  }

  /** 燃烧每回合首次伤害后：燮理自愈 */
  private treasureOnBurningTick(owner: Unit) {
    const xl = this.treasureItem(owner, '燮理')
    if (!xl) return
    owner.treasureRound = owner.treasureRound ?? {}
    if (owner.treasureRound['燮理']) return
    owner.treasureRound['燮理'] = 1
    const prev = this.curSkill
    this.curSkill = '宝物·燮理'
    this.heal(owner, owner, xl.value)
    this.curSkill = prev
  }

  private modDetail(src: Unit, tgt: Unit, kind?: string): ModDetail {
    const up: ModEntry[] = []
    const down: ModEntry[] = []
    const push = (value: number, who: string, skill: string) => {
      if (!value) return
      if (value >= 0) up.push({ who, skill, value })
      else down.push({ who, skill, value: -value })
    }
    // 兵种特性 / 克制
    for (const e of this.traitMods(src, tgt, kind)) push(-e.value, e.who, e.skill)
    // 战法增伤
    for (const b of src.buffs) {
      if (b.kind !== 'buff' || b.type !== 'damage_boost') continue
      if (b.dmgType && kind && b.dmgType !== kind) continue
      if (b.skillTypes && !b.skillTypes.includes(this.curType)) continue
      if (b.skillIds && !(this.curSkillObj && b.skillIds.includes(this.curSkillObj.id))) continue
      if (b.attackOnly && this.curType !== 'basic') continue
      if (b.dotTypes?.length) continue
      if (b.mainSkillOnly && !this.isMainDamage(src)) continue
      push(b.amount, b.srcName, b.srcSkill)
    }
    // 目标身上的易伤 / 减伤
    for (const b of tgt.buffs) {
      if (b.kind !== 'buff') continue
      if (isTakenType(b.type)) {
        const need = TAKEN_KIND[b.type]
        if (need && kind && need !== kind) continue
        if (b.dmgType && kind && b.dmgType !== kind) continue
        if (b.skillTypes && !b.skillTypes.includes(this.curType)) continue
        if (b.skillIds && !(this.curSkillObj && b.skillIds.includes(this.curSkillObj.id))) continue
        if (b.attackOnly && this.curType !== 'basic') continue
        push(b.amount, b.srcName, b.srcSkill)
        continue
      }
      if (b.type !== 'damage_reduce') continue
      if (b.dmgType && kind && b.dmgType !== kind) continue
      if (b.skillTypes && !b.skillTypes.includes(this.curType)) continue
      if (b.skillIds && !(this.curSkillObj && b.skillIds.includes(this.curSkillObj.id))) continue
      if (b.attackOnly && this.curType !== 'basic') continue
      push(-b.amount, b.srcName, b.srcSkill)
    }
    return {
      up, down,
      upTotal: up.reduce((a, b) => a + b.value, 0),
      downTotal: down.reduce((a, b) => a + b.value, 0),
    }
  }

  /** 持续伤害的明细：增伤只来自施法者，减伤只来自目标 */


  /** 克制判定（含兵种特性改写：巨盾/弃盾） */
  private troopCounter(src: Unit, tgt: Unit): boolean {
    const st = (u: Unit, n: string) => (u.troopTraits ?? []).includes(n)
    if (st(src, '巨盾')) return tgt.troop === 'cavalry' || tgt.troop === 'archer'
    if (st(tgt, '巨盾')) return src.troop === 'infantry'
    if (st(src, '弃盾')) return tgt.troop === 'cavalry'
    if (st(tgt, '弃盾')) return src.troop === 'archer'
    return TROOP_BEATS[tgt.troop] === src.troop
  }

  /** 当前结算的战法是否是该武将自己的主战法 */
  private isMainDamage(src: Unit): boolean {
    return !!this.curSkillObj && src.skills[0]?.id === this.curSkillObj.id
  }

  /** 兵种特性/宝具特性带来的增减伤（与明细共用一份数据） */
  private traitMods(src: Unit, tgt: Unit, kind?: string): ModEntry[] {
    const out: ModEntry[] = []
    const add = (who: string, skill: string, value: number) => { if (value) out.push({ who, skill, value }) }
    const st = (u: Unit, n: string) => (u.troopTraits ?? []).includes(n)
    if (st(tgt, '铁意')) add(tgt.name, '兵种特性·铁意', 0.06)
    if (st(tgt, '守备')) { add(tgt.name, '兵种特性·守备', 0.06); if (tgt.role === 'def') add(tgt.name, '兵种特性·守备', 0.1) }
    if (st(tgt, '护主') && this.curType === 'pursuit') add(tgt.name, '兵种特性·护主', 0.2)
    if (st(tgt, '披甲') && this.curType === 'active') add(tgt.name, '兵种特性·披甲', 0.12)
    if (st(src, '长柄')) add(src.name, '兵种特性·长柄', -0.08)
    if (st(src, '列阵') && this.curType === 'active') add(src.name, '兵种特性·列阵', -0.1)
    if (st(tgt, '勇毅') && kind === 'strategy' && (src.troop === 'archer' || src.troop === 'infantry')) add(tgt.name, '兵种特性·勇毅', 0.15)
    if (st(src, '野战')) add(src.name, '兵种特性·野战', src.terrain === 'building' ? 0.08 : -0.18)
    if (st(tgt, '藤甲') && kind !== 'fire') add(tgt.name, '兵种特性·藤甲', 0.3)
    if (st(tgt, '出奇') && this.round === 1) add(tgt.name, '兵种特性·出奇', 0.6)
    if (st(tgt, '难测') && (this.curType === 'pursuit' || this.curType === 'basic')) add(tgt.name, '兵种特性·难测', 0.25)
    if (st(tgt, '马铠') && this.round <= 3 && (this.curType === 'pursuit' || this.curType === 'basic')) add(tgt.name, '兵种特性·马铠', 0.2)
    if (st(tgt, '野性')) add(tgt.name, '兵种特性·野性', 0.1)
    if (st(src, '扰后') && [0, 1, 4, 5].includes(tgt.pos)) add(src.name, '兵种特性·扰后', -0.1)
    if (st(src, '冲阵') && (src.hits ?? 0) < 4) add(src.name, '兵种特性·冲阵', -0.18)
    if (st(src, '弩弓')) add(src.name, '兵种特性·弩弓', -0.08)
    if (st(src, '繁盛') && src.terrain !== 'building') add(src.name, '兵种特性·繁盛', -0.15)
    if (st(tgt, '隐蔽') && tgt.terrain !== 'building') add(tgt.name, '兵种特性·隐蔽', 0.1)
    if (st(tgt, '果劲') && this.round <= 2) add(tgt.name, '兵种特性·果劲', 0.2)
    if (st(tgt, '固守') && tgt.role === 'def' && tgt.terrain === 'building') add(tgt.name, '兵种特性·固守', 0.15)
    if (st(src, '金戈') && src.role === 'atk' && this.round <= 4 && src.goldenRound !== this.round) {
      src.goldenRound = this.round
      add(src.name, '兵种特性·金戈', -0.25)
    }
    if (st(src, '齐射') && this.round <= 3) add(src.name, '兵种特性·齐射', -0.15)
    if (st(tgt, '迂回')) add(tgt.name, '兵种特性·迂回', 0.08)
    if (st(src, '直射') && this.round >= 1) {
      const dist = Math.abs(src.pos - tgt.pos)
      add(src.name, '兵种特性·直射', -Math.max(0.02, 0.1 - 0.02 * (dist - 1)))
    }
    if (st(src, '挫锐')) {
      const enemies = this.units.filter(x => x.alive && x.side !== src.side)
      const top = enemies.reduce((a, b) => (b.hp > a.hp ? b : a), enemies[0])
      if (top && top.uid === tgt.uid) add(src.name, '兵种特性·挫锐', -0.18)
    }
    if (st(tgt, '不屈') && tgt.buffs.some(b => ['confusion', 'rampage', 'hesitation', 'cowardice'].includes(b.type))) add(tgt.name, '兵种特性·不屈', 0.25)
    if (src.traitId === 'angyang_gong' && kind === 'physical') add(src.name, '特性·昂扬', -0.05)
    if (src.traitId === 'angyang_mou' && kind === 'strategy') add(src.name, '特性·昂扬', -0.05)
    if (tgt.traitId === 'shenshen_gong' && kind === 'physical') add(tgt.name, '特性·审慎', 0.05)
    if (tgt.traitId === 'shenshen_mou' && kind === 'strategy') add(tgt.name, '特性·审慎', 0.05)
    if (!this.skipCounter && this.troopCounter(src, tgt) && !src.buffs.some(x => x.type === 'ignore_troop_counter')) {
      add(tgt.name, `兵种克制（${TROOP_CN[tgt.troop] ?? tgt.troop}克${TROOP_CN[src.troop] ?? src.troop}）`, 0.3)
    }
    return out
  }

  private modsOf(src: Unit, tgt: Unit, kind?: string): number {
    let m = 0
    for (const e of this.traitMods(src, tgt, kind)) m -= e.value
    for (const b of src.buffs) {
      if (b.kind === 'buff' && b.type === 'damage_boost' && (!b.dmgType || !kind || b.dmgType === kind)
        && (!b.skillTypes || b.skillTypes.includes(this.curType))
        && (!b.skillIds || (this.curSkillObj && b.skillIds.includes(this.curSkillObj.id)))
        && (!b.attackOnly || this.curType === 'basic')
        && !b.dotTypes?.length
        && (!b.mainSkillOnly || this.isMainDamage(src))) m += b.amount
    }
    for (const b of tgt.buffs) {
      if (b.kind !== 'buff') continue
      if (isTakenType(b.type)
        && (!TAKEN_KIND[b.type] || !kind || TAKEN_KIND[b.type] === kind)
        && (!b.dmgType || !kind || b.dmgType === kind)
        && (!b.skillTypes || b.skillTypes.includes(this.curType))
        && (!b.skillIds || (this.curSkillObj && b.skillIds.includes(this.curSkillObj.id)))
        && (!b.attackOnly || this.curType === 'basic')) m += b.amount
      if (b.type === 'damage_reduce'
        && (!b.dmgType || !kind || b.dmgType === kind)
        && (!b.skillTypes || b.skillTypes.includes(this.curType))
        && (!b.skillIds || (this.curSkillObj && b.skillIds.includes(this.curSkillObj.id)))
        && (!b.attackOnly || this.curType === 'basic')) m -= b.amount
    }
    m += this.treasureMods(src, tgt, kind)
    return Math.max(MOD_FLOOR, m)
  }

  damage(src: Unit, tgtIn: Unit, kind: 'physical' | 'strategy', ratePct: number, dot = false, basic = false, label?: 'split') {
    if (!tgtIn.alive || !src.alive) return
    if (src === tgtIn) return          // 任何情况下都不会攻击自己
    if (this.damageScale !== 1) ratePct *= this.damageScale
    if (src.side !== tgtIn.side && this.tryInstanceGuard(tgtIn, 'damage')) return
    let tgt = tgtIn
    if (this.curType === 'command' && tgt.buffs.some(b => b.type === 'command_immune')) {
      this.say('M040', [((tgt.name))], undefined, 1)
      return
    }
    // 援护：只对普通攻击生效；分兵属于战法伤害，不能被援护
    if (basic && !label) {
      const guards = this.units.filter(x =>
        x.alive && x.side === tgt.side && x !== tgt
        && x.buffs.some(b => b.type === 'cover' && (!b.coverPos || b.coverPos === posName(tgt.pos))))
      guards.sort((a, b) => {
        const pa = Math.max(...a.buffs.filter(x => x.type === 'cover').map(x => PRIO[x.srcType]))
        const pb = Math.max(...b.buffs.filter(x => x.type === 'cover').map(x => PRIO[x.srcType]))
        return pb - pa || a.uid - b.uid
      })
      const guard = guards[0]
      if (guard) {
        this.say('M041', [((guard.name)), ((tgt.name))])
        tgt = guard
      }
      this.lastBasicTarget = tgt
    }
    if (!dot) {
      // 普攻与「造成攻击伤害」要区分开，后者是战法伤害，带上伤害率
      if (label === 'split') this.say('M042', [((src.name)), ((tgt.name)), ((attName(kind))), ((Math.round(ratePct)))])
      else if (basic) this.say('M043', [((src.name)), ((tgt.name))])
      else if (this.preRoundDamage) this.say('M044', [((src.name)), ((this.curSkill)), ((tgt.name)), ((attName(kind))), ((Math.round(ratePct)))])
      else this.say('M045', [((src.name)), ((tgt.name)), ((attName(kind))), ((Math.round(ratePct)))])
    }
    else this.say('M046', [((tgt.name)), ((cn(this.curSkill || '妖术')))])

    const baseIndent = this.indentBase
    this.indentBase = baseIndent + 1
    try {
      // 规避：消耗一层，本次伤害归零
      const fw = this.treasureItem(src, '奋武')
      const fwBoost = fw && basic
        ? src.buffs.filter(b => b.type === 'damage_boost' && (!b.dmgType || b.dmgType === 'physical')
          && (!b.skillTypes || b.skillTypes.includes('basic')) && (!b.attackOnly || this.curType === 'basic'))
          .reduce((a, b) => a + b.amount, 0)
        : 0
      const ignoresEvasion = this.forceIgnoreEvasion || src.buffs.some(b => b.type === 'ignore_evasion'
        && (!b.skillTypes || b.skillTypes.includes(this.curType))
        && (!b.mainSkillOnly || this.isMainDamage(src)))
        || fwBoost > 2.5
      if (!dot && !ignoresEvasion) {
        const ev = tgt.buffs.find(b => b.type === 'evasion')
        if (ev) {
          tgt.buffs = tgt.buffs.filter(b => b !== ev)
          this.say('M047', [((tgt.name))])
          this.say('M048', [((tgt.name))])
          this.emit({ type: 'damage', toName: tgt.name, amount: 0, hpAfter: tgt.hp } satisfies DamageEvent)
          return
        }
      }

      // 持节镇西：出手/挨打前先叠属性
      for (const sk of src.skills) {
        const sb = (sk as { stackBuff?: { onAttack?: { maxStacks?: number; perStack?: number }; onStrategy?: { maxStacks?: number; perStack?: number } } }).stackBuff
        if (!sb) continue
        const cfg = kind === 'physical' ? sb.onAttack : sb.onStrategy
        if (cfg) this.stackAttr(src, sk.name, kind === 'physical' ? 'attack_buff' : 'strategy_buff', num(cfg.perStack, 22), num(cfg.maxStacks, 4))
      }
      for (const sk of tgt.skills) {
        const sb = (sk as { stackBuff?: { onDefense?: { maxStacks?: number; perStack?: number } } }).stackBuff
        if (!sb?.onDefense) continue
        this.stackAttr(tgt, sk.name, 'defense_buff', num(sb.onDefense.perStack, 22), num(sb.onDefense.maxStacks, 4))
      }

      const troops = src.hp
      const rate = ratePct / 100
      let totalMod = this.modsOf(src, tgt, kind)
      // 文韬：第3回合起，每回合首次策略伤害 +15%
      let wenTao = false
      if (kind === 'strategy' && this.round >= 3 && (src.troopTraits ?? []).includes('文韬')
        && src.wenTaoRound !== this.round) {
        src.wenTaoRound = this.round
        totalMod += 0.15
        wenTao = true
      }
      const tRes = this.treasureTakenCut(tgt, src)
      if (tRes.cut > 0) totalMod -= tRes.cut
      const detail = this.modDetail(src, tgt, kind)
      for (const e of tRes.entries) detail.down.push(e)
      if (wenTao) detail.up.push({ who: src.name, skill: '文韬', value: 0.15 })
      // 重算明细合计（后续追加过条目），并与实际下限对齐（减伤最低 90%）
      {
        let sum = detail.up.reduce((a, b) => a + b.value, 0) - detail.down.reduce((a, b) => a + b.value, 0)
        if (sum < MOD_FLOOR) {
          detail.up.push({ who: '', skill: '减伤上限修正', value: MOD_FLOOR - sum })
          sum = MOD_FLOOR
        }
        detail.upTotal = detail.up.reduce((a, b) => a + b.value, 0)
        detail.downTotal = detail.down.reduce((a, b) => a + b.value, 0)
      }
      if (Math.abs(totalMod) > 0.001) {
        this.emit({
          type: 'damage_modifier', unitName: src.name, kindLabel: attName(kind),
          direction: totalMod > 0 ? 'up' : 'down', totalPct: Math.abs(Math.round(totalMod * 100)),
        } satisfies DamageModifierEvent, detail)
      } else {
        this.emit({
          type: 'damage_modifier', unitName: src.name, kindLabel: attName(kind), none: true,
        } satisfies DamageModifierEvent, detail)
      }
      const mod = Math.max(0.1, 1 + totalMod)

      // 一次性增减伤：命中后消耗电荷（按「次」消耗，详见 consumeSrcCharges）
      if (!this.suppressCharge) this.consumeSrcCharges(src, kind)
      tgt.buffs = tgt.buffs.filter(b => {
        if (b.charges === undefined || b.type !== 'damage_reduce') return true
        if (b.dmgType && b.dmgType !== kind) return true
        if (b.skillTypes && !b.skillTypes.includes(this.curType)) return true
        if (b.attackOnly && this.curType !== 'basic') return true
        b.charges--
        return b.charges > 0
      })

      let dmg: number
      // 士气：低于 100 时，每少 1 点使兵力基础伤害降低 1%（≥100 不额外加成）
      const morale = src.morale ?? 100
      const moraleK = morale >= 100 ? 1 : Math.max(0, morale / 100)
      if (kind === 'physical') {
        const tb = troopBase('physical', troops, dot)
        const r = dot ? 0.4 : 0.3 + Math.floor(this.rng() * 10) / 100
        const atkBase = statOf(src, 'atk') * r * rate * mod
        const ignoreDef = this.ignoreDefOf(src, 'physical')
        const diff = statOf(src, 'atk') - statOf(tgt, 'def') * (1 - Math.min(1, ignoreDef))
        const f = diff >= 0 ? 3 - 500 / (250 + diff) : 100 / (100 - diff)
        const main = mainBase(troops) * rate * mod * f
        dmg = Math.round(tb * moraleK) + Math.round(atkBase) + Math.round(main)
        if (this.damageScale !== 1) dmg = Math.max(1, Math.round(dmg * this.damageScale))
      } else {
        const tb = troopBase('strategy', troops, dot)
        const ignoreDef2 = this.ignoreDefOf(src, 'strategy')
        const s2 = statOf(tgt, 'strategy') * (1 - Math.min(1, ignoreDef2 + this.forceIgnoreStrategy))
        const f = s2 < 50 ? 1 : 1 - (75 - 9375 / (75 + s2)) / 100
        const statBase = statOf(src, 'strategy') * (dot ? 0.25 : 0.5) * mod * f
        const main = mainBase(troops) * rate * mod * f
        dmg = Math.round(tb * moraleK) + Math.round(statBase) + Math.round(main)
        if (this.damageScale !== 1) dmg = Math.max(1, Math.round(dmg * this.damageScale))
      }

      // 侵掠如火：进行攻击时 30% 使本次伤害提高 50%
      if (!dot && kind === 'physical') {
        for (const sk of src.skills) {
          const ap = (sk as { attackProcBoost?: { chance?: number; rate?: number } }).attackProcBoost
          if (!ap) continue
          if (this.rng() > num(ap.chance, 0.3)) continue
          const add = num(ap.rate, 0.5)
          dmg *= 1 + add
          this.say('M052', [((src.name)), ((sk.name)), ((Math.round(add * 100)))], undefined, 1)
        }
      }
      // 逐次判定的减伤（健卒不殆这类）
      for (const b of tgt.buffs) {
        if (b.type !== 'damage_cut') continue
        if (this.rng() > (b.hitChance ?? 1)) continue
        const before = dmg
        dmg *= (1 - Math.min(0.95, b.amount))
        this.say('M053', [((tgt.name)), ((b.srcSkill)), ((Math.round(b.amount * 100))), ((Math.round(before))), ((Math.round(dmg)))])
      }
      // 策略伤害浮动（敛微穷极）
      if (kind === 'strategy') {
        const flux = src.buffs.find(b => b.type === 'strategy_flux' && b.steps?.length)
        if (flux?.steps?.length) {
          const idx = Math.min(flux.steps.length, Math.max(1, this.round)) - 1
          const stp = flux.steps[idx]
          const low = num(stp.low, 100) / 100
          const high = num(stp.high, 100) / 100
          const f = low + this.rng() * Math.max(0, high - low)
          dmg *= f
          this.say('M054', [((src.name)), ((flux.srcSkill)), (((f * 100).toFixed(0)))], undefined, 1)
        }
      }

      // 规避几率（列营守险）：消耗一次机会，命中则免疫本次伤害
      const ec = tgt.buffs.find(b => b.type === 'evade_chance' && (b.charges ?? 0) > 0)
      if (ec) {
        ec.charges = (ec.charges ?? 0) - 1
        if (ec.charges <= 0) tgt.buffs = tgt.buffs.filter(b => b !== ec)
        if (this.rng() < ec.amount) {
          this.say('M055', [((tgt.name)), ((ec.srcSkill))], undefined, 1)
          return
        }
      }

      // 避锐（疲兵沮意）：消耗 1 层降低本次伤害，之后可能点燃敌方
      const ac = tgt.buffs.find(b => b.type === 'avoid_charge' && (b.layers ?? 0) > 0)
      if (ac) {
        ac.layers = (ac.layers ?? 0) - 1
        const cut = num(ac.perStackRate, 0.1)
        dmg *= Math.max(0.1, 1 - cut)
        this.say('M056', [((tgt.name)), ((Math.round(cut * 100))), ((ac.layers))], undefined, 1)
        // 疲兵沮意：避锐生效后 50% 令来源陷入燃烧
        const acOwner = this.units.find(x => x.uid === ac.srcUid)
        const acSkill = acOwner?.skills.find(x => x.name === ac.srcSkill)
        const acCfg = (acSkill as { avoidOnConsume?: { chance?: number; output?: EngineEffect[] } } | undefined)?.avoidOnConsume
        if (acOwner?.alive && acSkill && acCfg?.output?.length && this.rng() <= num(acCfg.chance, 0.5)) {
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          this.curSkill = acSkill.name
          this.curSkillObj = acSkill
          this.output(acOwner, [src], acCfg.output, acSkill.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
        }
        if (ac.layers <= 0) tgt.buffs = tgt.buffs.filter(b => b !== ac)
      }

      // 受伤控制（举义诛暴）：受到伤害时按几率陷入随机控制
      if (tgt.side !== src.side) {
        const hc = tgt.buffs.find(b => b.type === 'hurt_control' && (b.charges ?? 0) > 0)
        if (hc) {
          hc.charges = (hc.charges ?? 0) - 1
          if (hc.charges <= 0) tgt.buffs = tgt.buffs.filter(b => b !== hc)
          if (this.rng() < hc.amount && hc.controls?.length) {
            const c = hc.controls[Math.floor(this.rng() * hc.controls.length)]
            this.applyStatus(src, tgt, { type: c, duration: 1 } as EngineStatus, 'active')
          }
        }
      }

      let real = Math.max(1, Math.round(dmg))

      // 伤害分摊：同心状态下，其余同心武将替受伤者分担一部分
      const shareBuff = tgt.buffs.find(b => b.type === 'damage_share' &&
        (!(b as { damageKind?: string }).damageKind || (b as { damageKind?: string }).damageKind === kind))
      if (shareBuff) {
        const sharers = this.units.filter(u => u.alive && u !== tgt && u.side === tgt.side &&
          u.buffs.some(b => b.type === 'damage_share'))
        if (sharers.length) {
          const rate = Math.min(0.9, shareBuff.amount)
          const total = Math.min(real - 1, Math.round(real * rate))
          const each = Math.floor(total / sharers.length)
          if (each > 0) {
            for (const sh of sharers) {
              const take = Math.min(each, sh.hp)
              sh.hp -= take
              this.say('M057', [((sh.name)), ((tgt.name)), ((take)), ((sh.hp))], undefined, 1)
              if (sh.hp <= 0) this.die(sh, 1)
            }
            real -= each * sharers.length
            this.say('M058', [((tgt.name)), ((real))], undefined, 1)
          }
        }
      }

      // 主动承担：友军带 damage_absorb 时替其吃掉一部分伤害
      const absorber = this.units.find(u => u.alive && u !== tgt && u.side === tgt.side &&
        u.buffs.some(b => b.type === 'damage_absorb' && (!b.damageKind || b.damageKind === kind)))
      if (absorber) {
        const ab = absorber.buffs.find(b => b.type === 'damage_absorb' && (!b.damageKind || b.damageKind === kind))!
        const take = Math.min(absorber.hp, Math.max(0, Math.round(real * ab.amount)))
        if (take > 0) {
          absorber.hp -= take
          real -= take
          if (src.uid !== absorber.uid) {
            const key = `${src.uid}:${absorber.uid}:${ab.srcSkill ?? ''}`
            const c = this.cross.get(key) ?? {
              dealerUid: src.uid, dealerName: src.name, ownerUid: absorber.uid, ownerName: absorber.name,
              skillId: ab.srcSkill ?? '', skillName: ab.srcSkill ?? '承担', damage: 0,
            }
            c.damage += take
            this.cross.set(key, c)
          }
          if (ab.seal) {
            const total = (this.sealDebt.get(absorber.uid) ?? 0) + take
            this.sealDebt.set(absorber.uid, total)
            this.say('M059', [((absorber.name)), ((take)), ((total))])
          } else {
            this.say('M060', [((absorber.name)), ((tgt.name)), ((take)), ((Math.max(0, absorber.hp)))], undefined, 1)
          }
          if (ab.charges !== undefined) {
            ab.charges--
            if (ab.charges <= 0) absorber.buffs = absorber.buffs.filter(x => x !== ab)
          }
          if (absorber.hp <= 0) this.die(absorber, 1)
        }
      }

      tgt.hp = Math.max(0, tgt.hp - real)
      this.treasureAfterHurt(tgt)
      this.treasureAfterDeal(src, kind)
      if ((src.troopTraits ?? []).includes('冲阵')) src.hits = (src.hits ?? 0) + 1
      // 青囊：每受到 2 次伤害恢复兵力（恢复率 60%）
      if ((tgt.troopTraits ?? []).includes('青囊')) {
        tgt.takenHits = (tgt.takenHits ?? 0) + 1
        if (tgt.takenHits % 2 === 0 && tgt.alive) {
          const prevSk = this.curSkill
          this.curSkill = '青囊'
          this.heal(tgt, tgt, 60)
          this.curSkill = prevSk
        }
      }
      if (this.curType === 'basic' && (src.troopTraits ?? []).includes('冲锋') && !src.chargeUsed && tgt.alive) {
        src.chargeUsed = true
        tgt.buffs.push({
          type: 'confusion', srcName: src.name, srcSkill: '冲锋', srcUid: src.uid,
          kind: 'control', amount: 0, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0,
        })
        this.say('M061', [((src.name)), ((tgt.name))])
      }
      tgt.wounded = Math.min(tgt.wounded + real * WOUND_RATIO, tgt.maxHp - tgt.hp)
      this.emit({
        type: 'damage',
        toName: tgt.name,
        amount: real,
        hpAfter: tgt.hp,
        fromName: src?.name,
        skill: this.curSkill,
        skillType: this.curType,
        damageKind: kind,
      } satisfies DamageEvent)
      if (src.side !== tgt.side) {
        const m = this.damageToSide.get(tgt.side) ?? new Map<number, number>()
        m.set(src.uid, (m.get(src.uid) ?? 0) + real)
        this.damageToSide.set(tgt.side, m)
        this.bumpImperialHits(src, tgt)
        this.bumpTeamDamageThreshold(src)
        this.bumpDealFirstPerRound(src)
        this.bumpAllyTroopThreshold()
        this.bumpTroopThresholds()
        if (basic && label !== 'split') this.bumpStacksConsume(src, tgt, totalMod)
        if (!dot && kind === 'physical') this.bumpSelfPhysBoost(src, 'damage')
      }
      // 兵力归零立即阵亡，后续回血/受击触发不再生效
      if (tgt.hp <= 0) this.die(tgt)
      // 其徐如林：策略伤害对目标相邻敌军溅射
      if (!dot && kind === 'strategy' && this.round >= 1 && !this.inSplash) this.fireStrategyAdjacent(src, tgt, ratePct)
      {
        this.damageDealt.set(src.uid, (this.damageDealt.get(src.uid) ?? 0) + 1)
        this.bumpEnemyDamageThreshold(src)
      const us = this.stats.get(src.uid)
        if (us) {
          if (this.curSkill.startsWith('宝物·')) {
            us.treasureDamage += real
          } else if (basic && !label) {
            us.basicCount++
            us.basicDamage += real
          } else if (label === 'split') {
            this.statOfSkill(src, 'split', '分兵').damage += real
          } else if (dot) {
            this.statOfSkill(src, 'dot', '持续伤害').damage += real
          } else if (this.curSkillObj) {
            const owner = this.curSkillOwner ?? src
            this.statOfSkill(owner, this.curSkillObj.id, this.curSkillObj.name).damage += real
            if (owner.uid !== src.uid) {
              const key = `${src.uid}:${owner.uid}:${this.curSkillObj.id}`
              const c = this.cross.get(key) ?? {
                dealerUid: src.uid, dealerName: src.name, ownerUid: owner.uid, ownerName: owner.name,
                skillId: this.curSkillObj.id, skillName: this.curSkillObj.name, damage: 0,
              }
              c.damage += real
              this.cross.set(key, c)
            }
          }
        }
      }
      // 记录本回合造成过伤害的目标（供「上回合目标」类战法使用）
      if (src.side !== tgt.side) {
        const set = this.roundTargets.get(src.uid) ?? new Set<number>()
        set.add(tgt.uid)
        this.roundTargets.set(src.uid, set)
      }
      this.triggerHealOnHit(tgt)

      // 造成伤害后受罚（翕处还张）
      const punish = src.buffs.find(b => b.type === 'punish_mark')
      if (punish) {
        src.buffs = src.buffs.filter(b => b !== punish)
        const owner = this.units.find(x => x.uid === punish.srcUid)
        if (owner?.alive) {
          const prevS7 = this.curSkill
          const prevT7 = this.curType
          this.curSkill = punish.srcSkill
          this.curType = punish.srcType
          this.say('M063', [((src.name)), ((punish.srcSkill))], undefined, 1)
          this.damage(owner, src, 'strategy', punish.amount)
          this.curSkill = prevS7
          this.curType = prevT7
        }
      }
      // 友军/敌军造成伤害后叠层（久战熟谋、反间、知己知彼这类）
      this.applyDealStack(src, kind)
      // 敌军每回合首次受到持续伤害（衔命建功这类）
      if (dot && src.side !== tgt.side) {
        for (const o of this.units) {
          if (!o.alive || o.side === tgt.side) continue
          for (const sk of o.skills) {
            const cfg = (sk as { onDotReceived?: { rate?: number; output?: EngineEffect[] } }).onDotReceived
            if (!cfg?.output?.length) continue
            const key = `dot:${o.uid}:${sk.name}:${this.round}`
            if (this.lifestealShared.has(key)) continue
            this.lifestealShared.set(key, 1)
            const ch = num(cfg.rate, 0.5)
            const prevS6 = this.curSkill
            const prevT6 = this.curType
            this.curSkill = sk.name
            this.curType = sk.type
            this.say('M064', [((o.name)), ((sk.name)), ((Math.round(ch * 100)))], undefined, 1)
            if (this.rng() <= ch) this.output(o, [tgt], cfg.output, sk.type)
            else this.say('M065', [((o.name)), ((sk.name))], undefined, 1)
            this.curSkill = prevS6
            this.curType = prevT6
          }
        }
      }

      // 受伤累计（蛮王御众这类）
      if (tgt.side !== src.side) {
        for (const sk of tgt.skills) {
          const he = (sk as { hurtEvery?: { hits?: number; output?: EngineEffect[] } }).hurtEvery
          if (!he) continue
          const key = `hurt:${tgt.uid}:${sk.name}`
          const n = (this.lifestealShared.get(key) ?? 0) + 1
          const need = num(he.hits, 5)
          if (n >= need) {
            this.lifestealShared.set(key, 0)
            const prevS5 = this.curSkill
            const prevT5 = this.curType
            this.curSkill = sk.name
            this.curType = sk.type
            this.output(tgt, this.targetsFor(tgt, sk), he.output ?? [], sk.type)
            this.curSkill = prevS5
            this.curType = prevT5
          } else {
            this.lifestealShared.set(key, n)
          }
        }
      }
      // 攻心：造成伤害后按比例回复自身
      for (const ls of this.lifesteal.get(src.uid) ?? []) {
        if (ls.selfOnly && ls.owner !== src.uid) continue
        if (this.round < (ls.startRound ?? 1)) continue
        // 回血没有次数上限；次数上限只作用于士气降低
        if (ls.moraleReduce && ls.moraleMax) {
          const mkey = (ls.key ?? '') + ':morale'
          const mused = this.lifestealShared.get(mkey) ?? 0
          if (mused < ls.moraleMax) {
            this.lifestealShared.set(mkey, mused + 1)
            const before = tgt.morale ?? 100
            tgt.morale = Math.max(0, before - ls.moraleReduce)
            this.say('M066', [((tgt.name)), ((ls.moraleReduce)), ((tgt.morale))], undefined, 1)
          }
        }
        const healed = this.healFlat(src, real * (ls.rate / 100))
        if (healed > 0) this.emit({
          type: 'heal', fromName: src.name, toName: src.name, skill: ls.name,
          amount: healed, hpAfter: Math.round(src.hp), source: 'lifesteal',
        } satisfies HealEvent, undefined, 1)
      }
      if (!dot) this.decayOnHit(tgt, kind)
      if (this.curType === 'active') this.damageThisCast = true
      this.resetCounter(src, 'dealDamage')
      this.resetCounter(tgt, 'takeDamage')
      this.consumeCounter(src)
      this.consumeCounter(tgt)
      for (const sk of src.skills) this.bumpCounter(src, sk.id, sk.name, 'dealDamage')
      for (const sk of tgt.skills) this.bumpCounter(tgt, sk.id, sk.name, 'takeDamage')
      if (!tgt.alive) return
      // 造成伤害后的追击型触发（京观垒冢这类）
      // 自己触发出来的伤害不再触发自己，避免无限连锁
      if (this.depth < 2 && this.react === 0) {
        for (const sk of src.skills) {
          const pb = SKILL_PATCHES[sk.id]?.onDealDamage
          if (!pb) continue
          if (this.triggeringSkill === sk.id) continue
          const at = this.cur ? this.cur.lines.length : 0
          const pbCh = this.chanceWithMorale(src, pb.rate)
          this.say('M068', [((src.name)), ((sk.name)), ((Math.round(pbCh * 100)))], undefined, 1)
          if (this.rng() > pbCh) {
            this.say('M069', [((src.name)), ((sk.name))], undefined, 2)
            continue
          }
          this.say('M070', [((src.name)), ((src.name)), ((sk.name))], undefined, 1)
          void at
          const prevS = this.curSkill
          const prevTrig = this.triggeringSkill
          this.triggeringSkill = sk.id
          this.curSkill = sk.name
          this.depth++
          try {
            if (pb.branches?.length) {
              const br = pb.branches[Math.floor(this.rng() * pb.branches.length)]
              this.output(src, [tgt], br, sk.type)
            } else if (pb.output) {
              this.output(src, [tgt], pb.output, sk.type)
            }
          } finally { this.depth--; this.triggeringSkill = prevTrig }
          this.curSkill = prevS
        }
      }

      // 反击：受到普攻后还手，要求攻击者在自己的攻击距离内
      // 反击：受到普攻时触发；处于怯战状态则无法反击
      const feared = tgt.buffs.some(b => b.type === 'cowardice' || b.type === 'self_cowardice')
      const qj = basic ? this.treasureItem(src, '强击') : undefined
      const noCounter = !!qj && this.round <= qj.value
      if (basic && tgt.alive && src.alive && this.react === 0 && !feared && !noCounter) {
        const ct = tgt.buffs.find(b => b.type === 'counter' || b.type === 'retaliate')
        if (ct && Math.abs(src.pos - tgt.pos) <= rangeOf(tgt)) {
          this.say('M071', [((tgt.name))])
          this.react++
          try { this.damage(tgt, src, 'physical', num(ct.amount, 100)) } finally { this.react-- }
        }
      }
      this.fireHurt(src, tgt, kind)
      this.fireMagnitude(tgt, totalMod)
    } finally {
      this.indentBase = baseIndent
    }
  }

  /** 奋疾先登：行动时叠层，达到上限后对距离 3 内敌军群体攻击并降速 */
  private fireActLayer(caster: Unit, skill: EngineSkill) {
    const cfg = (skill as {
      actLayer?: {
        perLayer?: number; cap?: number; speedHigherChance?: number
        speedLowerOrEqualChance?: number; range?: number; speedReduce?: number
      }
    }).actLayer
    if (!cfg) return
    const key = `${caster.uid}:${skill.id}`
    const per = num(cfg.perLayer, 8)
    let n = (this.actLayerState.get(key) ?? 0) + per
    for (const other of this.units) {
      if (!other.alive || other === caster) continue
      const higher = statOf(caster, 'speed') > statOf(other, 'speed')
      const ch = higher ? num(cfg.speedHigherChance, 0.7) : num(cfg.speedLowerOrEqualChance, 0.3)
      if (this.rng() < ch) n += per
    }
    const cap = num(cfg.cap, 40)
    if (n < cap) {
      this.actLayerState.set(key, n)
      this.say('M072', [((caster.name)), ((skill.name)), ((n))], undefined, 1)
      return
    }
    this.actLayerState.set(key, 0)
    const shim = {
      ...skill, targetMode: 'group', range: num(cfg.range, 3),
      groupCount: 2, targetSide: 'enemy',
    } as EngineSkill
    const targets = this.targetsFor(caster, shim)
    const prevS = this.curSkill
    const prevO = this.curSkillObj
    this.curSkill = skill.name
    this.curSkillObj = skill
    this.say('M073', [((caster.name)), ((skill.name)), ((cap))], undefined, 1)
    this.output(caster, targets, skill.output ?? [], skill.type)
    for (const t of targets) {
      this.applyStatus(caster, t, {
        type: 'speed_buff', amount: -num(cfg.speedReduce, 20), duration: 999, stack: true,
      } as EngineStatus, skill.type)
    }
    this.curSkill = prevS
    this.curSkillObj = prevO
  }

  /** 首回合开始结算 settleOnFirstRound（谋议宏图/虎豹督军） */
  private fireSettleFirst() {
    if (this.round !== 1 || !this.pendingSettleFirst.length) return
    const list = this.pendingSettleFirst
    this.pendingSettleFirst = []
    for (const p of list) {
      const owner = this.units.find(x => x.uid === p.ownerUid && x.alive)
      if (!owner) continue
      const sk = owner.skills.find(x => x.id === p.skillId)
      if (!sk) continue
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = sk.name
      this.curSkillObj = sk
      this.output(owner, this.targetsFor(owner, sk), sk.output ?? [], sk.type)
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
  }

  /** 登记 N 回合后的延迟输出（当阳桥） */
  private scheduleDelayedRoundOutputs(caster: Unit, skill: EngineSkill) {
    const arr = (skill as {
      delayedRoundOutputs?: {
        afterRounds?: number; output?: EngineEffect[]
        targetSide?: string; targetMode?: string; groupCount?: number | number[]
      }[]
    }).delayedRoundOutputs
    if (!arr?.length) return
    for (const d of arr) {
      if (!d.output?.length) continue
      this.pendingRoundOutputs.push({
        due: this.round + Math.max(1, num(d.afterRounds, 1)),
        ownerUid: caster.uid, skillId: skill.id, output: d.output,
        targetSide: d.targetSide, targetMode: d.targetMode, groupCount: d.groupCount,
      })
    }
  }

  private fireDelayedRoundOutputs() {
    const due = this.pendingRoundOutputs.filter(p => p.due === this.round)
    if (!due.length) return
    this.pendingRoundOutputs = this.pendingRoundOutputs.filter(p => p.due !== this.round)
    for (const p of due) {
      const owner = this.units.find(x => x.uid === p.ownerUid)
      if (!owner?.alive) continue
      const sk = owner.skills.find(x => x.id === p.skillId)
      if (!sk) continue
      const shim = {
        ...sk,
        targetSide: p.targetSide ?? sk.targetSide,
        targetMode: p.targetMode ?? sk.targetMode,
        groupCount: p.groupCount ?? (sk as { groupCount?: number | number[] }).groupCount,
      } as EngineSkill
      const prevS = this.curSkill
      this.curSkill = sk.name
      this.say('M074', [((owner.name)), ((sk.name))], undefined, 1)
      this.output(owner, this.targetsFor(owner, shim), p.output, sk.type)
      this.curSkill = prevS
    }
  }

  /** 天子诏令：每回合开始选一名敌军，友军首次普攻/主动伤害锁定他 */
  private fireImperialDecree() {
    this.imperial = null
    for (const owner of this.units) {
      if (!owner.alive) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          imperialDecree?: {
            takenBoostRate?: number; strategyScaled?: boolean; growthRate?: number
            forceTargetRate?: number; threshold?: number; punishAttrPercent?: number; punishGrowthRate?: number
          }
        }).imperialDecree
        if (!cfg) continue
        const foes = this.units.filter(x => x.alive && x.side !== owner.side)
        if (!foes.length) return
        const target = foes[Math.floor(this.rng() * foes.length)]
        const st = statOf(owner, 'strategy')
        const taken = num(cfg.takenBoostRate, 16) + (cfg.strategyScaled ? num(cfg.growthRate, 0) * (st - 80) : 0)
        const prevS = this.curSkill
        this.curSkill = sk.name
        for (const tp of ['damage_taken_physical', 'damage_taken_strategy']) {
          this.applyStatus(owner, target, {
            type: tp, rate: taken / 100, duration: 999,
            stack: true, stacks: 1, maxStacks: 99,
          } as EngineStatus, sk.type)
        }
        this.curSkill = prevS
        this.imperial = {
          ownerUid: owner.uid, skillId: sk.id, targetUid: target.uid, hits: 0,
          basicUsed: new Set(), activeUsed: new Set(), punished: false,
        }
        this.say('M075', [((owner.name)), ((sk.name)), ((target.name))])
        return
      }
    }
  }

  /** 普攻选目标时，天子诏令的首次普攻锁定 */
  private imperialBasicTarget(u: Unit): Unit | null {
    const imp = this.imperial
    if (!imp || imp.basicUsed.has(u.uid)) return null
    const owner = this.units.find(x => x.uid === imp.ownerUid)
    if (!owner?.alive || owner.side !== u.side) return null
    const target = this.units.find(x => x.uid === imp.targetUid && x.alive)
    if (!target) return null
    imp.basicUsed.add(u.uid)
    this.say('M076', [((owner.name)), ((u.name)), ((target.name))], undefined, 1)
    return target
  }

  /** 首次主动伤害锁定（只处理单体主动，群体保持原目标） */
  private imperialActiveTarget(u: Unit, skill: EngineSkill): Unit | null {
    const imp = this.imperial
    if (!imp || imp.activeUsed.has(u.uid)) return null
    if (skill.type !== 'active' || (skill.targetSide ?? 'enemy') !== 'enemy') return null
    const mode = skill.targetMode ?? 'random_single'
    if (mode === 'all' || mode === 'group') return null
    if (!this.skillHasDamage(skill)) return null
    const owner = this.units.find(x => x.uid === imp.ownerUid)
    if (!owner?.alive || owner.side !== u.side) return null
    const target = this.units.find(x => x.uid === imp.targetUid && x.alive)
    if (!target) return null
    imp.activeUsed.add(u.uid)
    this.say('M077', [((owner.name)), ((u.name)), ((target.name))], undefined, 1)
    return target
  }

  private skillHasDamage(sk: EngineSkill): boolean {
    const walk = (out: EngineEffect[] | undefined): boolean => (out ?? []).some(e => {
      if (e.kind === 'physical_damage' || e.kind === 'strategy_damage' || e.kind === 'positional_physical_damage') return true
      const sub = (e.outputs ?? e.output) as EngineEffect[] | undefined
      return sub ? walk(sub) : false
    })
    return walk(sk.output)
  }

  /** 天子诏令：诏令目标受到 3 次伤害后额外叠易伤并降全属性 */
  private bumpImperialHits(src: Unit, tgt: Unit) {
    const imp = this.imperial
    if (!imp || imp.targetUid !== tgt.uid) return
    const owner = this.units.find(x => x.uid === imp.ownerUid)
    if (!owner?.alive || owner.side !== src.side) return
    const sk = owner.skills.find(x => x.id === imp.skillId)
    if (!sk) return
    const cfg = (sk as {
      imperialDecree?: {
        takenBoostRate?: number; strategyScaled?: boolean; growthRate?: number
        threshold?: number; punishAttrPercent?: number; punishGrowthRate?: number
      }
    }).imperialDecree
    if (!cfg) return
    imp.hits++
    const need = num(cfg.threshold, 3)
    if (imp.hits < need || imp.punished) return
    imp.punished = true
    const st = statOf(owner, 'strategy')
    const taken = num(cfg.takenBoostRate, 16) + (cfg.strategyScaled ? num(cfg.growthRate, 0) * (st - 80) : 0)
    const attr = num(cfg.punishAttrPercent, 12) + (cfg.strategyScaled ? num(cfg.punishGrowthRate, 0) * (st - 80) : 0)
    const prevS = this.curSkill
    this.curSkill = sk.name
    for (const tp of ['damage_taken_physical', 'damage_taken_strategy']) {
      this.applyStatus(owner, tgt, {
        type: tp, rate: taken / 100, duration: 999,
        stack: true, stacks: 1, maxStacks: 99,
      } as EngineStatus, sk.type)
    }
    for (const type of ['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff']) {
      this.applyStatus(owner, tgt, {
        type, amount: -attr, percent: true, duration: 999, stack: true, stacks: 1, maxStacks: 99,
      } as EngineStatus, sk.type)
    }
    this.say('M078', [((owner.name)), ((sk.name)), ((tgt.name)), ((need))])
    this.curSkill = prevS
  }

  /** 七擒七纵：前 N 次伤害/控制逐个判定；第 N 次后惩罚伤害最高的敌军 */
  private tryInstanceGuard(tgt: Unit, kind: 'damage' | 'control'): boolean {
    if (this.round < 1) return false
    for (const g of this.instanceGuards.values()) {
      if (!g.allies.has(tgt.uid) || g.used >= g.count) continue
      const owner = this.units.find(x => x.uid === g.ownerUid)
      if (!owner?.alive) continue
      g.used++
      const ok = this.rng() <= g.rate
      const skill = owner.skills.find(x => x.id === g.skillId)
      const name = skill?.name ?? '七擒七纵'
      if (ok) {
        this.say('M079', [((owner.name)), ((name)), ((tgt.name)), ((kind === 'damage' ? '规避了本次伤害' : '抵御了本次控制')), ((g.used)), ((g.count))], undefined, 1)
      } else {
        this.say('M080', [((owner.name)), ((name)), ((kind === 'damage' ? '规避' : '抵御')), ((g.used)), ((g.count))], undefined, 1)
      }
      if (g.used >= g.count) this.fireInstancePunish(g, owner, skill)
      return ok
    }
    return false
  }

  /** 七擒七纵第 N 次后：使对我方伤害最高的敌军下回合伤害大幅降低（蜀阵营追加降防） */
  private fireInstancePunish(
    g: { allies: Set<number>; punish: EngineEffect[] },
    owner: Unit,
    skill?: EngineSkill,
  ) {
    if (!g.punish.length) return
    const dmg = this.damageToSide.get(owner.side)
    let target: Unit | undefined
    if (dmg?.size) {
      const uid = [...dmg.entries()].sort((a, b) => b[1] - a[1])[0][0]
      target = this.units.find(x => x.uid === uid && x.alive)
    }
    target ??= this.units.find(x => x.alive && x.side !== owner.side)
    if (!target) return
    const prevS = this.curSkill
    const prevO = this.curSkillObj
    this.curSkill = skill?.name ?? '七擒七纵'
    this.curSkillObj = skill ?? null
    this.say('M081', [((owner.name)), ((this.curSkill)), ((target.name))])
    this.output(owner, [target], g.punish, skill?.type ?? 'command')
    this.curSkill = prevS
    this.curSkillObj = prevO
  }

  /** 正始之变：累计敌军造成的伤害次数，达到阈值后下回合触发 */
  private bumpEnemyDamageThreshold(src: Unit) {
    if (this.round < 1) return
    for (const owner of this.units) {
      if (!owner.alive || owner.side === src.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { enemyDamageThreshold?: { count?: number } }).enemyDamageThreshold
        if (!cfg) continue
        const key = `${owner.uid}:${sk.id}`
        if (this.pendingThreshold.has(key)) continue
        const n = (this.thresholdCounts.get(key) ?? 0) + 1
        const need = num(cfg.count, 15)
        if (n >= need) {
          this.thresholdCounts.set(key, 0)
          this.pendingThreshold.set(key, { due: this.round + 1, ownerUid: owner.uid, skillId: sk.id })
          this.say('M082', [((owner.name)), ((sk.name)), ((need))])
        } else {
          this.thresholdCounts.set(key, n)
        }
      }
    }
  }

  /** 回合前触发正始之变，并清空上一回合的计数 */
  private fireEnemyDamageThreshold() {
    for (const [key, p] of [...this.pendingThreshold]) {
      if (p.due !== this.round) continue
      this.pendingThreshold.delete(key)
      const owner = this.units.find(x => x.uid === p.ownerUid)
      if (!owner?.alive) continue
      const sk = owner.skills.find(x => x.id === p.skillId)
      if (!sk) continue
      const cfg = (sk as {
        enemyDamageThreshold?: { targetMode?: string; targetSide?: string; output?: EngineEffect[] }
        allyRecast?: { rate?: number; factor?: number; skillTypes?: string[]; everyCast?: boolean }
      })
      const tcfg = cfg.enemyDamageThreshold
      if (tcfg?.output?.length) {
        const shim = {
          ...sk,
          targetMode: tcfg.targetMode ?? 'group',
          targetSide: tcfg.targetSide ?? 'enemy',
        } as EngineSkill
        const prevS = this.curSkill
        this.curSkill = sk.name
        this.output(owner, this.targetsFor(owner, shim), tcfg.output, sk.type)
        this.curSkill = prevS
      }
      const rc = cfg.allyRecast
      if (rc) {
        const rate = num(rc.rate, 100) > 1 ? num(rc.rate, 100) / 100 : num(rc.rate, 100)
        if (this.rng() <= rate) {
          const factor = num(rc.factor, 1)
          for (const ally of this.units) {
            if (!ally.alive || ally.side !== owner.side) continue
            ally.buffs = ally.buffs.filter(b => !(b.type === 'repeat_strategy' && b.srcSkill === sk.name))
            ally.buffs.push({
              type: 'repeat_strategy', srcName: owner.name, srcSkill: sk.name, kind: 'buff',
              srcUid: owner.uid, amount: factor, remaining: 1, srcType: sk.type, srcStrategy: 0, srcHp: 0,
              clock: 'round', skillTypes: rc.skillTypes, everyCast: rc.everyCast === true,
            })
          }
          this.say('M083', [((owner.name)), ((sk.name))])
        }
      }
    }
    this.thresholdCounts.clear()
  }

  /** 光武中兴：本回合集齐指定组合标签时触发 */
  private checkRoundCombo(caster: Unit) {
    const set = this.comboKeys.get(caster.side)
    if (!set?.size) return
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== caster.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { roundCombo?: { keys?: string[]; outputs?: EngineEffect[] } }).roundCombo
        if (!cfg?.keys?.length || !cfg.outputs?.length) continue
        if (!cfg.keys.every(k => set.has(k))) continue
        const key = `${owner.uid}:${sk.id}:${this.round}`
        if (this.comboFired.has(key)) continue
        this.comboFired.add(key)
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.say('M084', [((owner.name)), ((sk.name)), ((cfg.keys.length))])
        this.output(owner, this.targetsFor(owner, sk), cfg.outputs, sk.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
      }
    }
  }

  /** 其徐如林：友军策略伤害对目标相邻敌军追加一次比例伤害 */
  private fireStrategyAdjacent(src: Unit, tgt: Unit, ratePct: number) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== src.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          strategyAdjacentBonus?: {
            baseRate?: number; perRound?: number; strategyScaled?: boolean
            growthRate?: number; perRoundGrowthRate?: number
          }
        }).strategyAdjacentBonus
        if (!cfg) continue
        const idx = Math.max(0, this.round - 1)
        const st = statOf(owner, 'strategy')
        let pct = num(cfg.baseRate, 15) + num(cfg.perRound, 5) * idx
        if (cfg.strategyScaled) {
          pct += (num(cfg.growthRate, 0) + num(cfg.perRoundGrowthRate, 0) * idx) * (st - 80)
        }
        if (pct <= 0) continue
        const near = this.units.filter(x =>
          x.alive && x.side !== src.side && x !== tgt && Math.abs(x.pos - tgt.pos) <= 1)
        if (!near.length) continue
        const prevS = this.curSkill
        const prevT = this.curType
        const prevO = this.curSkillObj
        const prevOwner = this.curSkillOwner
        this.curSkill = sk.name
        this.curType = 'command'
        this.curSkillObj = sk
        this.curSkillOwner = owner
        this.inSplash = true
        try {
          for (const n of near) {
            if (!n.alive) continue
            this.say('M085', [((owner.name)), ((sk.name)), ((n.name))], undefined, 1)
            this.damage(src, n, 'strategy', ratePct * pct / 100)
          }
        } finally {
          this.inSplash = false
          this.curSkill = prevS
          this.curType = prevT
          this.curSkillObj = prevO
          this.curSkillOwner = prevOwner
        }
      }
    }
  }

  /** 以直报怨：每回合首次造成伤害后触发 */
  private bumpDealFirstPerRound(src: Unit) {
    for (const sk of src.skills) {
      const cfg = (sk as { dealFirstPerRound?: { output?: EngineEffect[] } }).dealFirstPerRound
      if (!cfg?.output?.length) continue
      const key = `${src.uid}:${sk.id}:${this.round}`
      if (this.dealFirstFired.has(key)) continue
      this.dealFirstFired.add(key)
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = sk.name
      this.curSkillObj = sk
      this.output(src, [src], cfg.output, sk.type)
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
  }

  /** 伏波扬砂：友军普攻累计增伤每 40% 得 1 层；马腾普攻消耗 4 层追击 */
  private bumpStacksConsume(src: Unit, tgt: Unit, totalMod: number) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== src.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          stacksConsume?: { threshold?: number; maxStacks?: number; consumePerAttack?: number }
        }).stacksConsume
        if (!cfg) continue
        const key = `${owner.uid}:${sk.id}`
        const st = this.stacksConsumeState.get(key) ?? { stacks: 0, acc: 0 }
        const need = num(cfg.threshold, 40)
        const max = num(cfg.maxStacks, 20)
        st.acc += Math.max(0, totalMod * 100)
        while (st.acc >= need && st.stacks < max) {
          st.acc -= need
          st.stacks++
        }
        this.stacksConsumeState.set(key, st)
        if (this.consumeGuard || owner.uid !== src.uid) continue
        const consume = Math.max(1, num(cfg.consumePerAttack, 4))
        if (st.stacks < consume || !tgt.alive) continue
        this.consumeGuard = true
        const prevT = this.curType
        this.curType = 'basic' as typeof this.curType
        try {
          while (st.stacks >= consume && tgt.alive) {
            st.stacks -= consume
            this.say('M086', [((owner.name)), ((consume))], undefined, 1)
            this.damage(owner, tgt, 'physical', 100, false, true)
          }
        } finally {
          this.curType = prevT
          this.consumeGuard = false
        }
        this.stacksConsumeState.set(key, st)
      }
    }
  }

  /** 勇挚刚毅/登锋陷阵：自身兵力首次跌破阈值时触发 */
  private bumpTroopThresholds() {
    for (const u of this.units) {
      if (!u.alive) continue
      const pct = (u.hp / u.maxHp) * 100
      for (const sk of u.skills) {
        const cfg = (sk as {
          troopThresholdBuff?: { thresholds?: number[]; output?: EngineEffect[] }
        }).troopThresholdBuff
        if (!cfg?.output?.length) continue
        if (SKILL_PATCHES[sk.id]?.hpBoost) continue
        for (const t of cfg.thresholds ?? []) {
          const key = `${u.uid}:${sk.id}:${t}`
          if (pct > t || this.troopThresholdFired.has(key)) continue
          this.troopThresholdFired.add(key)
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          this.curSkill = sk.name
          this.curSkillObj = sk
          this.say('M087', [((u.name)), ((sk.name)), ((t))], undefined, 1)
          this.output(u, [u], cfg.output, sk.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
        }
      }
    }
  }

  /** 鏖兵卫主：大营首次跌破兵力阈值时，中军/前锋援护并减伤 */
  private bumpAllyTroopThreshold() {
    for (const owner of this.units) {
      if (!owner.alive) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          allyTroopThreshold?: {
            watchPosition?: string; thresholds?: number[]; casterPositions?: string[]
            output?: EngineEffect[]
          }
        }).allyTroopThreshold
        if (!cfg?.output?.length) continue
        if (cfg.casterPositions?.length && !cfg.casterPositions.includes(posName(owner.pos))) continue
        const camp = this.units.find(x => x.alive && x.side === owner.side && posName(x.pos) === (cfg.watchPosition ?? '大营'))
        if (!camp) continue
        const pct = (camp.hp / camp.maxHp) * 100
        for (const t of cfg.thresholds ?? []) {
          const key = `${owner.uid}:${sk.id}:${t}`
          if (pct > t || this.allyTroopThresholdFired.has(key)) continue
          this.allyTroopThresholdFired.add(key)
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          this.curSkill = sk.name
          this.curSkillObj = sk
          this.say('M088', [((owner.name)), ((sk.name)), ((t))], undefined, 1)
          this.output(owner, [owner], cfg.output, sk.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
        }
      }
    }
  }

  /** 徽言龙凤：友军全体累计造成 N 次伤害后触发一次 */
  private bumpTeamDamageThreshold(src: Unit) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== src.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { teamDamageThreshold?: { count?: number; output?: EngineEffect[] } }).teamDamageThreshold
        if (!cfg?.output?.length) continue
        const key = `${owner.uid}:${sk.id}`
        const n = (this.teamDamageCounts.get(key) ?? 0) + 1
        const need = num(cfg.count, 6)
        if (n < need) { this.teamDamageCounts.set(key, n); continue }
        if (n === need) {
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          this.curSkill = sk.name
          this.curSkillObj = sk
          this.say('M089', [((owner.name)), ((sk.name)), ((need))])
          this.output(owner, this.teamTargets(owner), cfg.output, sk.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
        }
        this.teamDamageCounts.set(key, n)
      }
    }
  }

  /** 七步释嫌：友军普攻/主动/追击每累计 N 次，治疗我军群体 */
  private bumpAllyActEvery(actor: Unit) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== actor.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { allyActEvery?: { count?: number; output?: EngineEffect[] } }).allyActEvery
        if (!cfg?.output?.length) continue
        const key = `${owner.uid}:${sk.id}`
        const need = Math.max(1, num(cfg.count, 7))
        const n = (this.allyActCounts.get(key) ?? 0) + 1
        if (n < need) { this.allyActCounts.set(key, n); continue }
        this.allyActCounts.set(key, 0)
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.say('M090', [((owner.name)), ((sk.name)), ((need))])
        this.output(owner, this.targetsFor(owner, sk), cfg.output, sk.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
      }
    }
  }

  /** 胜兵求战：任意友军发动主动后，自身下一个主动伤害提高（最多 3 层） */
  private fireAllyActiveCastStack(caster: Unit, skill: EngineSkill) {
    if (skill.type !== 'active') return
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== caster.side || owner.uid === caster.uid) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { allyActiveCastStack?: { status?: EngineStatus | EngineStatus[] } }).allyActiveCastStack
        if (!cfg?.status) continue
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        this.curSkill = sk.name
        this.curSkillObj = sk
        for (const st of (Array.isArray(cfg.status) ? cfg.status : [cfg.status])) {
          this.applyStatus(owner, owner, st, sk.type)
        }
        this.curSkill = prevS
        this.curSkillObj = prevO
      }
    }
  }

  /** 尽言直谏：每回合随机选友方主动战法槽加成；若发动过，下回合选 3 个 */
  private fireAllySlotBoost(owner: Unit, skill: EngineSkill) {
    const cfg = (skill as {
      allySlotBoost?: { baseCount?: number; firedCount?: number; triggerRate?: number; damageRate?: number }
    }).allySlotBoost
    if (!cfg) return
    const key = `${owner.uid}:${skill.id}`
    const state = this.slotBoostState.get(key) ?? { pending: new Set<string>(), fired: false }
    const count = state.fired ? num(cfg.firedCount, 3) : num(cfg.baseCount, 2)
    state.fired = false
    state.pending.clear()
    const pool: { u: Unit; sk: EngineSkill }[] = []
    for (const u of this.units) {
      if (!u.alive || u.side !== owner.side) continue
      for (const sk of u.skills) if (sk.type === 'active') pool.push({ u, sk })
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1))
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t
    }
    const picked = pool.slice(0, Math.min(count, pool.length))
    for (const { u, sk } of picked) {
      state.pending.add(`${u.uid}:${sk.id}`)
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = skill.name
      this.curSkillObj = skill
      this.applyStatus(u, u, {
        type: 'trigger_boost', rate: num(cfg.triggerRate, 0.1), duration: 1,
        skillIds: [sk.id], skillTypes: ['active'],
      } as EngineStatus, skill.type)
      this.applyStatus(u, u, {
        type: 'damage_boost', rate: num(cfg.damageRate, 0.3), duration: 1,
        direction: 'caused', skillIds: [sk.id], skillTypes: ['active'],
      } as EngineStatus, skill.type)
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
    this.slotBoostState.set(key, state)
    if (picked.length) this.say('M091', [((owner.name)), ((skill.name)), ((picked.length))], undefined, 1)
  }

  /** 尽言直谏：被强化战法发动后，下回合可选 3 个 */
  private markSlotBoostFired(caster: Unit, skill: EngineSkill) {
    if (skill.type !== 'active') return
    const key = `${caster.uid}:${skill.id}`
    for (const state of this.slotBoostState.values()) {
      if (state.pending.has(key)) { state.fired = true; state.pending.delete(key) }
    }
  }

  /** 奇正之势：攻击最高的友军首次试图发动主动时，获得无视防御并追加 220% 猛攻 */
  private fireAllyActiveAttemptStrike(actor: Unit) {
    const allies = this.units.filter(x => x.alive && x.side === actor.side)
    const best = allies.reduce((a, b) => (statOf(b, 'atk') > statOf(a, 'atk') ? b : a), allies[0])
    for (const owner of allies) {
      if (!owner.alive) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          allyActiveAttemptStrike?: { targetPick?: string; output?: EngineEffect[] }
        }).allyActiveAttemptStrike
        if (!cfg?.output?.length) continue
        if (cfg.targetPick === 'highest_attack_ally' && best !== actor) continue
        const key = `${owner.uid}:${sk.id}:${this.round}`
        if (this.allyStrikeUsed.has(key)) continue
        this.allyStrikeUsed.add(key)
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        const prevOwner = this.curSkillOwner
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.curSkillOwner = owner
        this.say('M092', [((owner.name)), ((sk.name)), ((actor.name))], undefined, 1)
        this.output(actor, [actor], cfg.output, sk.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
        this.curSkillOwner = prevOwner
      }
    }
  }

  /** 兵者诡道：每 N 次试图发动主动/追击后随机触发一种 */
  private bumpAttemptEvery(u: Unit) {
    for (const sk of u.skills) {
      const cfg = (sk as { attemptEvery?: { every?: number; output?: EngineEffect[] } }).attemptEvery
      if (!cfg?.output?.length) continue
      const every = Math.max(1, num(cfg.every, 3))
      const key = `${u.uid}:${sk.id}`
      const n = (this.attemptCounts.get(key) ?? 0) + 1
      if (n < every) { this.attemptCounts.set(key, n); continue }
      this.attemptCounts.set(key, 0)
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = sk.name
      this.curSkillObj = sk
      this.say('M093', [((u.name)), ((sk.name)), ((every))])
      this.output(u, [u], cfg.output, sk.type)
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
  }

  /** 恃强淬锋：每回合开始/造成攻击伤害时叠物理增伤（最多 12 层） */
  private bumpSelfPhysBoost(u: Unit, at: 'round' | 'damage') {
    for (const sk of u.skills) {
      const cfg = (sk as {
        selfPhysBoost?: {
          perStack?: number; growthRate?: number; maxStacks?: number
          onRoundStart?: boolean; onDealPhysical?: boolean
        }
      }).selfPhysBoost
      if (!cfg || !u.alive) continue
      if (at === 'round' && cfg.onRoundStart !== true) continue
      if (at === 'damage' && cfg.onDealPhysical !== true) continue
      const per = num(cfg.perStack, 0.034)
      const growth = num(cfg.growthRate, 0) / 100
      const val = per + growth * (statOf(u, 'atk') - 80)
      const prevS = this.curSkill
      const prevO = this.curSkillObj
      this.curSkill = sk.name
      this.curSkillObj = sk
      this.applyStatus(u, u, {
        type: 'damage_boost', rate: val, damageType: 'physical', duration: 999,
        direction: 'caused', stack: true, stacks: 1, maxStacks: num(cfg.maxStacks, 12),
      } as EngineStatus, sk.type)
      this.curSkill = prevS
      this.curSkillObj = prevO
    }
  }

  /** 我军士气提升时触发（佐命晋武） */
  private fireMoraleRaise(tgt: Unit) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== tgt.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { onMoraleRaise?: { output?: EngineEffect[] } }).onMoraleRaise
        if (!cfg?.output?.length) continue
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.output(owner, [owner], cfg.output, sk.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
      }
    }
  }

  /** 敌军每回合首次受到持续伤害（衔命建功这类） */
  private fireOnDotReceived(tgt: Unit, owner: Unit) {
    if (!owner.alive) return
    for (const sk of owner.skills) {
      const cfg = (sk as { onDotReceived?: { rate?: number; output?: EngineEffect[] } }).onDotReceived
      if (!cfg?.output?.length) continue
      const key = `dot:${owner.uid}:${sk.name}:${this.round}`
      if (this.lifestealShared.has(key)) continue
      this.lifestealShared.set(key, 1)
      const ch = num(cfg.rate, 0.5)
      const prevS = this.curSkill
      const prevT = this.curType
      this.curSkill = sk.name
      this.curType = sk.type
      this.emit({ type: 'effect_chance', unitName: owner.name, skill: sk.name, chance: Math.round(ch * 100) } satisfies EffectChanceEvent, undefined, 1)
      if (this.rng() <= ch) this.output(owner, [tgt], cfg.output, sk.type)
      else this.emit({ type: 'effect_none', unitName: owner.name, skill: sk.name } satisfies EffectNoneEvent, undefined, 1)
      this.curSkill = prevS
      this.curType = prevT
    }
  }

  /** 衔命建功：第 3 回合起，敌军陷入持续伤害时立即额外引发一次 */
  private fireExtraTickOnDotApply(caster: Unit, tgt: Unit, dot: Buff) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side === tgt.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { extraTickOnDotApply?: { startRound?: number } }).extraTickOnDotApply
        if (!cfg) continue
        if (this.round < num(cfg.startRound, 1)) continue
        const prevS = this.curSkill
        this.curSkill = sk.name
        this.say('M094', [((owner.name)), ((sk.name)), ((cn(dot.type)))], undefined, 1)
        this.flatDotHit(tgt, dot.amount, caster.name, prevS)
        this.curSkill = prevS
      }
    }
  }

  /** 单次受伤的增减伤之和达到阈值时触发（避锐治气这类） */
  private fireMagnitude(tgt: Unit, totalMod: number) {
    for (const tr of this.magnitudeTriggers) {
      if (!tr.allies.has(tgt.uid) || !tgt.alive) continue
      const mark = tgt.buffs.find(b => b.type === 'birui_mark' && b.srcUid === tr.casterUid)
      if (!mark) continue
      if (totalMod < tr.threshold / 100) continue
      const times = Math.floor(totalMod / (tr.threshold / 100))
      for (let i = 0; i < times; i++) {
        if (!tgt.alive) break
        this.tryMagnitudeTrigger(tr, tgt)
      }
    }
  }

  /** 避锐治气类触发：先播报几率，再判定；失败写「没有触发」 */
  private tryMagnitudeTrigger(
    tr: { casterUid: number; skillName: string; output: EngineEffect[]; retain?: boolean; chance: number },
    tgt: Unit,
  ) {
    if (!tgt.alive) return
    const owner = this.units.find(u => u.uid === tr.casterUid)
    if (owner) this.say('M023', [((tgt.name)), ((owner.name)), ((tr.skillName)), ((Math.round(tr.chance * 100)))])
    if (tr.chance < 1 && this.rng() > tr.chance) {
      if (owner) this.say('M195', [((owner.name)), ((tr.skillName))])
      return
    }
    this.runMagnitudeTrigger(tr, tgt)
  }

  private runMagnitudeTrigger(tr: { casterUid: number; skillName: string; output: EngineEffect[]; retain?: boolean }, tgt: Unit) {
    const owner = this.units.find(x => x.uid === tr.casterUid)
    if (!owner) return
    if (!owner.alive && !tr.retain) return
    const prevS = this.curSkill
    const prevT = this.curType
    this.curSkill = tr.skillName
    this.curType = 'command'
    this.say('M095', [((owner.name)), ((tr.skillName)), ((tgt.name))], undefined, 1)
    this.output(owner, [tgt], tr.output, 'command')
    this.curSkill = prevS
    this.curType = prevT
  }

  /** 施法方拥有、且锁定受击目标的 onHurt（攻其不备这类） */
  private fireLockedHurt(tgt: Unit, kind?: string) {
    for (const owner of this.units) {
      if (!owner.alive) continue
      for (const sk of owner.skills) {
        const b = (sk as { onHurt?: { victim?: string; damageKind?: string; maxStacks?: number; output?: EngineEffect[] } }).onHurt
        if (!b || Array.isArray(b) || b.victim !== 'locked' || !b.output) continue
        const set = this.lockedVictims.get(`${owner.uid}:${sk.id}`)
        if (!set?.has(tgt.uid)) continue
        if (b.damageKind && b.damageKind !== kind) continue
        if (b.maxStacks) {
          const cur = tgt.buffs
            .filter(x => isTakenType(x.type) && x.srcSkill === sk.name)
            .reduce((a, x) => a + (x.layers ?? 1), 0)
          if (cur >= b.maxStacks) continue
        }
        const prev = this.curSkill
        const prevType = this.curType
        this.curSkill = sk.name
        this.curType = sk.type
        this.output(owner, [tgt], b.output, sk.type)
        this.curSkill = prev
        this.curType = prevType
      }
    }
  }

  /** 受击后按 1/N 衰减对应类型的减伤 */
  private decayOnHit(tgt: Unit, kind: string) {
    for (const b of tgt.buffs) {
      if (b.kind !== 'buff' || b.type !== 'damage_reduce' || !b.decay) continue
      if (b.dmgType && b.dmgType !== kind) continue
      const step = (b.decayBase ?? b.amount) / b.decay
      b.amount = Math.max(0, b.amount - step)
      if (b.amount <= 0.001) b.remaining = 0
    }
  }

  /** 受到伤害后触发（反击 / 回血 / 计数） */
  private fireHurt(src: Unit, tgt: Unit, kind?: string) {
    if (this.depth > 3 || this.react > 1) return
    this.depth++
    this.react++
    try {
      for (const sk of tgt.skills) {
        const patches = SKILL_PATCHES[sk.id]?.onHurt
        if (patches) {
          for (const pb of patches) {
            if (pb.when === 'sourceTaunted' && !src.buffs.some(x => x.type === 'taunt')) continue
            if (pb.maxDistance !== undefined && Math.abs(src.pos - tgt.pos) > pb.maxDistance) continue
            if (this.rng() > pb.rate) continue
            const prevS = this.curSkill
            this.curSkill = sk.name
            const t2 = pb.applyTo === 'source' ? [src] : [tgt]
            this.output(tgt, t2, pb.output, sk.type)
            this.curSkill = prevS
          }
        }
        const b = sk.onHurt
        const payload = b?.output ?? (sk as EngineSkill).output
        if (!b || !payload) continue
        // victim:'locked' 的效果只对施法时锁定的目标生效，由 fireLockedHurt 处理；
        // 不能在「自己挨打」时把效果打到自己身上
        if ((b as { victim?: string }).victim === 'locked') continue
        const cfgB = b as {
          damageKind?: string; onlyIfSourceTauntsVictim?: boolean
          rateAttackScaled?: boolean; rateGrowthRate?: number
        }
        if (cfgB.damageKind && cfgB.damageKind !== kind) continue
        if (cfgB.onlyIfSourceTauntsVictim && !src.buffs.some(x => x.type === 'taunt' && x.srcUid === tgt.uid)) continue
        const onr = (b as { oncePerRound?: boolean }).oncePerRound
        const onrKey = `hurt:${tgt.uid}:${sk.id}:${this.round}`
        if (onr && this.hurtOnceFired.has(onrKey)) continue
        if (onr) this.hurtOnceFired.add(onrKey)
        const prev = this.curSkill
        this.curSkill = sk.name
        let baseRate = num(b.rate, 1)
        if (cfgB.rateAttackScaled) baseRate = this.grown(baseRate, num(cfgB.rateGrowthRate, 0), statOf(tgt, 'atk'))
        const rate = this.chanceWithMorale(tgt, Math.min(1, Math.max(0, baseRate)))
        const key = `${tgt.uid}:${sk.id}`
        const first = b.firstGuaranteed === true && !this.firedOnce.has(key)
        if (rate < 1) this.say('M096', [((tgt.name)), ((sk.name)), ((roundPct(rate)))])
        if (!first && this.rng() > rate) {
          this.say('M097', [((tgt.name)), ((sk.name))], undefined, 1)
          this.curSkill = prev
          continue
        }
        if (first) this.firedOnce.add(key)
        const times = first ? 2 : 1          // 首次必定触发，且额外触发一次
        // applyTo：source=攻击者；skill_targets=按战法自身目标（盲侯奋勇这类反击群体）
        const targets = b.applyTo === 'source'
          ? [src]
          : b.applyTo === 'skill_targets'
            ? this.targetsFor(tgt, sk)
            : [tgt]
        if (b.applyTo === 'skill_targets') {
          const prevS2 = this.curSkill
          this.curSkill = sk.name
          const before2 = this.cur ? this.cur.lines.length : 0
          this.output(tgt, targets, payload, sk.type)
          this.curSkill = prevS2
          if ((this.cur ? this.cur.lines.length : 0) > before2) {
            this.cur?.lines.splice(before2, 0, { text: `【${tgt.name}】的【${sk.name}】触发反击`, indent: this.indentBase })
          }
          continue
        }
        const before = this.cur ? this.cur.lines.length : 0
        const prevIndent = this.indentBase
        this.indentBase = prevIndent + 1
        try {
          for (let i = 0; i < times; i++) this.output(tgt, targets, payload, sk.type)
        } finally {
          this.indentBase = prevIndent
          this.curSkill = prev
        }
        if ((this.cur ? this.cur.lines.length : 0) > before) {
          this.cur?.lines.splice(before, 0, {
            text: `【${tgt.name}】执行来自【${tgt.name}】的【${sk.name}】效果！`,
            indent: prevIndent,
          })
        }
        if (!tgt.alive) break
      }
      if (tgt.alive) this.fireLockedHurt(tgt, kind)
    } finally {
      this.depth--
      this.react--
    }
  }

  /** 友军行动触发的指挥（谋谟帷幄这类）；includeSelf 用于「自身及友军」类 */
  private fireAlly(actor: Unit, trigger: string, includeSelf = false) {
    for (const u of this.units) {
      if (!u.alive || u.side !== actor.side) continue
      if (u === actor && !includeSelf) continue
      for (const sk of u.skills) {
        if (sk.roundTrigger !== trigger) continue
        if (this.rng() > (sk.triggerRate ?? 1)) continue
        this.castSkill(u, sk)
        // 谋谟帷幄：本次发动者兵力低于阈值时，额外追发一段（独立 60%）
        this.castExtraByTroopRatio(u, actor, sk)
      }
    }
  }

  /** 审时定计：友军被施加指定负面时按几率抵御，成功则整条状态不生效 */
  private tryDebuffResist(tgt: Unit, type: string): boolean {
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== tgt.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { debuffResist?: { rate?: number; statuses?: string[] } }).debuffResist
        if (!cfg?.statuses?.includes(type)) continue
        const ch = num(cfg.rate, 0.5)
        if (ch < 1) this.say('M098', [((owner.name)), ((sk.name)), ((Math.round(ch * 100)))], undefined, 1)
        if (this.rng() > ch) continue
        this.say('M099', [((owner.name)), ((sk.name)), ((tgt.name)), ((cn(type)))])
        return true
      }
    }
    return false
  }

  /** 是否为「特殊负面效果」（控制、持续伤害、易伤、降属性、围困等） */
  private isSpecialDebuff(type: string, amount: number): boolean {
    if (CONTROL.has(type) || DOT.has(type)) return true
    if (isTakenType(type) || type === 'siege' || type === 'block_heal') return true
    if (type.endsWith('_buff') && amount < 0) return true
    return false
  }

  /** 审时定计：敌军被施加特殊负面效果前，50% 使其本回合受伤提高并治疗友军单体 */
  private fireSpecialDebuffBefore(tgt: Unit, type: string) {
    for (const owner of this.units) {
      if (!owner.alive || owner.side === tgt.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as { specialDebuffBefore?: { rate?: number; output?: EngineEffect[] } }).specialDebuffBefore
        if (!cfg?.output?.length) continue
        const ch = num(cfg.rate, 0.5)
        this.emit({ type: 'effect_chance', unitName: owner.name, skill: sk.name, chance: Math.round(ch * 100) } satisfies EffectChanceEvent, undefined, 1)
        if (this.rng() > ch) {
          this.emit({ type: 'effect_none', unitName: owner.name, skill: sk.name } satisfies EffectNoneEvent, undefined, 2)
          continue
        }
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        const prevOwner = this.curSkillOwner
        const prevIn = this.inSpecial
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.curSkillOwner = owner
        this.inSpecial = true
        this.output(owner, [tgt], cfg.output, sk.type)
        this.inSpecial = prevIn
        this.curSkill = prevS
        this.curSkillObj = prevO
        this.curSkillOwner = prevOwner
      }
    }
  }

  /** 属性提升/下降被施加前触发（举贤决机）：按友/敌与方向分开判定 */
  private fireOnAttrChange(tgt: Unit, type: string, amount: number) {
    if (!['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff'].includes(type)) return
    const sign = amount >= 0 ? 'up' : 'down'
    for (const owner of this.units) {
      if (!owner.alive) continue
      const isAlly = owner.side === tgt.side
      for (const sk of owner.skills) {
        const raw = (sk as {
          onAttrChange?: { victim?: string; sign?: string; rate?: number; output?: EngineEffect[] }[]
        }).onAttrChange
        if (!raw?.length) continue
        for (const cfg of raw) {
          if (cfg.victim === 'ally' && !isAlly) continue
          if (cfg.victim === 'enemy' && isAlly) continue
          if (cfg.sign && cfg.sign !== sign) continue
          const ch = num(cfg.rate, 1)
          this.emit({ type: 'effect_chance', unitName: owner.name, skill: sk.name, chance: Math.round(ch * 100) } satisfies EffectChanceEvent, undefined, 1)
          if (this.rng() > ch) {
            this.emit({ type: 'effect_none', unitName: owner.name, skill: sk.name } satisfies EffectNoneEvent, undefined, 2)
            continue
          }
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          const prevOwner = this.curSkillOwner
          this.curSkill = sk.name
          this.curSkillObj = sk
          this.curSkillOwner = owner
          this.output(owner, [tgt], cfg.output ?? [], sk.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
          this.curSkillOwner = prevOwner
        }
      }
    }
  }

  /** 河内世泽：每组随机抽一个子战法，距离 4、跳过准备 */
  private fireChainSkillPickGroups(caster: Unit, skill: EngineSkill) {
    const groups = (skill as { chainSkillPickGroups?: { skillIds?: string[] }[] }).chainSkillPickGroups
    if (!groups?.length || this.chaining > 0) return
    this.chaining++
    try {
      for (const g of groups) {
        const ids = g.skillIds ?? []
        if (!ids.length) continue
        const id = ids[Math.floor(this.rng() * ids.length)]
        const sub = engineSkill(id)
        if (!sub) continue
        const cloned = { ...sub, prepare: false, range: 4, triggerRate: 1 } as EngineSkill
        this.castSkill(caster, cloned)
      }
    } finally {
      this.chaining--
    }
  }

  /** 连环计：按目标条件依次发动子战法 */
  private fireChainSkills(caster: Unit, skill: EngineSkill, targets: Unit[]) {
    const arr = (skill as {
      chainSkills?: {
        skillId?: string; targetMode?: string
        requireTargetStrategyBelowSelf?: boolean; requireTargetStatus?: string
      }[]
    }).chainSkills
    if (!arr?.length || this.chaining > 0) return
    const first = targets.find(t => t.alive)
    if (!first) return
    this.chaining++
    try {
      for (const c of arr) {
        if (!c.skillId) continue
        if (c.requireTargetStrategyBelowSelf && !(statOf(first, 'strategy') < statOf(caster, 'strategy'))) continue
        if (c.requireTargetStatus && !first.buffs.some(b => b.type === c.requireTargetStatus)) continue
        const sub = engineSkill(c.skillId)
        if (!sub) continue
        const cloned = {
          ...sub, prepare: false, triggerRate: 1,
          targetMode: c.targetMode ?? sub.targetMode,
        } as EngineSkill
        this.castSkill(caster, cloned, c.skillId === 'famou' ? first : undefined)
      }
    } finally {
      this.chaining--
    }
  }

  /** 奇门遁甲：从除自己外的敌我全体主动战法中随机复制一个 */
  private fireCopyRandomActive(caster: Unit, skill: EngineSkill) {
    if ((skill as { copyRandomActive?: boolean }).copyRandomActive !== true || this.copying > 0) return
    const pool: EngineSkill[] = []
    for (const u of this.units) {
      if (u === caster) continue
      for (const s of u.skills) if (s.type === 'active') pool.push(s)
    }
    if (!pool.length) return
    const sub = pool[Math.floor(this.rng() * pool.length)]
    const cloned = { ...sub, prepare: false, triggerRate: 1 } as EngineSkill
    this.copying++
    try {
      this.say('M100', [((caster.name)), ((skill.name)), ((sub.name))], undefined, 1)
      this.castSkill(caster, cloned)
    } finally {
      this.copying--
    }
  }

  /** 大营发动主动/追击后，按 dapingCastBuff 给指定站位友军施加状态（勠力同心） */
  private fireDapingCast(caster: Unit, skill: EngineSkill) {
    if (skill.type !== 'active' && skill.type !== 'pursuit') return
    for (const owner of this.units) {
      if (!owner.alive || owner.side !== caster.side) continue
      for (const sk of owner.skills) {
        const cfg = (sk as {
          dapingCastBuff?: { actorPositions?: string[]; targetPositions?: string[]; status?: EngineStatus | EngineStatus[] }
        }).dapingCastBuff
        if (!cfg?.status) continue
        if (cfg.actorPositions?.length && !cfg.actorPositions.includes(posName(caster.pos))) continue
        const targets = this.units.filter(x => x.alive && x.side === caster.side
          && (!cfg.targetPositions?.length || cfg.targetPositions.includes(posName(x.pos))))
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        this.curSkill = sk.name
        this.curSkillObj = sk
        for (const t of targets) {
          for (const st of (Array.isArray(cfg.status) ? cfg.status : [cfg.status])) {
            this.applyStatus(owner, t, st, sk.type)
          }
        }
        this.curSkill = prevS
        this.curSkillObj = prevO
      }
    }
  }

  /** 额外段：发动者兵力低于 extraByTroopRatio.cond.below 时追加一次 */
  private castExtraByTroopRatio(owner: Unit, actor: Unit, sk: EngineSkill) {
    const cfg = (sk as { extraByTroopRatio?: { cond?: { below?: number }; output?: EngineEffect[] } }).extraByTroopRatio
    const below = num(cfg?.cond?.below, 0)
    if (!below || !cfg?.output?.length) return
    if ((actor.hp / actor.maxHp) * 100 >= below) return
    if (!this.units.some(x => x.alive && x.side !== owner.side)) return
    const prevS = this.curSkill
    const prevT = this.curType
    const prevO = this.curSkillObj
    const prevOwner = this.curSkillOwner
    const prevId = this.curSkillId
    this.curSkill = sk.name
    this.curType = sk.type
    this.curSkillObj = sk
    this.curSkillOwner = owner
    this.curSkillId = sk.id
    this.say('M101', [((actor.name)), ((below)), ((sk.name))])
    this.output(owner, this.targetsFor(owner, sk), cfg.output, sk.type)
    this.curSkill = prevS
    this.curType = prevT
    this.curSkillObj = prevO
    this.curSkillOwner = prevOwner
    this.curSkillId = prevId
  }

  /** 按 targetPick 选一个目标 */
  private pickBy(u: Unit, pick: string, name?: string, fallback?: Unit[]): Unit | null {
    const allies = this.units.filter(x => x.alive && x.side === u.side)
    const foes = this.units.filter(x => x.alive && x.side !== u.side)
    const inRange = (list: Unit[], r: number) => list.filter(x => Math.abs(x.pos - u.pos) <= r)
    const minBy = (list: Unit[], f: (x: Unit) => number) =>
      list.length ? list.reduce((a, b) => (f(b) < f(a) ? b : a)) : null
    const maxBy = (list: Unit[], f: (x: Unit) => number) =>
      list.length ? list.reduce((a, b) => (f(b) > f(a) ? b : a)) : null

    switch (pick) {
      case 'lowest_troops_ally': return minBy(allies, x => x.hp)
      case 'highest_attack_ally': return maxBy(allies, x => statOf(x, 'atk'))
      case 'highest_defense_ally': return maxBy(allies, x => statOf(x, 'def'))
      case 'highest_strategy_ally': return maxBy(allies, x => statOf(x, 'strategy'))
      case 'lowest_attack_enemy': return minBy(foes, x => statOf(x, 'atk'))
      case 'highest_attack_enemy': return maxBy(foes, x => statOf(x, 'atk'))
      case 'lowest_defense_enemy': return minBy(foes, x => statOf(x, 'def'))
      case 'lowest_strategy_enemy': return minBy(foes, x => statOf(x, 'strategy'))
      case 'lowest_troops_in_range': return minBy(inRange(foes, rangeOf(u)), x => x.hp)
      case 'lowest_defense_in_range': return minBy(inRange(foes, rangeOf(u)), x => statOf(x, 'def'))
      case 'lowest_strategy_in_range': return minBy(inRange(foes, rangeOf(u)), x => statOf(x, 'strategy'))
      case 'lowest_defense': return minBy(fallback ?? foes, x => statOf(x, 'def'))
      case 'highest_attack': return maxBy(fallback ?? foes, x => statOf(x, 'atk'))
      case 'ally_named': return allies.find(x => x.name === name) ?? null
      default: return null
    }
  }

  /** 队伍构成条件（形兵/合纵/美人计/疏数等） */
  private teamConditionOk(caster: Unit, skill: EngineSkill): boolean {
    const s = skill as {
      teamTroopDistinct?: boolean; teamFactionDistinct?: boolean
      teamGenderFilter?: string; teamAttackRangeDistinct?: boolean
      teamTroopFilter?: string[]
    }
    if (!s.teamTroopDistinct && !s.teamFactionDistinct && !s.teamGenderFilter
      && !s.teamAttackRangeDistinct && !s.teamTroopFilter) return true
    const allies = this.units.filter(x => x.alive && x.side === caster.side)
    if (s.teamTroopDistinct && new Set(allies.map(x => x.troop)).size !== allies.length) return false
    if (s.teamFactionDistinct && new Set(allies.map(x => x.faction)).size !== allies.length) return false
    if (s.teamGenderFilter === 'female' && !allies.every(x => x.female === true)) return false
    if (s.teamAttackRangeDistinct && new Set(allies.map(x => x.base.range)).size !== allies.length) return false
    if (s.teamTroopFilter?.length && !allies.every(x => s.teamTroopFilter!.includes(x.troop))) return false
    return true
  }

  /** 条件判断：未识别的条件一律放行，避免整条战法被吞掉 */
  private checkCond(u: Unit, c: Record<string, unknown>): boolean {
    if (!c) return true
    const names = c.casterNames as string[] | undefined
    if (names && !names.includes(u.name)) return false
    const factions = c.casterFactions as string[] | undefined
    if (factions && !factions.includes(u.faction)) return false
    if (typeof c.startRound === 'number' && this.round < c.startRound) return false
    if (typeof c.endRound === 'number' && this.round > c.endRound) return false
    if (typeof c.parity === 'number' && this.round % 2 !== c.parity) return false
    if (c.teamFactionSame) {
      const allies = this.units.filter(x => x.alive && x.side === u.side)
      if (!allies.every(x => x.faction === allies[0].faction)) return false
    }
    if (c.teamTroopSame) {
      const allies = this.units.filter(x => x.alive && x.side === u.side)
      if (!allies.every(x => x.troop === allies[0].troop)) return false
    }
    if (c.casterTreasureKinds) {
      const kinds = c.casterTreasureKinds as string[]
      const kind = u.treasure ? TREASURE_DEFS[u.treasure.tierId]?.type : undefined
      if (!kind || !kinds.includes(kind)) return false
    }
    return true
  }

  private teamTargets(u: Unit): Unit[] {
    return this.units.filter(x => x.alive && x.side === u.side)
  }

  /** 回合开始类效果 */
  private settleSeal() {
    if (this.round < 2) return   // 第二回合起结算
    for (const u of this.units) {
      if (!u.alive) continue
      const ab = u.buffs.find(b => b.type === 'damage_absorb' && b.seal)
      if (!ab) continue
      const ratio = Math.min(1, 0.5 + 0.1 * (this.round - 2))
      const seal = this.sealDebt.get(u.uid) ?? 0
      this.say('M102', [((u.name)), ((Math.round(ratio * 100)))])
      if (seal > 0) {
        // 玉玺累积值先拆成两部分：承担部分留在玉玺，其余由携带者承受
        const absorb = Math.min(1, Math.max(0, ab.amount))
        const taken = Math.round(seal * absorb)
        const lost = Math.max(0, Math.round(seal * (1 - absorb)))
        this.say('M103', [((u.name)), ((taken)), ((taken))])
        if (lost > 0) {
          u.hp = Math.max(0, u.hp - lost)
          // 与正常伤害一致：按比例产生伤兵，供治疗类效果回收
          u.wounded = Math.min(u.wounded + lost * WOUND_RATIO, u.maxHp - u.hp)
          this.say('M104', [((u.name)), ((u.name)), ((lost)), ((Math.round(u.hp)))])
          if (u.hp <= 0) this.die(u)
          else this.triggerHealOnHit(u)
        } else {
          this.say('M105', [((u.name)), ((u.name)), ((u.hp))])
        }
        // 玉玺更新为承担部分，继续累计
        this.sealDebt.set(u.uid, taken)
      }
    }
  }

  private roundStart() {
    this.treasureRoundStart()
    this.firstActiveDone.clear()
    this.comboKeys.clear()
    this.comboFired.clear()
    this.allyStrikeUsed.clear()
    this.fireSettleFirst()
    for (const u of this.units) {
      for (const sk of u.skills) {
        const rd = (sk as { rangeDecayPerRound?: { perRound?: number; min?: number } }).rangeDecayPerRound
        if (rd) {
          const per = num(rd.perRound, 1)
          const min = num(rd.min, 1)
          u.rangePenalty = Math.min(Math.max(0, u.base.range - min), Math.max(0, (this.round - 1) * per))
        }
      }
      this.bumpSelfPhysBoost(u, 'round')
    }
    this.fireEnemyDamageThreshold()
    this.fireImperialDecree()
    this.fireDelayedRoundOutputs()
    this.settleSeal()
    const byPos = this.units.filter(u => u.alive).sort((a, b) => a.pos - b.pos)
    for (const u of byPos) {
      if (!u.alive) continue
      for (const sk of u.skills) {
        const shiftTurn = SKILL_PATCHES[sk.id]?.timingShift === 'turn'
        // 延迟结算：第 N 回合才生效
        const delayed = sk.delayedOutput as { atRound?: number; output?: EngineEffect[] } | undefined
        if (delayed?.output && this.round === delayed.atRound && !SKILL_PATCHES[sk.id]?.skipDelayed) {
          const prev = this.curSkill
          this.curSkill = sk.name
          const at = this.cur ? this.cur.lines.length : 0
          this.output(u, this.targetsFor(u, sk), delayed.output!, sk.type)
          this.curSkill = prev
          if ((this.cur ? this.cur.lines.length : 0) > at) {{
            this.cur?.lines.splice(at, 0, { text: `【${u.name}】的【${sk.name}】延迟效果生效。`, indent: this.indentBase })
          }}
        }
        const dss = sk.delayedOutputs as { atRound?: number; output?: EngineEffect[] }[] | undefined
        if (dss) for (const d of dss) {
          if (!d.output || this.round !== d.atRound) continue
          const prev = this.curSkill
          this.curSkill = sk.name
          const at = this.cur ? this.cur.lines.length : 0
          this.output(u, this.targetsFor(u, sk), d.output!, sk.type)
          this.curSkill = prev
          if ((this.cur ? this.cur.lines.length : 0) > at) {{
            this.cur?.lines.splice(at, 0, { text: `【${u.name}】的【${sk.name}】延迟效果生效。`, indent: this.indentBase })
          }}
        }
        if (shiftTurn) continue
        const rr = (sk as { roundRepeat?: { startRound?: number; endRound?: number; rate?: number | number[] } }).roundRepeat
        const rrIndep = (rr as { independentRolls?: boolean } | undefined)?.independentRolls === true
        if (rr && !(sk.type === 'command' && ((sk.targetSide ?? 'enemy') === 'enemy' || rrIndep))) {
          const from = rr.startRound ?? 1
          const to = rr.endRound ?? MAX_ROUND
          const inc = num((rr as { rateIncrementPerRound?: number }).rateIncrementPerRound, 0)
          const baseRate = num(rr.rate, 1) + inc * Math.max(0, this.round - (rr.startRound ?? 1))
          if (this.round >= from && this.round <= to && this.rng() <= this.effChance(u, baseRate)) {
            const at = this.cur ? this.cur.lines.length : 0
            const prevS = this.curSkill
            this.curSkill = sk.name
            this.output(u, this.targetsFor(u, sk), sk.output ?? [], sk.type)
            this.curSkill = prevS
          }
        }
        const rp = SKILL_PATCHES[sk.id]?.roundStart
        if (rp) {
          const from = rp.from ?? 1
          const to = rp.to ?? MAX_ROUND
          if (this.round >= from && this.round <= to) {
            const at = this.cur ? this.cur.lines.length : 0
            const prevS = this.curSkill
            this.curSkill = sk.name
            this.output(u, this.targetsFor(u, sk), rp.output, sk.type)
            this.curSkill = prevS
          }
        }
        if (!shiftTurn && sk.type === 'passive' && sk.timing === 'round_start') this.castSkill(u, sk)
        if (shiftTurn || SKILL_PATCHES[sk.id]?.suppressRoundStart) continue
        const b: EngineBlock | undefined = sk.roundStartRepeat ?? sk.roundStartChance
        if (!b?.output) continue
        if (b.startRound && this.round < b.startRound) continue
        if (b.endRound && this.round > b.endRound) continue
        const roundsArr = (b as { rounds?: number[] }).rounds
        if (Array.isArray(roundsArr) && !roundsArr.includes(this.round)) continue
        if ((b as { oddRounds?: boolean }).oddRounds && this.round % 2 === 0) continue
        if ((b as { evenRounds?: boolean }).evenRounds && this.round % 2 === 1) continue
        const prevS = this.curSkill
        this.curSkill = sk.name
        this.output(u, this.targetsFor(u, sk), b.output, sk.type)
        this.curSkill = prevS
      }
    }
  }

  /** 受到恢复后：兴仁兵种特性 / 赏顺伐逆这类「治疗时」战法 */
  private onHealed(tgt: Unit, healer?: Unit) {
    if ((tgt.troopTraits ?? []).includes('兴仁')) {
      const n = tgt.buffs.filter(b => b.type === 'damage_reduce' && b.srcSkill === '兴仁').length
      if (n < 3) {
        tgt.buffs.push({
          type: 'damage_reduce', srcName: tgt.name, srcSkill: '兴仁', srcUid: tgt.uid, kind: 'buff',
          amount: 0.06, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0,
        })
        this.say('M106', [((tgt.name)), ((n + 1))])
      }
    }
    if (!healer?.alive || this.inOnHeal) return
    this.inOnHeal = true
    try {
      for (const sk of healer.skills) {
        const oh = (sk as {
          onHeal?: { rate?: number; applyTo?: string; output?: EngineEffect[] }
        }).onHeal
        if (!oh?.output?.length) continue
        const ch = num(oh.rate, 1)
        if (ch < 1) this.say('M107', [((healer.name)), ((sk.name)), ((Math.round(ch * 100)))], undefined, 1)
        if (this.rng() > ch) continue
        const targets = oh.applyTo === 'allies' ? this.teamTargets(healer) : [tgt]
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        const prevOwner = this.curSkillOwner
        this.curSkill = sk.name
        this.curSkillObj = sk
        this.curSkillOwner = healer
        this.say('M108', [((healer.name)), ((sk.name))])
        this.output(healer, targets, oh.output, sk.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
        this.curSkillOwner = prevOwner
      }
    } finally {
      this.inOnHeal = false
    }
  }

  /** 直接恢复固定兵力（攻心/急救这类） */
  healFlat(tgt: Unit, amountIn: number, owner?: Unit, skillId?: string, skillName?: string): number {
    if (!tgt.alive) return 0
    if (tgt.buffs.some(b => b.type === 'block_heal' || b.type === 'siege')) return 0
    const boost = tgt.buffs.reduce((a, b) => a + (b.type === 'heal_boost' ? b.amount : 0), 0)
    const out = (owner ?? tgt).buffs.reduce((a, b) => a + (b.type === 'heal_out' ? b.amount : 0), 0)
    const amount = Math.min(Math.round(amountIn * (1 + boost) * (1 + out)), Math.floor(Math.min(tgt.wounded, tgt.maxHp - tgt.hp)))
    if (amount <= 0) return 0
    tgt.hp += amount
    tgt.wounded = Math.max(0, tgt.wounded - amount)
    if (owner && skillId && skillName) this.statOfSkill(owner, skillId, skillName).heal += amount
    this.onHealed(tgt, owner)
    if (owner) this.treasureAfterHeal(owner, tgt)
    return amount
  }

  heal(src: Unit, tgt: Unit, ratePct: number) {
    if (!tgt.alive) return
    if (this.damageScale !== 1) ratePct *= this.damageScale
    if (tgt.buffs.some(b => b.type === 'block_heal' || b.type === 'siege')) return
    // 治疗公式用「施法者」的当前兵力
    const unit = Math.round((300 * src.hp) / (3500 + src.hp))
    const boost = tgt.buffs.reduce((a, b) => a + (b.type === 'heal_boost' ? b.amount : 0), 0)
    const out = src.buffs.reduce((a, b) => a + (b.type === 'heal_out' ? b.amount : 0), 0)
    const raw = Math.floor(((unit * ratePct) / 100) * (1 + boost) * (1 + out))
    const amount = Math.min(raw, Math.floor(tgt.wounded), Math.floor(tgt.maxHp - tgt.hp))
    if (amount <= 0) return
    tgt.hp = Math.min(tgt.maxHp, tgt.hp + amount)
    tgt.wounded = Math.max(0, tgt.wounded - amount)
    this.emit({
      type: 'heal', fromName: src.name, toName: tgt.name, skill: this.curSkill,
      amount, hpAfter: tgt.hp, source: 'skill',
    } satisfies HealEvent)
    this.onHealed(tgt, src)
    this.treasureAfterHeal(src, tgt)
    if (this.curSkill.startsWith('宝物·')) {
      const us = this.stats.get(src.uid)
      if (us) us.treasureHeal += amount
    } else if (this.curSkillObj) {
      const owner = this.curSkillOwner ?? src
      this.statOfSkill(owner, this.curSkillObj.id, this.curSkillObj.name).heal += amount
    }
  }

  /* ---------------- 状态 ---------------- */

  /** 按层数重算计数器效果；返回本次新增的 buff，便于打消耗标记 */
  private refreshCounter(u: Unit, skillName: string, c: { key: string; effect: (n: number) => EngineEffect[]; persist?: boolean }, n: number) {
    const eff = c.effect(n)
    const kinds = new Set<string>()
    for (const e of eff) {
      const st = (e as { status?: { type?: string } }).status
      if (st?.type) kinds.add(st.type)
    }
    if (kinds.size) u.buffs = u.buffs.filter(x => !(x.srcSkill === skillName && kinds.has(x.type)))
    if (!eff.length) return
    const prevS = this.curSkill
    this.curSkill = skillName
    this.output(u, [u], eff, 'passive')
    this.curSkill = prevS
    // 消耗型：该战法产出的状态都标记为一次性
    if (!c.persist) for (const x of u.buffs) if (x.srcSkill === skillName) x.consume = true
  }

  /** 消耗一层（用在消耗型计数器上） */
  private consumeCounter(u: Unit) {
    const names = new Set(u.buffs.filter(x => x.consume).map(x => x.srcSkill))
    for (const sk of u.skills) {
      if (!names.has(sk.name)) continue
      for (const c of this.counterList(sk.id)) {
        if (c.persist || c.resetOn) continue
        const key = `${u.uid}:${c.key}`
        const cur = this.counters.get(key) ?? 0
        if (!cur) continue
        this.counters.set(key, cur - 1)
        u.buffs = u.buffs.filter(x => !x.consume)
        this.refreshCounter(u, sk.name, c, cur - 1)
      }
    }
  }

  /** 计数器：按事件增减层数，并按新层数重算效果 */
  private counterList(skillId: string) {
    const c = SKILL_PATCHES[skillId]?.counter
    if (!c) return []
    return Array.isArray(c) ? c : [c]
  }

  private bumpCounter(u: Unit, skillId: string, skillName: string, dir: 'dealDamage' | 'takeDamage' | 'active' | 'pursuit' | 'basicAttack' | 'allyActive' | 'activeAttempt') {
    for (const c of this.counterList(skillId)) this.bumpOne(u, skillName, c, dir)
  }

  private resetCounter(u: Unit, dir: 'dealDamage' | 'takeDamage' | 'activeDamage') {
    for (const sk of u.skills) {
      for (const c of this.counterList(sk.id)) {
        if (c.resetOn !== dir) continue
        const key = `${u.uid}:${c.key}`
        if (!(this.counters.get(key) ?? 0)) continue
        this.counters.set(key, 0)
        u.buffs = u.buffs.filter(x => x.srcSkill !== sk.name)
        this.refreshCounter(u, sk.name, c, 0)
      }
    }
  }

  private bumpOne(u: Unit, skillName: string, c: CounterCfg, dir: 'dealDamage' | 'takeDamage' | 'active' | 'pursuit' | 'basicAttack' | 'allyActive' | 'activeAttempt') {
    const delta = c.bump[dir] ?? 0
    if (!delta) return
    const key = `${u.uid}:${c.key}`
    const n = Math.max(0, Math.min(c.max, (this.counters.get(key) ?? 0) + delta))
    this.counters.set(key, n)

    if (dir === 'takeDamage' && c.onTake) {
      const ev = c.onTake(n)
      if (ev.length) {
        const prevS = this.curSkill
        this.curSkill = skillName
        try { this.output(u, [u], ev, 'passive') } finally { this.curSkill = prevS }
      }
    }

    this.refreshCounter(u, skillName, c, n)
  }

  /** 三类事件成功后触发（三军夺帅这类） */
  private fireEvent(u: Unit, ev: 'basicAttack' | 'active' | 'pursuit') {
    if (this.depth > 3) return
    for (const sk of u.skills) {
      const pe = SKILL_PATCHES[sk.id]?.onEvent
      if (!pe || !pe.events.includes(ev) || !pe.branches.length) continue
      if (this.triggeringSkill === sk.id) continue
      const br = pe.branches[Math.floor(this.rng() * pe.branches.length)]
      const prevS = this.curSkill
      const prevTrig = this.triggeringSkill
      this.curSkill = sk.name
      this.triggeringSkill = sk.id
      this.depth++
      try { this.output(u, this.candidates(u, 5, false), br, sk.type) } finally { this.depth--; this.triggeringSkill = prevTrig; this.curSkill = prevS }
    }
  }

  /** 友军发生某事件时，给其余友军的计数器加层 */
  private bumpAllyEvent(actor: Unit, dir: 'allyActive') {
    for (const x of this.units) {
      if (!x.alive || x.side !== actor.side || x === actor) continue
      for (const sk of x.skills) this.bumpCounter(x, sk.id, sk.name, dir)
    }
  }

  /** 追加效果的条件判定 */
  private awakeOk(u: Unit, rule: { sameSide?: 'faction' | 'troop'; hero?: string; faction?: string }): boolean {
    if (rule.hero && !u.name.includes(rule.hero)) return false
    if (rule.faction && u.faction !== rule.faction) return false
    if (rule.sameSide) {
      const mates = this.units.filter(x => x.side === u.side)
      const key = rule.sameSide === 'faction' ? 'faction' : 'troop'
      const first = (mates[0] as unknown as Record<string, string>)[key]
      if (!mates.every(x => (x as unknown as Record<string, string>)[key] === first)) return false
    }
    return true
  }

  /** 狙击标记：按几率锁定指定站位的敌军，命中后消耗 */
  private takeSnipe(u: Unit): Unit | null {
    const mark = u.buffs.find(b => b.type === 'snipe_mark')
    if (!mark) return null
    if (this.rng() > mark.amount) return null
    u.buffs = u.buffs.filter(b => b !== mark)
    const pos = mark.markPos ?? '大营'
    const t = this.units.find(x => x.alive && x.side !== u.side && posName(x.pos) === pos)
    if (t) this.say('M110', [((u.name)), ((t.name))], undefined, 1)
    return t ?? null
  }

  /** 叠加属性（持节镇西这类），同一战法同一类型只保留一份递增 */
  private stackAttr(u: Unit, skillName: string, type: string, per: number, max: number) {
    const old = u.buffs.find(b => b.type === type && b.srcSkill === skillName)
    if (old) {
      if ((old.layers ?? 1) >= max) { old.amount = per * max; old.remaining = 1; return }
      old.layers = (old.layers ?? 1) + 1
      old.amount = per * old.layers
      old.remaining = 1
      this.say('M111', [((u.name)), ((cn(type))), ((per)), ((old.layers))], undefined, 1)
      return
    }
    u.buffs.push({
      type, srcName: u.name, srcSkill: skillName, kind: 'buff', srcUid: u.uid,
      amount: per, remaining: 1, srcType: 'command', srcStrategy: 0, srcHp: 0, layers: 1, maxStacks: max,
    })
    this.say('M112', [((u.name)), ((cn(type))), ((per))], undefined, 1)
  }

  private statOfSkill(u: Unit, skillId: string, skillName: string): SkillStat {
    const us = this.stats.get(u.uid)
    if (!us) return { skillId, name: skillName, casts: 0, damage: 0, heal: 0 }
    let st = us.skills.find(x => x.skillId === skillId)
    if (!st) {
      st = { skillId, name: skillName, casts: 0, damage: 0, heal: 0 }
      us.skills.push(st)
    }
    return st
  }

  getStats(): BattleStats {
    return { units: [...this.stats.values()], cross: [...this.cross.values()] }
  }

  /** 统一结果句式：【武将】的【效果】使… */
  private withSrc(src: Unit, line: string): string {
    return `【${src.name}】的【${this.curSkill}】使${line}`
  }

  /** 受击回血（皇裔流离这类）：固定治疗量，几率随生效次数提升 */
  private triggerHealOnHit(u: Unit) {
      if (u.alive) {
        const hh = u.buffs.find(b => b.type === 'heal_on_hit')
        if (hh) {
          const ownerForChance = this.units.find(x => x.uid === hh.srcUid)
          const ch = this.chanceWithMorale(ownerForChance ?? u, hh.chance ?? 0.5)
          this.say('M113', [((u.name)), ((hh.srcSkill)), ((Math.round(ch * 100)))])
          if (this.rng() <= ch) {
            const ownerUnit = this.units.find(x => x.uid === hh.srcUid)
            const healed = this.healFlat(u, hh.amount, ownerUnit, hh.srcSkillId ?? hh.srcSkill, hh.srcSkill)
            this.emit({
              type: 'heal', fromName: u.name, toName: u.name, skill: hh.srcSkill,
              amount: healed, hpAfter: Math.round(u.hp), source: 'trait',
            } satisfies HealEvent)
            // 次数按「该战法」全队累计
            const key = `${hh.srcUid}:${hh.srcSkill}`
            hh.hits = (hh.hits ?? 0) + 1
            this.healOnHitHits.set(key, (this.healOnHitHits.get(key) ?? 0) + 1)
            const total = this.healOnHitHits.get(key) ?? 0
            if (total % Math.max(1, hh.every ?? 3) === 0) {
              for (const u2 of this.units) {
                for (const b2 of u2.buffs) {
                  if (b2.type === 'heal_on_hit' && b2.srcSkill === hh.srcSkill && b2.srcUid === hh.srcUid) {
                    b2.chance = Math.min(1, (b2.chance ?? 0.5) + (hh.inc ?? 0.05))
                  }
                }
              }
              this.say('M115', [((hh.srcSkill)), ((Math.round((hh.inc ?? 0.05) * 100)))])
            }
          } else {
            this.say('M116', [((u.name)), ((hh.srcSkill))])
          }
        }
      }


  }

  /** 造成伤害后，按战法配置给伤害来源叠加/施加状态 */
  private applyDealStack(src: Unit, kind: 'physical' | 'strategy') {
    for (const owner of this.units) {
      for (const sk of owner.skills) {
        const cfg = (sk as { allyDealStack?: unknown }).allyDealStack
        if (!cfg) continue
        const entries = (Array.isArray(cfg) ? cfg : [cfg]) as { damageType?: string; rate?: number; status?: Record<string, unknown> }[]
        for (const e of entries) {
          const st = e.status
          if (!st || st.type !== 'damage_boost') continue
          if (e.damageType && e.damageType !== kind) continue
          const rate = num(st.rate, 0)
          const sameSide = owner.side === src.side
          if (rate >= 0 && !sameSide) continue      // 增益只给友军
          if (rate < 0 && sameSide) continue        // 减益只给敌军
          if (e.rate !== undefined && this.rng() > num(e.rate, 1)) continue
          const dmgType = typeof st.damageType === 'string' ? st.damageType : undefined
          const max = num(st.maxStacks, 5)
          const old = src.buffs.find(b => b.type === 'damage_boost' && b.srcSkill === sk.name && b.dmgType === dmgType)
          if (old) {
            if ((old.layers ?? 1) >= max) continue
            old.amount += rate
            old.layers = (old.layers ?? 1) + 1
            this.say('M117', [((src.name)), ((attName(kind))), ((rate >= 0 ? '提高' : '降低')), ((Math.abs(Math.round(rate * 100)))), ((old.layers))], undefined, 1)
          } else {
            src.buffs.push({
              type: 'damage_boost', srcName: owner.name, srcSkill: sk.name, kind: 'buff', srcUid: owner.uid,
              amount: rate, remaining: 999, srcType: 'command', srcStrategy: 0, srcHp: 0,
              dmgType, layers: 1, maxStacks: max,
            })
            this.say('M118', [((src.name)), ((attName(kind))), ((rate >= 0 ? '提高' : '降低')), ((Math.abs(Math.round(rate * 100))))], undefined, 1)
          }
        }
      }
    }
  }

  /** 生效几率 = 基础 + 所有 effect_chance 加成（无上限叠加，封顶 100%） */
  private effChance(u: Unit, base: number): number {
    const bonus = u.buffs.reduce((a, b) => a + (b.type === 'effect_chance' ? b.amount : 0), 0)
    return Math.max(0, Math.min(1, base + bonus))
  }

  /** 战法里有独立几率判定时，先播报一次生效几率 */
  private noteChance(caster: Unit, skillName: string, effects: EngineEffect[] | undefined) {
    const withChance = (effects ?? []).find(e => e.chance !== undefined)
    if (!withChance) return
    this.say('M119', [((caster.name)), ((skillName)), ((roundPct(num(withChance.chance, 1))))], undefined, -1)
  }

  /** 动态发动率：未生效则+1，生效后清零 */
  private markRateResult(u: Unit, sk: EngineSkill, success: boolean) {
    const d = (sk as unknown as { dynamicTriggerRate?: { increment?: number } }).dynamicTriggerRate
    if (!d?.increment) return
    const key = `${u.uid}:${sk.id}`
    this.rateFails.set(key, success ? 0 : (this.rateFails.get(key) ?? 0) + 1)
  }

  /** 生效几率 = 基础几率 × 士气增幅（上限 1） */
  private chanceWithMorale(u: Unit, base: number): number {
    return Math.max(0, Math.min(1, base * moraleRateMul(u.morale ?? 100)))
  }

  /** 发动率 = 基础发动率 × 士气增幅 + 所有 trigger_boost 加成 */
  private castRate(u: Unit, base: number, sk?: EngineSkill): number {
    const a = moraleRateMul(u.morale ?? 100)
    let r = base * a
    const anySk = sk as unknown as {
      id?: string
      dynamicTriggerRate?: { base?: number; increment?: number }
      roundRampingChance?: { base?: number; increment?: number }
      triggerRateDecayPerCast?: number
      chanceBoostPerDamage?: { increment?: number; maxStacks?: number }
    } | undefined
    const rounds = Math.max(0, this.round - 1)
    // 每回合变化：基础值随回合按增量变化（不受士气以外的修正影响）
    if (anySk?.dynamicTriggerRate) {
      const d = anySk.dynamicTriggerRate
      const fails = this.rateFails.get(`${u.uid}:${anySk.id ?? ''}`) ?? 0
      r = (d.base ?? base) * a + (d.increment ?? 0) * fails
    }
    // 每回合递增
    if (anySk?.roundRampingChance) {
      const d = anySk.roundRampingChance
      r = (d.base ?? base) * a + (d.increment ?? 0) * rounds
    }
    // 发动后递减
    if (anySk?.triggerRateDecayPerCast) {
      const used = this.skillCasts.get(`${u.uid}:${anySk.id ?? ''}`) ?? 0
      r -= anySk.triggerRateDecayPerCast * used
    }
    // 造成伤害后提升
    if (anySk?.chanceBoostPerDamage) {
      const cb = anySk.chanceBoostPerDamage
      const stacks = Math.min(cb.maxStacks ?? 99, this.damageDealt.get(u.uid) ?? 0)
      r += (cb.increment ?? 0) * stacks
    }
    const hx = this.treasureItem(u, '虎啸')
    if (hx && sk?.type === 'pursuit') {
      const boost = u.buffs.filter(b => b.type === 'damage_boost' && (!b.dmgType || b.dmgType === 'physical'))
        .reduce((a, b) => a + b.amount, 0)
      r += Math.floor(boost / 0.3) * (hx.value / 100)
    }
    for (const b of u.buffs) {
      if (b.type !== 'trigger_boost') continue
      if (b.mainSkillOnly && sk !== u.skills[0]) continue
      if (b.preparedOnly && !sk?.prepare) continue
      if (b.skillTypes && sk && !b.skillTypes.includes(sk.type)) continue
      if (b.skillIds && (!sk || !b.skillIds.includes(sk.id))) continue
      r += b.amount
    }
    return Math.max(0, Math.min(1, r))
  }

  /** 按标记选成长属性；未标注按 fallback 推断 */
  private scalingStat(caster: Unit, o: any, fallback: 'atk' | 'def' | 'strategy' | 'speed'): number {
    if (o.attackScaled) return statOf(caster, 'atk')
    if (o.strategyScaled) return statOf(caster, 'strategy')
    if (o.defenseScaled) return statOf(caster, 'def')
    if (o.speedScaled) return statOf(caster, 'speed')
    return -1   // 未标注：不套用成长率，按固定值
  }

  /** 及锋而试：每发动一次，伤害率提高 damageRatePerCast */
  private ratePerCastBonus(): number {
    const sk = this.curSkillObj
    const owner = this.curSkillOwner
    if (!sk || !owner) return 0
    const per = num((sk as { damageRatePerCast?: number }).damageRatePerCast, 0)
    if (!per) return 0
    const n = this.skillCasts.get(`${owner.uid}:${sk.id}`) ?? 0
    return per * n
  }

  /** 效果 = 初始值 + 成长率 × (对应属性 − 80) */
  private grown(base: number, growth: number, value: number): number {
    if (!growth || value < 0) return base
    return base + growth * (value - 80)
  }

  /** 伤害率区间：[80,160] 这类数组按区间随机，其余取 num（数组末值） */
  private rollRate(v: unknown, d = 100): number {
    if (Array.isArray(v) && v.length >= 2 && v.every(x => typeof x === 'number')) {
      const lo = Math.min(...(v as number[]))
      const hi = Math.max(...(v as number[]))
      return lo + this.rng() * (hi - lo)
    }
    return num(v, d)
  }

  /** 把状态翻译成带具体数值的句子 */
  private describe(name: string, type: string, amount: number, dmgType?: string, skillTypes?: string[]): string[] {
    const dir = (v: number) => (v >= 0 ? '提高' : '降低')
    const pct = Math.round(amount * 100)
    const kinds = dmgType ? [dmgType] : ['physical', 'strategy']
    const kn = (k: string) => (k === 'physical' ? '攻击' : '策略')
    switch (type) {
      case 'damage_reduce': return kinds.map(k => Math.abs(amount) >= 9
        ? `【${name}】受到的${kn(k)}伤害大幅${amount >= 0 ? '降低' : '提高'}`
        : amount >= 0
          ? `【${name}】受到的${kn(k)}伤害降低${pct}%`
          : `【${name}】受到的${kn(k)}伤害提高${Math.abs(pct)}%`)
      case 'dot_taken_ignite':
      case 'dot_taken_panic':
      case 'dot_taken_burning':
      case 'dot_taken_sorcery':
      case 'dot_taken_unrest': {
        const dotName = cn(DOT_TAKEN[type])
        return [`【${name}】受到${dotName}伤害${amount >= 0 ? '提高' : '降低'}${pct}%`]
      }
      case 'damage_taken_physical':
        return [`【${name}】受到的攻击伤害${amount >= 0 ? '提高' : '降低'}${pct}%`]
      case 'damage_taken_strategy':
        return [`【${name}】受到的策略伤害${amount >= 0 ? '提高' : '降低'}${pct}%`]
      case 'damage_taken_up': {
        if (!dmgType) return [`【${name}】受到的所有伤害${amount >= 0 ? '提高' : '降低'}${pct}%`]
        return kinds.map(k => `【${name}】受到的${kn(k)}伤害${amount >= 0 ? '提高' : '降低'}${pct}%`)
      }
      case 'damage_boost': {
        if (!dmgType) {
          const byAll = skillTypes?.includes('active') ? '主动战法' : skillTypes?.includes('pursuit') ? '追击战法' : ''
          return [`【${name}】${byAll}造成的所有伤害${amount >= 0 ? '提高' : '降低'}${Math.abs(pct)}%`]
        }
        const by = skillTypes?.includes('active') ? '主动战法' : skillTypes?.includes('pursuit') ? '追击战法' : ''
        return kinds.map(k => Math.abs(amount) >= 9
          ? `【${name}】${by}造成的${kn(k)}伤害大幅${amount >= 0 ? '提高' : '降低'}`
          : `【${name}】${by}造成的${kn(k)}伤害${amount >= 0 ? '提高' : '降低'}${Math.abs(pct)}%`)
      }
      case 'attack_buff': return [`【${name}】的攻击属性${dir(amount)}${Math.abs(Math.round(amount))}`]
      case 'defense_buff': return [`【${name}】的防御属性${dir(amount)}${Math.abs(Math.round(amount))}`]
      case 'strategy_buff': return [`【${name}】的谋略属性${dir(amount)}${Math.abs(Math.round(amount))}`]
      case 'speed_buff': return [`【${name}】的速度属性${dir(amount)}${Math.abs(Math.round(amount))}`]
      case 'trigger_boost': return [`【${name}】的战法发动率${amount >= 0 ? '提高' : '降低'}${Math.abs(Math.round(amount * 100))}%`]
      case 'effect_chance': return [`【${name}】的【${this.curSkill}】生效几率提高${Math.round(amount * 100)}%`]
      case 'rest': return [`【${name}】获得休整效果（每回合恢复${Math.round(amount)}%）`]
      case 'first_aid': return [`【${name}】获得持续型急救效果（每回合恢复${Math.round(amount)}%）`]
      case 'range_buff': return [`【${name}】的攻击距离${amount >= 0 ? '提高' : '降低'}${Math.abs(Math.round(amount))}`]
      case 'skill_range_buff': return [`【${name}】的战法有效距离${amount >= 0 ? '提高' : '降低'}${Math.abs(Math.round(amount))}`]
      case 'evasion': return [`【${name}】进入规避状态`]
      case 'combo': return [`【${name}】获得连击效果`]
      case 'split': return [`【${name}】获得分兵效果`]
      case 'cover': return [`【${name}】获得援护效果`]
      default: return [`【${name}】获得【${cn(type)}】效果`]
    }
  }

  private applyStatus(caster: Unit, tgt: Unit, st: EngineStatus, srcType: SkillKind) {
    const chance = st.chance === undefined ? 1 : num(st.chance, 1)
    if (chance < 1) this.say('M120', [((tgt.name)), ((caster.name)), ((this.curSkill)), ((roundPct(chance)))])
    if (this.rng() > chance) {
      if (chance < 1) this.say('M121', [((caster.name)), ((this.curSkill)), ((tgt.name))], undefined, 1)
      return
    }
    let type = String(st.type)
    // direction: taken = 受到伤害提高，换算成目标身上的易伤
    if (type === 'damage_boost' && st.direction === 'taken') {
      const dt0 = (st as { dotTypes?: string[] }).dotTypes
      if (dt0?.length === 1) {
        const key = Object.keys(DOT_TAKEN).find(k => DOT_TAKEN[k] === dt0[0])
        type = key ?? 'damage_taken_physical'
      } else if (st.damageType === 'physical') type = 'damage_taken_physical'
      else if (st.damageType === 'strategy') type = 'damage_taken_strategy'
      else {
        // 未指定伤害类型：拆成「受到攻击伤害增加」+「受到策略伤害增加」两条
        const prevS = this.curSkill
        const base = { ...st, direction: 'taken' as const, stack: st.stack !== false }
        this.applyStatus(caster, tgt, { ...base, damageType: 'physical' } as EngineStatus, srcType)
        this.curSkill = prevS
        this.applyStatus(caster, tgt, { ...base, damageType: 'strategy' } as EngineStatus, srcType)
        this.curSkill = prevS
        return
      }
    }
    let duration = Array.isArray(st.duration) ? Math.max(...st.duration) : (st.duration ?? 1)
    let baseVal = num(st.amount ?? st.rate, 0)
    // 百分比类状态的 rate 可能写成百分数（-999 表示大幅降低），统一成小数
    if ((['damage_boost', 'damage_reduce'].includes(type) || isTakenType(type)) && Math.abs(baseVal) >= 10) {
      baseVal = baseVal / 100
    }
    // 状态里的百分比是小数（0.3），成长率却常以「百分点」记（0.15/点），需要换算
    const growthRaw = num(st.growthRate, 0)
    const growth = Math.abs(baseVal) <= 1 && Math.abs(growthRaw) >= 0.01 ? growthRaw / 100 : growthRaw
    const fb = type === 'attack_buff' ? 'atk'
      : type === 'defense_buff' ? 'def'
        : type === 'speed_buff' ? 'speed'
          : type === 'damage_reduce' ? 'def'
            : 'strategy'
    // 负向数值（降低伤害这类）成长率也应为负向，避免高属性时符号翻正
    const growthSigned = baseVal < 0 ? -Math.abs(growth) : growth
    const amount = this.grown(baseVal, growthSigned, this.scalingStat(caster, st, fb))
    const dmgType = st.damageType as string | undefined
    const stack = st.stack === true || typeof st.stacks === 'number'
    const stackStep = typeof st.stacks === 'number' ? Math.max(1, num(st.stacks, 1)) : 1
    const maxStacks = typeof st.maxStacks === 'number' ? st.maxStacks : undefined

    // 审时定计：友军被施加指定负面时 50% 抵御；敌军被施加特殊负面时先触发一次
    if (!this.inSpecial && !type.startsWith('self_')) {
      // 自残式控制是武将自己施加的，不触发「敌/友军被施加负面」类反应
      if (this.tryDebuffResist(tgt, type)) return
      if (this.isSpecialDebuff(type, amount)) this.fireSpecialDebuffBefore(tgt, type)
    }

    if (CONTROL.has(type)) duration += this.treasureControlBonus(caster, type)
    if ((type === 'confusion' || type === 'rampage') && tgt.treasureItems?.some(x => x.name === '坚毅' && this.round <= x.value)) {
      this.say('M122', [((tgt.name)), ((cn(type)))], undefined, 1)
      return
    }

    // 洞察：免疫混乱、暴走、犹豫、怯战、挑衅（不看优先级，直接拦截）
    const INSIGHT_IMMUNE = new Set(['confusion', 'rampage', 'hesitation', 'cowardice', 'taunt'])
    if (INSIGHT_IMMUNE.has(type) && !type.startsWith('self_') && tgt.buffs.some(b => b.type === 'insight')) {
      this.say('M123', [((tgt.name)), ((cn(type)))], undefined, 1)
      return
    }

    // 无视指挥：指挥级的增益/减益都不吃（按来源类型判定，迟发的指挥状态也拦）
    if (((this.curType as string) === 'command' || srcType === 'command')
      && tgt.buffs.some(b => b.type === 'command_immune')) {
      this.say('M124', [((tgt.name)), ((this.curSkill))], undefined, 1)
      return
    }

    // 免疫围困：不可回复兵力无法施加
    if (type === 'siege' && tgt.buffs.some(b => b.type === 'siege_immune')) {
      this.say('M125', [((tgt.name))], undefined, 1)
      return
    }

    // 免疫怯战：只免疫怯战
    if (type === 'cowardice' && tgt.buffs.some(b => b.type === 'cowardice_immune')) {
      this.say('M126', [((tgt.name))], undefined, 1)
      return
    }

    // 士气增减：直接改数值（0~200）
    if (type === 'morale_boost') {
      const before = tgt.morale ?? 100
      const add = Math.round(num(st.amount, 0))
      tgt.morale = Math.max(0, Math.min(200, before + add))
      this.say('M127', [((tgt.name)), ((add >= 0 ? '提升' : '下降')), ((Math.abs(add))), ((tgt.morale))], undefined, 1)
      if (add > 0) this.fireMoraleRaise(tgt)
      return
    }

    if (CONTROL.has(type)) {
      if (tgt.buffs.some(b => b.kind === 'control' && b.type === type)) return
      if (caster.side !== tgt.side && this.tryInstanceGuard(tgt, 'control')) return
      this.appliedStatuses.push(cn(type))
      tgt.buffs.push({
        type, srcName: caster.name, srcSkill: this.curSkill, kind: 'control', clock: this.inTurn ? 'turn' : 'round', srcUid: caster.uid,
        amount: 0, remaining: duration, srcType, srcStrategy: 0, srcHp: 0,
      })
      this.emit({
        type: 'status_apply', fromName: caster.name, skill: this.curSkill,
        toName: tgt.name, status: cn(type),
      } satisfies StatusApplyEvent)
      const zw = this.treasureItem(caster, '阵舞')
      if (zw && caster.female && this.curSkillObj?.id === caster.skills[0]?.id) {
        for (const tp of ['damage_taken_physical', 'damage_taken_strategy']) {
          tgt.buffs.push({
            type: tp, srcName: caster.name, srcSkill: '宝物·阵舞', kind: 'buff',
            srcUid: caster.uid, amount: zw.value / 100, remaining: duration,
            srcType: 'passive', srcStrategy: 0, srcHp: 0, treasure: true,
          })
        }
        this.say('M128', [((tgt.name)), ((pctNum(zw.value)))], undefined, 1)
      }
      // 控制扩散：携带者施加控制时，额外对一个目标生效
      if (caster.buffs.some(b => b.type === 'control_spread') && this.spreading === 0 &&
        ['confusion', 'hesitation', 'rampage', 'cowardice'].includes(type)) {
        const others = this.units.filter(u => u.alive && u.side === tgt.side && u !== tgt &&
          !u.buffs.some(b => b.kind === 'control' && b.type === type))
        if (others.length) {
          const extra = others[Math.floor(this.rng() * others.length)]
          extra.buffs.push({
            type, srcName: caster.name, srcSkill: this.curSkill, kind: 'control',
            clock: this.inTurn ? 'turn' : 'round', amount: 0, remaining: duration,
            srcType, srcStrategy: 0, srcHp: 0,
          })
          this.say('M008', [((extra.name)), ((cn(type))), ((this.curSkill))], undefined, 1)
        }
      }
      return
    }

    if (DOT.has(type)) {
      const old = tgt.buffs.find(b => b.kind === 'dot' && b.type === type && b.srcSkill === this.curSkill)
      const det = (st as { detonate?: { rate?: number; growthRate?: number; duration?: number; adjacent?: boolean; moraleDrop?: number } }).detonate
      // 引发：已存在同名持续伤害时，先结算剩余回合，再挂新的分支状态
      if (old && det) {
        const times = Math.max(1, old.remaining)
        const snapSrc = { ...tgt, hp: old.srcHp, base: { ...tgt.base, strategy: old.srcStrategy } } as Unit
        this.say('M129', [((caster.name)), ((this.curSkill)), ((cn(type))), ((times))], undefined, 1)
        tgt.buffs = tgt.buffs.filter(x => x !== old)
        for (let i = 0; i < times; i++) {
          if (!tgt.alive) break
          this.flatDotHit(tgt, old.amount, old.srcName ?? '', old.srcSkill ?? '')
        }
        const rate = this.grown(num(det.rate, 100), num(det.growthRate), statOf(caster, 'strategy'))
        const dur = Math.max(1, num(det.duration, 1))
        const targets = [tgt]
        if (det.adjacent) {
          for (const u of this.units) {
            if (!u.alive || u === tgt || u.side !== tgt.side) continue
            if (Math.abs(u.pos - tgt.pos) <= 1) targets.push(u)
          }
        }
        for (const t of targets) {
          if (!t.alive) continue
          const dotKind2: 'physical' | 'strategy' = type === 'unrest' ? 'physical' : 'strategy'
          const per = this.estimateDotDamage(caster, t, rate, dotKind2)
          t.buffs.push({
            type, srcName: caster.name, srcSkill: this.curSkill, kind: 'dot',
            clock: this.inTurn ? 'turn' : 'round', srcUid: caster.uid,
            amount: per, remaining: dur, srcType, flatDot: true, srcStrategy: statOf(caster, 'strategy'), srcHp: caster.hp,
          })
          {
            const dt0 = this.modDetail(caster, t, this.lastDotKind)
            const dt = dt0.up.length || dt0.down.length ? dt0 : undefined
            const dn = attName(this.lastDotKind)
            if (Math.abs(this.lastDotMod) > 0.001) {
              this.emit({
                type: 'damage_modifier', unitName: caster.name, kindLabel: dn,
                direction: this.lastDotMod > 0 ? 'up' : 'down', totalPct: Math.abs(Math.round(this.lastDotMod * 100)),
              } satisfies DamageModifierEvent, dt, 1)
            } else {
              this.say('M010', [((caster.name)), ((dn))], dt, 1)
            }
          }
          this.emit({
            type: 'status_apply', fromName: caster.name, skill: this.curSkill,
            toName: t.name, status: cn(type), rounds: dur,
          } satisfies StatusApplyEvent, undefined, 1)
          if (det.moraleDrop) {
            const before = t.morale ?? 100
            t.morale = Math.max(0, before - num(det.moraleDrop, 0))
            this.say('M131', [((t.name)), ((before - t.morale)), ((t.morale))], undefined, 1)
          }
        }
        return
      }
      // 持续伤害在施加时就完成伤害计算，之后按这个数值结算
      const dotKind: 'physical' | 'strategy' = type === 'unrest' ? 'physical' : 'strategy'
      const perTick = this.estimateDotDamage(caster, tgt, amount, dotKind)
      const b: Buff = {
        type, srcName: caster.name, srcSkill: this.curSkill, kind: 'dot', clock: this.inTurn ? 'turn' : 'round', srcUid: caster.uid,
        amount: perTick, remaining: duration, srcType, flatDot: true,
        srcStrategy: statOf(caster, 'strategy'), srcHp: caster.hp,
        clearBuffsOnTick: (st as { clearBuffsOnTick?: boolean }).clearBuffsOnTick === true,
      }
      if (old) {
        if (amount <= old.amount) { this.say('M132', [((tgt.name)), ((cn(type)))]); return }
        Object.assign(old, b)
      } else tgt.buffs.push(b)
      {
        const dt0 = this.modDetail(caster, tgt, this.lastDotKind)
        const dt = dt0.up.length || dt0.down.length ? dt0 : undefined
        const dn = attName(this.lastDotKind)
        if (Math.abs(this.lastDotMod) > 0.001) {
          this.emit({
            type: 'damage_modifier', unitName: caster.name, kindLabel: dn,
            direction: this.lastDotMod > 0 ? 'up' : 'down', totalPct: Math.abs(Math.round(this.lastDotMod * 100)),
          } satisfies DamageModifierEvent, dt, 1)
        } else {
          this.say('M010', [((caster.name)), ((dn))], dt, 1)
        }
      }
      this.emit({
        type: 'status_apply', fromName: caster.name, skill: this.curSkill,
        toName: tgt.name, status: cn(type),
      } satisfies StatusApplyEvent)
      this.fireExtraTickOnDotApply(caster, tgt, b)
      // 控制扩散：携带者施加控制时，额外对一个目标生效
      if (caster.buffs.some(b => b.type === 'control_spread') && this.spreading === 0 &&
        ['confusion', 'hesitation', 'rampage', 'cowardice'].includes(type)) {
        const others = this.units.filter(u => u.alive && u.side === tgt.side && u !== tgt &&
          !u.buffs.some(b => b.kind === 'control' && b.type === type))
        if (others.length) {
          const extra = others[Math.floor(this.rng() * others.length)]
          extra.buffs.push({
            type, srcName: caster.name, srcSkill: this.curSkill, kind: 'control',
            clock: this.inTurn ? 'turn' : 'round', amount: 0, remaining: duration,
            srcType, srcStrategy: 0, srcHp: 0,
          })
          this.say('M008', [((extra.name)), ((cn(type))), ((this.curSkill))], undefined, 1)
        }
      }
      return
    }

    // 其余：规避 / 连击 / 分兵 / 增减伤 / 属性 …
    // 状态匹配：同类型 + 伤害类型不冲突（未指定视为通用）
    // 优先匹配「同一个战法」的状态（叠层/刷新），避免被别的来源抢先匹配
    const sameSkillBuff = tgt.buffs.find(b =>
      b.kind === 'buff' && b.type === type && b.srcSkill === this.curSkill
      && (!b.dmgType || !dmgType || b.dmgType === dmgType))
    let match = sameSkillBuff ?? tgt.buffs.find(b =>
      b.kind === 'buff'
      && !b.treasure
      && b.type === type
      && (!b.dmgType || !dmgType || b.dmgType === dmgType))
    if (match) {
      const scope = conflictScope(type)
      // 「相同战法类型不叠加」：优先拿相同战法类型的同类状态来比较
      if (scope === 'typeOnly' && match.srcType !== srcType) {
        const sameType = tgt.buffs.find(b => b.kind === 'buff' && !b.treasure && b.type === type && b.srcType === srcType
          && (!b.dmgType || !dmgType || b.dmgType === dmgType))
        if (sameType) match = sameType
      }
      // 同一战法再次施加：叠层 / 刷新
      if (match.srcSkill === this.curSkill) {
        if (stack) {
          const cap = maxStacks ?? 99
          const cur = match.layers ?? 1
          if (cur >= cap) {
            this.say('M133', [((tgt.name)), ((this.curSkill))])
            return
          }
          const add = Math.min(stackStep, cap - cur)
          match.layers = cur + add
          match.amount += (amount || 0) * add
          match.remaining = Math.max(match.remaining, duration)
          for (const line of this.describe(tgt.name, type, match.amount, dmgType, st.skillTypes as string[] | undefined)) this.note(this.withSrc(caster, line), undefined, 1)
        } else {
          match.amount = Math.max(match.amount, amount || 1)
          match.remaining = Math.max(match.remaining, duration)
          for (const line of this.describe(tgt.name, type, match.amount, dmgType)) this.note(this.withSrc(caster, line) + '（刷新）', undefined, 1)
        }
        return
      }
      // 不同战法：按冲突原则处理
      if (scope === 'unique') {
        this.noteSkip(`【${tgt.name}】已存在【${cn(type)}】效果，【${this.curSkill}】未生效`)
        return
      }
      if (scope === 'typeOnly') {
        if (match.srcType === srcType) {
          // 同战法类型不叠加；但「增伤」与「降伤」符号相反时视为不同效果，允许并存
          const opposite = (amount || 0) * (match.amount || 0) < 0
          if (!opposite) {
            this.noteSkip(`【${tgt.name}】已存在【${cn(type)}】效果，【${this.curSkill}】未生效`)
            return
          }
        }
      } else {
        // typeMax：同战法类型取高
        if (match.srcType === srcType) {
          if ((amount || 1) <= match.amount) {
            this.noteSkip(`【${tgt.name}】已存在【${cn(type)}】效果，【${this.curSkill}】未生效`)
            return
          }
          match.amount = amount || 1
          match.remaining = duration
          for (const line of this.describe(tgt.name, type, match.amount, dmgType)) this.note(this.withSrc(caster, line) + '（覆盖）', undefined, 1)
          return
        }
      }
    }

    // 属性提升/下降施加前（举贤决机这类）
    if (['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff'].includes(type) && amount !== 0) {
      this.fireOnAttrChange(tgt, type, amount)
    }
    this.appliedStatuses.push(cn(type))
    tgt.buffs.push({
      type, srcName: caster.name, srcSkill: this.curSkill, kind: 'buff', srcUid: caster.uid,
      amount: amount || 1, remaining: duration, srcType, srcStrategy: 0, srcHp: 0,
      dmgType, stack, maxStacks,
      layers: typeof st.stacks === 'number' ? Math.max(1, num(st.stacks, 1)) : undefined,
      skillIds: Array.isArray(st.skillIds) ? (st.skillIds as string[]) : undefined,
      recastRate: type === 'repeat_strategy'
        ? num((this.curSkillObj as { repeatStrategy?: { recastRate?: number } } | null)?.repeatStrategy?.recastRate, 1)
        : undefined,
      ignoreStrategyPct: type === 'repeat_strategy'
        ? num((this.curSkillObj as { repeatStrategy?: { ignoreStrategyPct?: number } } | null)?.repeatStrategy?.ignoreStrategyPct, 0)
        : undefined,
      decay: typeof st.decayFifths === 'number' ? st.decayFifths : undefined,
      decayBase: amount || 1,
      hitChance: st.hitChance === undefined ? 1 : num(st.hitChance, 1),
      charges: st.charges === undefined ? undefined : num(st.charges, 1),
      damageKind: typeof st.damageKind === 'string' ? st.damageKind : undefined,
      seal: st.seal === true,
      turns: st.turns === undefined ? undefined : num(st.turns, 1),
      mainSkillOnly: st.mainSkillOnly === true,
      attackOnly: st.attackOnly === true,
      percent: st.percent === true,
      perStackRate: st.perStackRate === undefined ? undefined : num(st.perStackRate, 0),
      controls: Array.isArray(st.controls) ? (st.controls as string[]) : undefined,
      steps: Array.isArray(st.steps) ? (st.steps as { low?: number; high?: number }[]) : undefined,
      skillTypes: Array.isArray(st.skillTypes) ? (st.skillTypes as string[]) : undefined,
      clock: this.inTurn ? 'turn' : 'round',
    })
    for (const line of this.describe(tgt.name, type, amount || 1, dmgType, st.skillTypes as string[] | undefined)) {
      const text = this.withSrc(caster, line)
      this.note(text, undefined, 1)
    }
  }

  private applyEffect(caster: Unit, targetsIn: Unit[], eff: EngineEffect, srcType: SkillKind) {
    // 站位限制：不满足时整段跳过
    const needPos2 = SKILL_PATCHES[this.curSkillObj?.id ?? '']?.requirePositions
    if (needPos2 && !needPos2.includes(posName(caster.pos))) return
    // 效果可以自带距离与目标模式（「4距离以内单体」这类），优先于战法自身设置
    if ((eff as { attacker?: string }).attacker !== 'recipient'
      && (eff.range !== undefined || eff.targetMode !== undefined || eff.targetSide !== undefined)) {
      const shim = {
        ...(this.curSkillObj ?? { id: '', name: this.curSkill, type: srcType, output: [] }),
        range: eff.range !== undefined ? num(eff.range, 0) : this.curSkillObj?.range,
        targetMode: (eff.targetMode as string) ?? this.curSkillObj?.targetMode,
        targetSide: (eff.targetSide as string) ?? (eff as { lockedSide?: string }).lockedSide ?? this.curSkillObj?.targetSide,
        groupCount: (eff as { groupCount?: number | number[] }).groupCount ?? (this.curSkillObj as { groupCount?: number | number[] } | null)?.groupCount,
        // 段级 excludeSelf（列营守险「一般/低落」分支只给友军）
        excludeSelf: (eff as { excludeSelf?: boolean }).excludeSelf ?? (this.curSkillObj as { excludeSelf?: boolean } | null)?.excludeSelf,
      } as EngineSkill
      let fresh = this.targetsFor(caster, shim)
      const posFilter = (eff as { positions?: string[] }).positions
      if (posFilter?.length) fresh = fresh.filter(t => posFilter.includes(posName(t.pos)))
      const pick = (eff as { targetPick?: string }).targetPick
      if (pick === 'highest_troops_enemy' && fresh.length) {
        fresh = [fresh.reduce((a, b) => (b.hp > a.hp ? b : a))]
      }
      if (fresh.length) targetsIn = fresh
    }
    this.chanceApplied = false
    if (eff.chance !== undefined && eff.kind !== 'chance_group') {
      const up = (eff as { triggerUp?: { every?: number; increment?: number } }).triggerUp
      const bonusMap = this.triggerUpBonus.get(eff as object)
      const extra = (bonusMap?.get(caster.uid) ?? 0) / 100
      const rate = Math.max(0, Math.min(1, this.effChance(caster, num(eff.chance, 1)) + extra))
      if (this.rng() > rate) {
        const name = eff.status
          ? cn(String((Array.isArray(eff.status) ? eff.status[0] : eff.status).type))
          : eff.kind === 'physical_damage' ? '攻击伤害'
            : eff.kind === 'strategy_damage' ? '策略伤害'
              : eff.kind === 'grant_cover' ? '援护'
                : eff.kind === 'heal' ? '恢复' : cn(String(eff.kind))
        this.say('M134', [((this.curSkill)), ((name))], undefined, 1 - this.hookBump)
        return
      }
      this.chanceApplied = true
      // 每生效 N 次，生效几率提升（无上限）
      const upCfg = (eff as { triggerUp?: { every?: number; increment?: number } }).triggerUp
      if (upCfg) {
        const every = num(upCfg.every, 3)
        const inc = num(upCfg.increment, 5)
        const cnt = this.triggerUpCount.get(eff as object) ?? new Map<number, number>()
        const n = (cnt.get(caster.uid) ?? 0) + 1
        cnt.set(caster.uid, n)
        this.triggerUpCount.set(eff as object, cnt)
        if (every > 0 && n % every === 0) {
          const b = this.triggerUpBonus.get(eff as object) ?? new Map<number, number>()
          b.set(caster.uid, (b.get(caster.uid) ?? 0) + inc)
          this.triggerUpBonus.set(eff as object, b)
          this.say('M135', [((caster.name)), ((this.curSkill)), ((inc))], undefined, 1)
        }
      }
    }
    let targets = targetsIn
    if (eff.target === 'self') {
      targets = [caster]
    } else if (eff.targetPick) {
      const t = this.pickBy(caster, String(eff.targetPick), eff.targetPickName as string | undefined, targetsIn)
      if (!t) return
      targets = [t]
    }
    const lockedSide = (eff as { lockedSide?: string }).lockedSide
    if (lockedSide) {
      targets = targets.filter(t => lockedSide === 'ally' ? t.side === caster.side : t.side !== caster.side)
    }
    switch (eff.kind) {
      case 'conditional': {
        const req = eff.require as Record<string, unknown> | undefined
        const unless = eff.unless as Record<string, unknown> | undefined
        if (req && !this.checkCond(caster, req)) return
        if (unless && this.checkCond(caster, unless)) return
        for (const o of (eff.outputs as EngineEffect[] | undefined) ?? []) this.applyEffect(caster, targets, o, srcType)
        break
      }
      case 'chance_group': {
        const rate = this.effChance(caster, num(eff.chance, 1))
        this.say('M136', [((caster.name)), ((this.curSkill)), ((Math.round(rate * 100)))], undefined, -1)
        if (this.rng() > rate) {
          this.emit({ type: 'effect_none', unitName: caster.name, skill: this.curSkill } satisfies EffectNoneEvent)
          return
        }
        this.say('M137', [((caster.name)), ((this.curSkill))])
        for (const o of (eff.outputs as EngineEffect[] | undefined) ?? []) this.applyEffect(caster, targets, o, srcType)
        break
      }
      case 'random_pick': {
        const opts = (eff.options as EngineEffect[][] | undefined) ?? []
        if (!opts.length) return
        const count = Math.min(opts.length, Math.max(1, num(eff.count, 1)))
        const idx = opts.map((_, i) => i)
        for (let i = 0; i < count; i++) {
          const j = i + Math.floor(this.rng() * (idx.length - i))
          const t = idx[i]; idx[i] = idx[j]; idx[j] = t
          for (const o of opts[idx[i]]) this.applyEffect(caster, targets, o, srcType)
        }
        break
      }
      case 'morale_branch': {
        // by: 'target' 按目标士气分支；'caster'（缺省）按自身
        // compareTo: 'caster' 时与自身士气比较（目标不低于自身 → high）
        // 否则与 threshold 比较，>= 为高昂（默认 100）
        const by = String((eff as { by?: string }).by ?? 'caster')
        const cmp = (eff as { compareTo?: string }).compareTo
        const threshold = num((eff as { threshold?: number }).threshold, 100)
        const pick = (morale: number): EngineEffect[] | undefined => {
          const high = cmp === 'caster' ? morale >= caster.morale : morale >= threshold
          return (high ? eff.high : eff.low) as EngineEffect[] | undefined
        }
        if (by === 'target') {
          // 每个目标单独判定，避免群体战法用同一个结果套全体
          for (const t of targets) {
            if (!t.alive) continue
            for (const o of pick(t.morale ?? 100) ?? []) this.applyEffect(caster, [t], o, srcType)
          }
        } else {
          for (const o of pick(caster.morale ?? 100) ?? []) this.applyEffect(caster, targets, o, srcType)
        }
        break
      }
      case 'physical_damage':
      case 'positional_physical_damage': {
        // 率尔方雅：由被选中的友军各自对敌军群体发动一次攻击
        if ((eff as { attacker?: string }).attacker === 'recipient') {
          const cfg = (eff as {
            recipientDamageByHigherStat?: {
              attackRate?: number; strategyRate?: number; strategyGrowthRate?: number
            }
          }).recipientDamageByHigherStat
          const enemies = this.units.filter(x => x.alive && x.side !== caster.side)
          for (const t of targets) {
            if (!t.alive || t.side !== caster.side || !enemies.length) continue
            const useStrategy = statOf(t, 'strategy') > statOf(t, 'atk')
            const base = useStrategy ? num(cfg?.strategyRate, 180) : num(cfg?.attackRate, 180)
            const rate = useStrategy
              ? base + num(cfg?.strategyGrowthRate, 0) * (statOf(t, 'strategy') - 80)
              : base
            for (const e of this.pick(enemies, 2)) this.damage(t, e, useStrategy ? 'strategy' : 'physical', rate)
          }
          break
        }
        const times = Array.isArray(eff.repeats)
          ? Math.max(1, eff.repeats[Math.floor(this.rng() * eff.repeats.length)] as number)
          : Math.max(1, num(eff.repeats, 1))
        const step = num(eff.ratePerRepeat)
        // 等比递增：第 i 次 = rate × mul^i + step×i（mul 缺省 1 时退化为原线性算法）
        const mul = num(eff.rateMulPerRepeat, 1)
        const base = this.grown(this.rollRate(eff.rate, 100) + this.ratePerCastBonus(), num(eff.growthRate), this.scalingStat(caster, eff, 'atk'))
        const ignoreCounter = (eff as { ignoresTroopCounter?: boolean }).ignoresTroopCounter === true
        const prevSuppress = this.suppressCharge
        if (times === 1 && targets.length > 1) {
          // 对全体/群体一次发动 = 一次伤害，只消耗一次
          this.suppressCharge = true
          this.consumeSrcCharges(caster, 'physical')
        }
        // 多段：每一段都重新选目标（数据注释「每次目标独立判定」）
        const mode = (eff as { targetMode?: string }).targetMode
        const grp = (eff as { groupCount?: number | number[] }).groupCount
        const range = skillRangeOf(caster, this.curSkillObj?.range)
        const segTargets = (): Unit[] => {
          if (!mode) return targets.filter(t => t.alive)
          if (mode === 'random_single') {
            const pool = this.candidates(caster, range, false)
            return pool.length ? [pool[Math.floor(this.rng() * pool.length)]] : []
          }
          const sk = { ...(this.curSkillObj ?? {}), targetMode: mode, groupCount: grp } as EngineSkill
          return this.targetsFor(caster, sk)
        }
        try {
        for (let i = 0; i < times; i++) {
          const seg = segTargets()
          if (!seg.length) break
          for (const t of seg) {
            if (!t.alive) continue
            const prevSkip = this.skipCounter
            this.skipCounter = ignoreCounter
            try { this.damage(caster, t, 'physical', base * Math.pow(mul, i) + step * i) } finally { this.skipCounter = prevSkip }
          }
        }
        } finally { this.suppressCharge = prevSuppress }
        break
      }
      case 'strategy_damage': {
        const ign = (eff as { ignoresEvasion?: boolean }).ignoresEvasion === true
        const prevIgn = this.forceIgnoreEvasion
        if (ign) this.forceIgnoreEvasion = true
        const sBase = this.grown(this.rollRate(eff.rate, 100) + this.ratePerCastBonus(), num(eff.growthRate), this.scalingStat(caster, eff, 'strategy'))
        const prevSup = this.suppressCharge
        if (targets.length > 1) {
          this.suppressCharge = true
          this.consumeSrcCharges(caster, 'strategy')
        }
        for (const t of targets) {
          this.damage(caster, t, 'strategy', sBase)
        }
        this.suppressCharge = prevSup
        this.forceIgnoreEvasion = prevIgn
        break
      }
      case 'heal':
        for (const t of targets) {
          const rate = this.grown(num(eff.rate, 100), num(eff.growthRate), this.scalingStat(caster, eff, 'strategy'))
          this.heal(caster, t, rate)
        }
        break
      case 'inflict_status': {
        const raw = eff.status
        const list = Array.isArray(raw) ? raw : raw ? [raw] : []
        const det = (eff as { detonate?: unknown }).detonate
        const oneOf = (eff as { oneOfStatus?: boolean }).oneOfStatus === true
        for (const t of targets) {
          const picked = oneOf && list.length > 1
            ? [list[Math.floor(this.rng() * list.length)]]
            : list
          for (const st of picked) {
            let use = st as EngineStatus & {
              roundRampingChance?: { base?: number; increment?: number }
              byHigherStatStatus?: Record<string, EngineStatus>
            }
            const byHigher = (eff as {
              byHigherStatStatus?: Record<string, EngineStatus>
            }).byHigherStatStatus
            const variant = byHigher
              ? (statOf(caster, 'atk') >= statOf(caster, 'strategy') ? byHigher.attack : byHigher.strategy)
              : undefined
            if (variant) use = variant as typeof use
            const ramp = (eff as { roundRampingChance?: { base?: number; increment?: number } }).roundRampingChance
              ?? (st as { roundRampingChance?: { base?: number; increment?: number } }).roundRampingChance
            if (ramp) {
              const ch = Math.max(0, Math.min(1, num(ramp.base, 1) + num(ramp.increment, 0) * (this.round - 1)))
              this.say('M138', [((caster.name)), ((this.curSkill)), ((Math.round(ch * 100)))], undefined, 1)
              if (this.rng() > ch) {
                this.emit({ type: 'effect_none', unitName: caster.name, skill: this.curSkill } satisfies EffectNoneEvent, undefined, 2)
                continue
              }
            }
            const merged = det ? { ...(use as object), detonate: det } : use
            this.applyStatus(caster, t, merged as typeof st, srcType)
          }
        }
        break
      }
      case 'remove_debuffs': {
        // 镇静：永不冲突，受到时立即结算
        const prio = CLEANSE_AS_ACTIVE.has(this.curSkillId) ? PRIO.active : PRIO[srcType]
        for (const t of targets) {
          this.say('M139', [((t.name)), ((caster.name)), ((this.curSkill))])
          const gone: string[] = []
          t.buffs = t.buffs.filter(b => {
            if (b.treasure) return true   // 宝物效果不可被移除
            if (b.type.startsWith('self_')) return true   // 自残式无法被移除
            const harmful = b.kind === 'control' || b.kind === 'dot'
            if (!harmful) return true
            if (PRIO[b.srcType] > prio) return true   // 高优先级清不掉
            if (b.type === 'hesitation' && t.buffs.some(x => x.type === 'uncleansable')) return true
            gone.push(cn(b.type))
            return false
          })
          if (gone.length === 0) this.emit({ type: 'remove_none', unitName: t.name } satisfies RemoveNoneEvent, undefined, 1)
          else this.emit({ type: 'remove_effect', unitName: t.name, removed: gone.join('、') } satisfies RemoveEffectEvent, undefined, 1)
        }
        break
      }
      case 'mark_deal_punish': {
        const rate = num((eff as { rate?: number }).rate, 165)
        for (const t of targets) {
          t.buffs.push({
            type: 'punish_mark', srcName: caster.name, srcSkill: this.curSkill, kind: 'buff',
            srcUid: caster.uid, amount: rate, remaining: 999, srcType, srcStrategy: 0, srcHp: 0, charges: 1,
          })
          this.say('M140', [((t.name)), ((Math.round(rate)))], undefined, 1)
        }
        break
      }
      case 'detonate_sorcery_marks': {
        // 立即引爆妖术剩余伤害
        for (const t of targets) {
          const dots = t.buffs.filter(b => b.type === 'sorcery')
          for (const d of dots) {
            const dmg = Math.max(1, Math.round(d.amount * Math.max(1, d.remaining)))
            t.hp = Math.max(0, t.hp - dmg)
            this.say('M141', [((t.name)), ((dmg)), ((t.hp))], undefined, 1)
            if (t.hp <= 0) this.die(t, 1)
          }
          t.buffs = t.buffs.filter(b => b.type !== 'sorcery')
        }
        break
      }
      case 'mark_position_snipe': {
        const pos = String((eff as { position?: string }).position ?? '大营')
        const ch = num((eff as { snipeChance?: number }).snipeChance, 0.4)
        for (const t of targets) {
          t.buffs = t.buffs.filter(b => b.type !== 'snipe_mark')
          t.buffs.push({
            type: 'snipe_mark', srcName: caster.name, srcSkill: this.curSkill, kind: 'buff',
            srcUid: caster.uid, amount: ch, remaining: 999, srcType, srcStrategy: 0, srcHp: 0,
            markPos: pos, charges: 1,
          })
          this.say('M142', [((t.name)), ((Math.round(ch * 100))), ((pos))], undefined, 1)
        }
        break
      }
      case 'schedule_strike': {
        const outs = (eff.output ?? eff.outputs ?? []) as EngineEffect[]
        const toSelf = eff.target === 'self' || eff.targetSide === 'self'
        const list = toSelf ? [caster] : targets
        for (const t of list) {
          this.pendingStrikes.push({
            dueUid: toSelf ? caster.uid : t.uid, casterUid: caster.uid,
            output: outs, srcType, skillName: this.curSkill, selfBound: toSelf, round: this.round,
          })
          this.say('M143', [((t.name)), ((this.curSkill))], undefined, 1)
        }
        break
      }
      case 'remove_by_source_skill_type': {
        // 按来源战法类型净化：镇静/看破的变体，不看优先级
        const want = ((eff as { skillTypes?: string[] }).skillTypes ?? []) as string[]
        const debuffsOnly = (eff as { debuffsOnly?: boolean }).debuffsOnly === true
        const BENEFIT = new Set(['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff',
          'damage_boost', 'evasion', 'combo', 'split', 'cover', 'insight', 'priority',
          'ignore_evasion', 'ignore_def', 'trigger_boost', 'heal_boost', 'effect_chance'])
        for (const t of targets) {
          const gone: string[] = []
          t.buffs = t.buffs.filter(b => {
            if (b.treasure) return true   // 宝物效果不可被移除
            if (!want.includes(b.srcType)) return true
            if (b.type.startsWith('self_')) return true
            const harmful = b.kind === 'control' || b.kind === 'dot'
            if (debuffsOnly && !harmful) return true
            if (!debuffsOnly && !harmful && !BENEFIT.has(b.type)) return true
            gone.push(cn(b.type))
            return false
          })
          if (gone.length) this.say('M144', [((t.name)), ((want.join('、'))), ((gone.join('、')))], undefined, 1)
          else this.emit({ type: 'remove_none', unitName: t.name } satisfies RemoveNoneEvent, undefined, 1)
        }
        break
      }
      case 'remove_buffs': {
        // 看破：永不冲突，受到时立即结算
        const BENEFIT = new Set(['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff',
          'damage_boost', 'evasion', 'combo', 'split', 'cover', 'insight', 'priority',
          'ignore_evasion', 'ignore_def', 'trigger_boost', 'heal_boost'])
        // 只能清除「优先级不高于自身」的增益：追击(1) 清不掉指挥/被动
        const prio = CLEANSE_AS_ACTIVE.has(this.curSkillId) ? PRIO.active : PRIO[srcType]
        for (const t of targets) {
          this.say('M145', [((t.name)), ((caster.name)), ((this.curSkill))])
          const gone: string[] = []
          t.buffs = t.buffs.filter(b => {
            if (b.treasure) return true   // 宝物效果不可被移除
            if (!BENEFIT.has(b.type)) return true
            if (PRIO[b.srcType] > prio) return true
            gone.push(cn(b.type))
            return false
          })
          if (gone.length === 0) this.emit({ type: 'remove_none', unitName: t.name } satisfies RemoveNoneEvent, undefined, 1)
          else this.emit({ type: 'remove_effect', unitName: t.name, removed: gone.join('、') } satisfies RemoveEffectEvent, undefined, 1)
        }
        break
      }
      case 'grant_damage_boost': {
        // 按效果指定的目标与持续时间施加增伤
        const dur = num(eff.duration, 1)
        for (const t of targets) {
          this.applyStatus(caster, t, {
            type: 'damage_boost',
            rate: num(eff.rate, 0) / 100,
            // 负向数值（降低受到的伤害）时，成长率也应是负向累加
            growthRate: num(eff.rate, 0) < 0 ? -Math.abs(num(eff.growthRate, 0)) : num(eff.growthRate, 0),
            strategyScaled: (eff as { strategyScaled?: boolean }).strategyScaled !== false,
            direction: (eff as { direction?: string }).direction,
            duration: dur,
            damageType: eff.damageType,
            skillTypes: eff.skillTypes,
          } as EngineStatus, srcType)
        }
        break
      }
      case 'grant_damage_boost_unused':
        this.applyStatus(caster, caster, { type: 'damage_boost', amount: num(eff.rate, 10) / 100, duration: 1, growthRate: eff.growthRate } as EngineStatus, srcType)
        break
      case 'grant_cover': {
        const dur = num(eff.duration, 3)
        this.applyStatus(caster, caster, { type: 'cover', duration: dur } as EngineStatus, srcType)
        break
      }
      case 'grant_heal_on_hit': {
        const healRate = num((eff as { healRate?: number }).healRate, 68)
        const growth = num((eff as { growthRate?: number }).growthRate, 0.6)
        const every = num((eff as { every?: number }).every, 3)
        const inc = num((eff as { increment?: number }).increment, 5) / 100
        const base = num((eff as { rate?: number }).rate, 50) / 100
        for (const t of targets) {
          // 治疗量按「携带者」自身的谋略属性计算
          const pct = healRate + growth * (statOf(t, 'strategy') - 80)
          const unit = Math.round((300 * caster.hp) / (3500 + caster.hp))
          const amount = Math.max(1, Math.floor((unit * pct) / 100))
          t.buffs.push({
            type: 'heal_on_hit', srcName: caster.name, srcSkill: this.curSkill,
            srcSkillId: this.curSkillObj?.id ?? this.curSkill, kind: 'buff',
            srcUid: caster.uid, amount, remaining: 999, srcType, srcStrategy: 0, srcHp: 0,
            chance: base, every, inc, hits: 0,
          })
          this.emit({
            type: 'status_apply', toName: t.name, skill: this.curSkill, applied: true,
          } satisfies StatusApplyEvent, undefined, 1)
        }
        break
      }
      case 'grant_first_aid':
        this.applyStatus(caster, caster, { type: 'first_aid', amount: num(eff.healRate ?? eff.rate, 50), duration: num(eff.duration, 1) } as EngineStatus, srcType)
        break
      case 'grant_evasion':
        this.applyStatus(caster, caster, { type: 'evasion', duration: 1 } as EngineStatus, srcType)
        break
      case 'combo_tag': {
        // 光武中兴：记录本回合组合标签并执行子战法
        const key = String((eff as { key?: string }).key ?? '')
        const set = this.comboKeys.get(caster.side) ?? new Set<string>()
        set.add(key)
        this.comboKeys.set(caster.side, set)
        const label = String((eff as { label?: string }).label ?? this.curSkill)
        const prevS = this.curSkill
        this.curSkill = label
        for (const o of (eff.outputs as EngineEffect[] | undefined) ?? []) this.applyEffect(caster, targets, o, srcType)
        this.curSkill = prevS
        this.checkRoundCombo(caster)
        break
      }
      default:
        break
    }
  }

  private output(caster: Unit, targets: Unit[], out: EngineEffect[], srcType: SkillKind) {
    // 结算期间锁定战法类型，避免沿用上一次的战法类型
    const prev = this.curType
    this.curType = srcType
    try {
      for (const eff of out) this.applyEffect(caster, targets, eff, srcType)
    } finally {
      this.curType = prev
    }
  }

  private targetsFor(caster: Unit, skill: EngineSkill): Unit[] {
    const tbr = (skill as { targetModeByRound?: { rounds?: number[]; mode?: string } }).targetModeByRound
    const mode = (tbr?.rounds?.includes(this.round) ? tbr.mode : undefined) ?? skill.targetMode ?? 'random_single'
    // 效果层 targetSide: 'self'（密谋定蜀的自身增伤这类）只作用于自己
    if ((skill as { targetSide?: string }).targetSide === 'self') return [caster]
    if (mode === 'self') return [caster]
    // 率尔方雅：敌我全体中随机选目标
    if ((skill as { targetPool?: string }).targetPool === 'mixed') {
      const pool = this.units.filter(x => x.alive && x !== caster)
      if (!pool.length) return []
      const c = (skill as { groupCount?: number }).groupCount
      return this.pick(pool, typeof c === 'number' && c > 0 ? c : 3)
    }
    const side = skill.targetSide ?? 'enemy'
    const range = skillRangeOf(caster, skill.range)
    const rampage = hasBuff(caster, 'rampage')
    // 我军 = 含自己；友军 = 除自己（数据用 excludeSelf 标记）
    const allyAll = this.units.filter(u => u.alive && u.side === caster.side)
    const allyInRange = allyAll.filter(u => u === caster || Math.abs(u.pos - caster.pos) <= range)
    const allyPool = (skill as { excludeSelf?: boolean }).excludeSelf
      || (skill as { excludeSelfTarget?: boolean }).excludeSelfTarget
      ? allyInRange.filter(u => u !== caster)
      : allyInRange
    if (side === 'enemy') {
      const snipe = this.takeSnipe(caster)
      if (snipe) return [snipe]
    }
    const pool = side === 'enemy'
      ? this.candidates(caster, range, rampage)
      : mode === 'all' ? allyPool : allyPool
    if (pool.length === 0) return []
    if (mode === 'all') return pool
    if (mode === 'group') {
      // 群体：固定人数 / 区间人数（2-3 取 70% 两人；1-2 对半开）/ 缺省 2 人
      const c = (skill as { groupCount?: number | number[] }).groupCount
      let count = 2
      if (Array.isArray(c)) {
        const [lo, hi] = c
        const pLo = lo === 2 && hi === 3 ? 0.7 : 0.5
        count = this.rng() < pLo ? lo : hi
      } else if (typeof c === 'number' && c > 0) count = c
      // 五兵之烈（弓）：60% 几率目标数 +1；条件与状态都按主动战法优先级
      const bg = (skill as { bonusGroupTargets?: { rate?: number; condition?: Record<string, unknown> } }).bonusGroupTargets
      if (bg?.condition && this.checkCond(caster, bg.condition) && this.rng() < num(bg.rate, 0.6)) count++
      return this.pick(pool, count)
    }
    return this.pick(pool, 1)
  }

  private castSkill(caster: Unit, skill: EngineSkill, forceTarget?: Unit) {
    if (!this.teamConditionOk(caster, skill)) {
      this.say('M147', [((caster.name)), ((skill.name))], undefined, 1)
      return
    }
    if ((skill as { settleOnFirstRound?: boolean }).settleOnFirstRound && this.round === 0) {
      this.pendingSettleFirst.push({ ownerUid: caster.uid, skillId: skill.id })
      this.say('M148', [((caster.name)), ((skill.name))], undefined, 1)
      return
    }
    if ((skill as { actLayer?: unknown }).actLayer) {
      this.fireActLayer(caster, skill)
      return
    }
    // 追击战法默认锁定本次普攻目标；效果自带 targetMode/targetSide/range 时仍按效果重选
    let targets = forceTarget?.alive ? [forceTarget] : this.targetsFor(caster, skill)
    const imp = this.imperialActiveTarget(caster, skill)
    if (imp) targets = [imp]
    if (targets.length === 0) return
    const bf = this.treasureItem(caster, '迸发')
    if (bf && skill.type === 'pursuit' && caster.skills[0]?.id === skill.id && !caster.treasureUsed?.has('迸发')) {
      caster.treasureUsed?.add('迸发')
      const extra = this.candidates(caster, rangeOf(caster), false).find(x => !targets.includes(x))
      if (extra) {
        this.say('M149', [((caster.name)), ((extra.name))], undefined, 1)
        this.castSkill(caster, skill, extra)
      }
    }
    // 受击类（攻其不备）：施法时锁定目标，后续只对这批目标叠层
    const tmt = (skill as unknown as { takenMagnitudeTrigger?: { threshold?: number; chance?: number; endRound?: number; output?: EngineEffect[] } }).takenMagnitudeTrigger
    if (tmt?.output) {
      const dur = num(tmt.endRound, 4)
      this.magnitudeTriggers.push({
        casterUid: caster.uid, skillId: skill.id, skillName: skill.name,
        allies: new Set(targets.map(t => t.uid)), threshold: num(tmt.threshold, 50),
        chance: num(tmt.chance, 1), endRound: dur, output: tmt.output,
        retain: (skill as { retainAfterDeath?: boolean }).retainAfterDeath === true,
        roundEndExtra: (tmt as { roundEndExtra?: boolean }).roundEndExtra !== false,
      })
      // 持续 N 回合跟随行动时钟：每到自己行动 -1，减到 0 后下次行动前消失
      for (const t of targets) {
        t.buffs.push({
          type: 'birui_mark', srcName: caster.name, srcSkill: skill.name, kind: 'buff',
          clock: 'turn', amount: dur, remaining: dur, srcUid: caster.uid,
          srcType: skill.type, srcStrategy: 0, srcHp: 0,
        })
      }
    }
    // 七擒七纵：登记「前 N 次伤害/控制」保护
    const ig = (skill as {
      instanceGuard?: { count?: number; rate?: number; punish?: EngineEffect[] }
    }).instanceGuard
    if (ig) {
      const key = `${caster.uid}:${skill.id}`
      if (!this.instanceGuards.has(key)) {
        this.instanceGuards.set(key, {
          ownerUid: caster.uid, skillId: skill.id, used: 0,
          count: num(ig.count, 7), rate: num(ig.rate, 0.5),
          allies: new Set(targets.map(t => t.uid)), punish: ig.punish ?? [],
        })
        this.emit({
          type: 'status_apply', toName: caster.name, skill: skill.name, applied: true,
          charges: num(ig.count, 7),
        } satisfies StatusApplyEvent, undefined, 1)
      }
    }
    const ohCfg = (skill as { onHurt?: { victim?: string } }).onHurt
    if (ohCfg && !Array.isArray(ohCfg) && ohCfg.victim === 'locked') {
      this.lockedVictims.set(`${caster.uid}:${skill.id}`, new Set(targets.map(t => t.uid)))
    }
    const prev = this.curSkill
    const prevType = this.curType
    const prevObj = this.curSkillObj
    this.curSkillObj = skill
    this.curSkillOwner = caster
    this.curSkill = skill.name
    this.curSkillId = skill.id
    this.curType = skill.type
    this.statOfSkill(caster, skill.id, skill.name).casts++
    const beforeInit = this.cur ? this.cur.lines.length : 0
    if (skill.type === 'command' && (skill as { initialOutput?: EngineEffect[] }).initialOutput) {
      this.output(caster, targets, (skill as { initialOutput?: EngineEffect[] }).initialOutput!, skill.type)
    }
    const before = beforeInit
    // 重复施加加成：诸葛锦囊等「目标已有该效果时」额外治疗
    const repeatedTargets = targets.filter(t => t.buffs.some(b => b.srcSkill === skill.name))
    const skippedBefore = this.skipCount
    const prevIndent = this.indentBase
    this.indentBase = prevIndent + 1
    try {
      const patch = SKILL_PATCHES[skill.id]
      const ohObj = (skill as { onHurt?: { output?: unknown } }).onHurt
      if (skill.type === 'command' && ohObj && !Array.isArray(ohObj) && !ohObj.output) {
        // 反击型指挥（盲侯奋勇）：output 是受击后的载荷，不在准备回合执行
        this.say('M151', [((caster.name)), ((skill.name))], undefined, prevIndent)
        return
      }
      const rr = patch?.roundRepeat ?? (skill as { roundRepeat?: { startRound?: number; endRound?: number; rate?: number | number[] } }).roundRepeat
      const debuffRepeat = !!rr && skill.type === 'command'
      const patchDE = SKILL_PATCHES[skill.id]
      const del = (skill as { delayedOutput?: { atRound?: number; output?: EngineEffect[] } }).delayedOutput
      if (patchDE?.delayedAtEnemyAct && del?.output) {
        // 伤害在指挥回合按当时属性算定
        const snap = del.output.map(e => {
          const o = e as { kind?: string; rate?: number; growthRate?: number; strategyScaled?: boolean }
          if (o.kind === 'strategy_damage' && o.strategyScaled) {
            const rate = (o.rate ?? 0) + (o.growthRate ?? 0) * (statOf(caster, 'strategy') - 80)
            return { ...e, rate, growthRate: 0 }
          }
          return e
        })
        // 伤害对象为敌军全体：每个敌人各自行动时结算自己那一次
        for (const t of this.units.filter(x => x.alive && x.side !== caster.side)) {
          this.pendingStrikes.push({
            dueUid: t.uid, casterUid: caster.uid, output: snap, srcType: skill.type,
            skillName: skill.name, selfBound: false, round: del.atRound ?? 3,
            fromCommand: true,
          })
        }
      }
      if (debuffRepeat) {
        // 记录到每个目标身上，等他们各自行动时再判定
        const outs = (patch?.output ?? skill.output ?? []) as EngineEffect[]
        const names = [...new Set(outs.flatMap(e => {
          const st = (e as { status?: unknown }).status
          const list = Array.isArray(st) ? st : st ? [st] : []
          return list.map(x => cn(String((x as { type?: string }).type ?? '')))
        }).filter(Boolean))]
        const onlyPos = (rr as { onlyPositions?: string[] }).onlyPositions
        for (const t of targets) {
          if (onlyPos?.length && !onlyPos.includes(posName(t.pos))) continue
          t.buffs.push({
            type: 'repeat_schedule', srcName: caster.name, srcSkill: skill.name, srcUid: caster.uid,
            kind: 'buff', amount: num(rr.rate, 1), remaining: 999, srcType: skill.type, srcStrategy: 0, srcHp: 0,
            fromRound: rr.startRound ?? 1, toRound: rr.endRound ?? 8, output: outs,
            rateInc: num((rr as { rateIncrementPerRound?: number }).rateIncrementPerRound, 0),
            independent: (rr as { independentRolls?: boolean }).independentRolls === true,
          })
          this.emit({
            type: 'status_apply', toName: t.name, skill: names.join('】【'), applied: true, prep: true,
          } satisfies StatusApplyEvent, undefined, 1)
        }
        if ((this.cur ? this.cur.lines.length : 0) > before) {
          this.cur?.lines.splice(before, 0, { text: `【${caster.name}】发动【${skill.name}】！`, indent: prevIndent, level: 1 })
        }
        return
      }
      this.output(caster, targets, patch?.output ?? skill.output ?? [], skill.type)
      if (patch?.extra) this.output(caster, this.targetsFor(caster, skill), patch.extra, skill.type)
      this.treasureAfterCast(caster, skill)
    } finally {
      this.indentBase = prevIndent
      this.curSkill = prev
      this.curSkillObj = prevObj
      this.curSkillOwner = null
      this.curSkillId = ''
      this.curType = prevType
    }
    const rb = (skill as { repeatBonus?: { output?: EngineEffect[] } }).repeatBonus
    if (rb?.output?.length && repeatedTargets.length) {
      for (const t of repeatedTargets) {
        if (!t.alive) continue
        const prevS = this.curSkill
        const prevO = this.curSkillObj
        const prevOwner: Unit | null = this.curSkillOwner
        this.curSkill = skill.name
        this.curSkillObj = skill
        this.curSkillOwner = caster
        this.say('M153', [((caster.name)), ((skill.name))], undefined, 1)
        this.output(caster, [t], rb.output, skill.type)
        this.curSkill = prevS
        this.curSkillObj = prevO
        this.curSkillOwner = prevOwner
      }
    }
    this.fireAllyActiveCastStack(caster, skill)
    this.markSlotBoostFired(caster, skill)
    this.fireAllySlotBoost(caster, skill)
    this.scheduleDelayedRoundOutputs(caster, skill)
    // 大营发动主动/追击后，给前锋/中军加成的指挥（勠力同心这类）
    this.fireDapingCast(caster, skill)
    // 河内世泽：从两组战法各随机发动一个
    this.fireChainSkillPickGroups(caster, skill)
    // 连环计：依次发动子战法
    this.fireChainSkills(caster, skill, targets)
    // 奇门遁甲：复制敌我全体随机一个主动战法
    this.fireCopyRandomActive(caster, skill)
    // 自身事件 + 友军事件
    if (skill.type === 'active' || skill.type === 'pursuit') {
      for (const sk of caster.skills) this.bumpCounter(caster, sk.id, sk.name, skill.type === 'active' ? 'active' : 'pursuit')
      this.bumpAllyEvent(caster, 'allyActive')
      this.fireEvent(caster, skill.type === 'active' ? 'active' : 'pursuit')
    }

    // 再次发动：主动/追击战法发动后，按状态再发动一次（跳过准备）
    if ((skill.type === 'active' || skill.type === 'pursuit') && !this.repeating) {
      const rep = caster.buffs.find(b => b.type === 'repeat_strategy' && b.srcSkill !== skill.name
        && (!b.skillTypes?.length ? skill.type === 'active' : b.skillTypes.includes(skill.type)))
      if (rep) {
        const rr = num(rep.recastRate, 1)
        if (rr < 1 && this.rng() > rr) {
          this.say('M154', [((caster.name)), ((skill.name))], undefined, 1)
        } else {
          if (!rep.everyCast) caster.buffs = caster.buffs.filter(b => b !== rep)
          this.repeating = true
          const prevScale = this.damageScale
          const prevIgnore = this.forceIgnoreStrategy
          this.damageScale = rep.amount > 0 && rep.amount < 1 ? rep.amount : 0.5
          this.forceIgnoreStrategy = num(rep.ignoreStrategyPct, 0)
          this.say('M155', [((caster.name)), ((skill.name))])
          try {
            this.castSkill(caster, skill)
          } finally {
            this.damageScale = prevScale
            this.forceIgnoreStrategy = prevIgnore
            this.repeating = false
          }
        }
      }
    }

    // 每回合首次主动战法后（鸾凤和鸣这类）
    if (skill.type === 'active') {
      const faKey = caster.uid + ':after_first_active:' + skill.id
      if (!this.firstActiveDone.has(faKey)) {
        this.firstActiveDone.add(faKey)
        for (const sk4 of caster.skills) {
          if (sk4.roundTrigger !== 'after_first_active') continue
          if (this.rng() > (sk4.triggerRate ?? 1)) continue
          this.castSkill(caster, sk4)
        }
      }
      for (const s2 of caster.skills) {
        const fa = (s2 as { afterFirstActiveOutput?: EngineEffect[] }).afterFirstActiveOutput
        if (!fa?.length) continue
        const key = caster.uid + ':' + s2.id
        if (this.firstActiveDone.has(key)) continue
        this.firstActiveDone.add(key)
        const prevS4 = this.curSkill
        this.curSkill = s2.name
        this.output(caster, this.targetsFor(caster, s2), fa, s2.type)
        this.curSkill = prevS4
      }
    }

    // 主动战法结算后，触发携带者的 afterActive 类效果
    if (skill.type === 'active') {
      for (const s2 of caster.skills) {
        const pbBonus = SKILL_PATCHES[s2.id]?.afterActive
        if (pbBonus) {
          const prevS3 = this.curSkill
          this.curSkill = s2.name
          this.output(caster, this.targetsFor(caster, s2), pbBonus, s2.type)
          this.curSkill = prevS3
        }
        const blk = s2.afterActive
        if (!blk?.output) continue
        const key = caster.uid + ':' + s2.id
        const used = this.afterActiveUsed.get(key) ?? 0
        if (blk.maxTriggers && used >= blk.maxTriggers) continue
        this.afterActiveUsed.set(key, used + 1)
        const at = this.cur ? this.cur.lines.length : 0
        const pi = this.indentBase
        this.indentBase = pi + 1
        const prevS = this.curSkill
        this.curSkill = s2.name
        this.output(caster, this.targetsFor(caster, s2), blk.output, s2.type)
        this.curSkill = prevS
        this.indentBase = pi
        if ((this.cur ? this.cur.lines.length : 0) > at) {
          this.cur?.lines.splice(at, 0, { text: `【${caster.name}】的【${s2.name}】触发`, indent: pi })
        }
      }
    }

    if (skill.type === 'active') {
      if (this.damageThisCast) this.resetCounter(caster, 'activeDamage')
      this.damageThisCast = false
    }

    let produced = (this.cur ? this.cur.lines.length : 0) - before
    if (produced <= 0) {
      // 没有即时效果但需要「已生效」提示的（避锐治气这类）
      const tmt2 = (skill as { takenMagnitudeTrigger?: { endRound?: number } }).takenMagnitudeTrigger
      const oh2 = (skill as { onHurt?: { victim?: string } }).onHurt
      if (tmt2) {
        for (const t of targets) {
          this.emit({
            type: 'status_apply', toName: t.name, skill: skill.name, applied: true,
            duration: num(tmt2.endRound, 4),
          } satisfies StatusApplyEvent, undefined, 1)
        }
        produced = 1
      } else if (oh2 && !Array.isArray(oh2) && oh2.victim === 'locked') {
        for (const t of targets) {
          this.emit({
            type: 'status_apply', toName: t.name, skill: skill.name, applied: true,
          } satisfies StatusApplyEvent, undefined, 1)
        }
        produced = 1
      }
    }
    if (produced <= 0) return
    if (this.skipCount - skippedBefore >= produced) return   // 只有「未生效」提示
    this.cur?.lines.splice(before, 0, {
      text: skill.type === 'passive'
        ? `【${caster.name}】的【${skill.name}】已生效。`
        : `【${caster.name}】发动【${skill.name}】！${this.rateStatSuffix(caster, skill)}`,
      indent: prevIndent,
      level: 1,
    })
    const ck = `${caster.uid}:${skill.id}`
    this.skillCasts.set(ck, (this.skillCasts.get(ck) ?? 0) + 1)
    // 主战法叠层触发（乘间击隙这类）：发动主战法累计到上限后追加一次攻击
    if (caster.skills[0] === skill) {
      for (const s2 of caster.skills) {
        const cfg = (s2 as unknown as { afterMainActiveStacks?: { maxStacks?: number; status?: unknown; triggerOutput?: EngineEffect[] } }).afterMainActiveStacks
        if (!cfg) continue
        const key = `${caster.uid}:${s2.id}`
        const stack = (this.mainStack.get(key) ?? 0) + 1
        const max = cfg.maxStacks ?? 3
        if (cfg.status) {
          const prevS = this.curSkill
          this.curSkill = s2.name
          this.applyStatus(caster, caster, cfg.status as never, s2.type)
          this.curSkill = prevS
        }
        if (stack >= max) {
          this.mainStack.set(key, 0)
          if (cfg.triggerOutput) {
            const prevS = this.curSkill
            const prevO = this.curSkillObj
            this.curSkill = s2.name
            this.curSkillObj = s2
            this.say('M158', [((caster.name)), ((s2.name)), ((max))])
            this.output(caster, this.targetsFor(caster, s2), cfg.triggerOutput, s2.type)
            this.curSkill = prevS
            this.curSkillObj = prevO
          }
          // 追加攻击后，叠层提升效果消失
          if (cfg.status) {
            const list = Array.isArray(cfg.status) ? cfg.status : [cfg.status]
            const types = list.map(x => String((x as { type?: string }).type ?? ''))
            const before = caster.buffs.length
            caster.buffs = caster.buffs.filter(b => !(b.srcSkill === s2.name && types.includes(b.type)))
            if (caster.buffs.length < before) this.say('M159', [((caster.name)), ((s2.name))], undefined, 1)
          }
        } else {
          this.mainStack.set(key, stack)
        }
      }
    }
  }

  /** 部分战法在发动行后附带施法者关键属性，便于核对数值 */
  private rateStatSuffix(caster: Unit, skill: EngineSkill): string {
    const id = (skill as { id?: string }).id
    if (id === 'biqi_fengmang') {
      const base = caster.base.strategy
      const core = caster.core?.strategy ?? base
      const parts = caster.buffs
        .filter(b => b.kind === 'buff' && b.type === 'strategy_buff')
        .map(b => `${b.srcSkill}${b.percent ? `+${b.amount}%(本体${Math.round(core * 10) / 10}×${b.amount}%)` : '+' + b.amount}`)
      const total = Math.round(statOf(caster, 'strategy') * 10) / 10
      const extra = Math.round((base - core) * 10) / 10
      return `（谋略 ${total} = 本体${Math.round(core * 10) / 10}${extra ? `+特性${extra}` : ''}${parts.length ? ' ' + parts.join(' ') : ''}）`
    }
    return ''
  }

  /* ---------------- 回合 ---------------- */

  private tick(u: Unit) {
    const mine = u.buffs.filter(b => (b.clock ?? 'turn') === 'turn')
    for (const b of mine) b.remaining--
  }

  /** 回合后阶段：回合时钟的状态在此结算 */
  private tickRoundClock() {
    for (const u of this.units) {
      if (!u.alive) continue
      const list = u.buffs.filter(b => b.clock === 'round')
      for (const b of list) {
        b.remaining--
        if (b.remaining <= 0 && b.srcName) {
          this.say('M160', [((u.name)), ((b.srcName)), ((b.srcSkill)), ((cn(b.type)))])
        }
      }
      u.buffs = u.buffs.filter(b => b.clock !== 'round' || b.remaining > 0)
    }
  }

  /** 施加前预估一次持续伤害（不再按结算时的状态重算） */
  /** 持续伤害用的增减伤：增伤=施法者自身；减伤=目标自身减伤（不含目标易伤） */


  private estimateDotDamage(src: Unit, tgt: Unit, ratePct: number, kind: 'physical' | 'strategy' = 'strategy'): number {
    const totalModRaw = this.modsOf(src, tgt, kind)
    const mod = Math.max(0.1, 1 + totalModRaw)
    const troops = src.hp
    const tb = troopBase(kind, troops, true)
    const moraleK = (src.morale ?? 100) >= 100 ? 1 : Math.max(0, (src.morale ?? 100) / 100)
    let dmg: number
    if (kind === 'physical') {
      // 动摇等攻击型持续伤害：攻击伤害公式（攻击基础 + 攻防差）
      const ig = this.ignoreDefOf(src, 'physical')
      const atkBase = statOf(src, 'atk') * 0.3 * (ratePct / 100) * mod
      const diff = statOf(src, 'atk') - statOf(tgt, 'def') * (1 - Math.min(1, ig))
      const f = diff >= 0 ? 3 - 500 / (250 + diff) : 100 / (100 - diff)
      const main = mainBase(troops) * (ratePct / 100) * mod * f
      dmg = Math.round(tb * moraleK) + Math.round(atkBase) + Math.round(main)
    } else {
      const ig = this.ignoreDefOf(src, 'strategy')
      const s2 = statOf(tgt, 'strategy') * (1 - Math.min(1, ig))
      const f = s2 < 50 ? 1 : 1 - (75 - 9375 / (75 + s2)) / 100
      const statBase = statOf(src, 'strategy') * 0.25 * mod * f
      const main = mainBase(troops) * (ratePct / 100) * mod * f
      dmg = Math.round(tb * moraleK) + Math.round(statBase) + Math.round(main)
    }
    this.lastDotMod = totalModRaw
    this.lastDotKind = kind
    return Math.max(1, dmg)
  }

  /** 按已算好的数值直接扣血（持续伤害、引发伤害共用） */
  private flatDotHit(u: Unit, dmgIn: number, srcName: string, srcSkill: string) {
    if (!u.alive) return
    const dmg = Math.max(1, Math.round(dmgIn))
    u.hp = Math.max(0, u.hp - dmg)
    u.wounded = Math.min(u.wounded + dmg * WOUND_RATIO, u.maxHp - u.hp)
    this.say('M161', [((srcName)), ((srcSkill)), ((u.name)), ((dmg))])
    this.emit({
      type: 'damage', toName: u.name, amount: dmg, hpAfter: u.hp,
      fromName: srcName, skill: srcSkill, damageKind: 'dot',
    } satisfies DamageEvent, undefined, 1)
    if (u.hp <= 0) this.die(u)
  }

  /** 消耗攻击方的一次性增减伤（每次伤害消耗一次） */
  private consumeSrcCharges(src: Unit, kind: string) {
    {
      src.buffs = src.buffs.filter(b => {
        if (b.charges === undefined) return true
        if (b.type === 'ignore_troop_counter') { b.charges!--; return (b.charges ?? 0) > 0 }
        const isBoost = b.type === 'damage_boost' || isTakenType(b.type)
        if (!isBoost) return true
        if (b.dmgType && b.dmgType !== kind) return true
        if (b.skillTypes && !b.skillTypes.includes(this.curType)) return true
        if (b.attackOnly && this.curType !== 'basic') return true
        b.charges--
        return b.charges > 0
      })
    }
  }

  private dotTick(u: Unit) {
    for (const b of u.buffs) {
      if (b.kind !== 'dot' || !u.alive) continue
      // 汜水关（关羽）：动摇生效时移除目标有益效果
      if (b.clearBuffsOnTick) {
        const BENEFIT = new Set(['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff',
          'damage_boost', 'evasion', 'combo', 'split', 'cover', 'insight', 'priority',
          'ignore_evasion', 'ignore_def', 'trigger_boost', 'heal_boost', 'damage_reduce'])
        const gone: string[] = []
        u.buffs = u.buffs.filter(x => {
          if (!BENEFIT.has(x.type)) return true
          gone.push(cn(x.type))
          return false
        })
        if (gone.length) this.say('M163', [((u.name)), ((cn(b.type))), ((gone.join('、')))], undefined, 1)
      }
      // 木械：受妖术/恐慌/动摇 -30%，受火攻/燃烧 +15%
      let k = (u.troopTraits ?? []).includes('木械')
        ? (['sorcery', 'panic', 'unrest'].includes(b.type) ? 0.7 : (['ignite', 'burning'].includes(b.type) ? 1.15 : 1))
        : 1
      // 来源方的持续伤害加成：观隙 +20%（所有 DoT）、火矢 +20%（火攻/燃烧）
      const owner = this.units.find(x => x.uid === b.srcUid)
      const ot = owner?.troopTraits ?? []
      if (ot.includes('观隙')) k *= 1.2
      if (ot.includes('火矢') && ['ignite', 'burning'].includes(b.type)) k *= 1.2
      for (const tb of owner?.buffs ?? []) {
        if (tb.type === 'damage_boost' && tb.dotTypes?.includes(b.type)) k *= 1 + tb.amount
      }
      // 目标身上的「受到某类持续伤害增加」
      for (const u2 of [u]) {
        for (const tb of u2.buffs) {
          if (DOT_TAKEN[tb.type] === b.type) k *= 1 + tb.amount
        }
      }
      if (b.flatDot) {
        this.flatDotHit(u, Math.round(b.amount * k), b.srcName ?? '', b.srcSkill ?? '')
        if (owner && owner.side !== u.side) this.fireOnDotReceived(u, owner)
        if (b.type === 'burning' && owner) this.treasureOnBurningTick(owner)
        continue
      }
      const src = { ...u, hp: b.srcHp, base: { ...u.base, strategy: b.srcStrategy } } as Unit
      this.damage(src, u, 'strategy', b.amount * k, true)
      if ((b.type === 'ignite' || b.type === 'burning') && (u.troopTraits ?? []).includes('惧火')
        && u.alive && !u.buffs.some(x => x.type === 'rampage')) {
        u.buffs.push({
          type: 'rampage', srcName: u.name, srcSkill: '惧火', kind: 'control',
          srcUid: u.uid, amount: 0, remaining: 2, srcType: 'passive', srcStrategy: 0, srcHp: 0,
        } as Buff)
        this.say('M164', [((u.name))])
      }
    }
  }

  start() {
    // 统计初始化
    this.stats.clear()
    for (const u of this.units) {
      this.stats.set(u.uid, {
        uid: u.uid, name: u.name, side: u.side, pos: u.pos,
        basicCount: 0, basicDamage: 0, skills: [], treasureDamage: 0, treasureHeal: 0,
      })
    }

    // 设施加成 → 阵营加成 → 兵种加成，均在被动战法之前
    this.applyFacilities()
    this.applyFactionBonus()
    this.applyTroopBonus()
    this.logTroopTraits()
    this.applyTroopTraitBuffs()
    this.applyTreasures()

    this.beginSection('准备回合 · 被动战法')
    for (const u of this.units) {
      for (const s of u.skills) {
        if (!s) continue
        // 被动在准备回合先结算一次；round_start 类之后每回合再叠一次
        if (s.type === 'passive' && SKILL_PATCHES[s.id]?.timingShift !== 'turn'
        && (s.timing === 'battle_start' || s.timing === 'round_start')) this.castSkill(u, s)
        // 不受指挥战法影响：挂一个免疫标记
        if (s.commandImmune && !u.buffs.some(b => b.type === 'command_immune')) {
          u.buffs.push({
            type: 'command_immune', srcName: u.name, srcSkill: s.name, srcUid: u.uid,
            kind: 'buff', amount: 1, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0,
          })
          this.say('M165', [((u.name)), ((s.name))])
          this.say('M166', [((u.name))], undefined, 1)
        }
        if (s.initialOutput && s.type !== 'command') {
          const prevS = this.curSkill
          this.curSkill = s.name
          this.output(u, this.targetsFor(u, s), s.initialOutput, s.type)
          this.curSkill = prevS
        }
        // 战斗开始只生效一次（当敌制决、逆谋）
        if ((s as { battleStartOnce?: boolean }).battleStartOnce) this.castSkill(u, s)
        // 先手：priorityRounds 表示前 N 回合优先行动（999 = 整场）
        const pr = (s as { priorityRounds?: number }).priorityRounds
        if (pr) {
          const prevS = this.curSkill
          this.curSkill = s.name
          this.applyStatus(u, u, { type: 'priority', duration: num(pr, 1) } as EngineStatus, s.type)
          this.curSkill = prevS
        }
      }
    }
    for (const u of this.units) {
      for (const sk of u.skills) {
        for (const c of this.counterList(sk.id)) {
          if (!c.initial) continue
          this.counters.set(`${u.uid}:${c.key}`, c.initial)
          const prevS2 = this.curSkill
          this.curSkill = sk.name
          this.refreshCounter(u, sk.name, c, c.initial)
          this.curSkill = prevS2
        }
      }
    }
    // 追加效果：满足条件才追加
    for (const u of this.units) {
      for (const sk of u.skills) {
        const rule = AWAKE_RULES[sk.id]
        if (!rule) continue
        if (!this.awakeOk(u, rule)) continue
        if (rule.output) {
          const prevS4 = this.curSkill
          this.curSkill = sk.name
          this.output(u, [u], rule.output, sk.type)
          this.curSkill = prevS4
        }
        for (const f of rule.flags ?? []) {
          if (u.buffs.some(x => x.type === f)) continue
          u.buffs.push({
            type: f, srcName: u.name, srcSkill: sk.name, srcUid: u.uid,
            kind: 'buff', amount: 1, remaining: 999, srcType: sk.type, srcStrategy: 0, srcHp: 0,
          })
          this.say('M167', [((u.name)), ((sk.name))])
        }
      }
    }
    for (const u of this.units) {
      const list: { name: string; rate: number; max: number; used: number; selfOnly?: boolean; startRound?: number; key?: string; owner?: number; moraleReduce?: number; moraleMax?: number }[] = []
      for (const sk of u.skills) {
        const hod = (sk as { healOnDamage?: { healRate?: number; growthRate?: number; maxTriggers?: number; selfOnly?: boolean; startRound?: number } }).healOnDamage
          ?? SKILL_PATCHES[sk.id]?.healOnDamage
        if (!hod) continue
        list.push({
          name: sk.name, rate: num(hod.healRate, 0), max: Number.POSITIVE_INFINITY, used: 0,
          moraleReduce: num((hod as { moraleReduce?: number }).moraleReduce, 0),
          moraleMax: num(hod.maxTriggers, 0),
          selfOnly: hod.selfOnly === true, startRound: num(hod.startRound, 1),
          key: `${u.side}:${sk.name}`, owner: u.uid,
        })
      }
      if (list.length) this.lifesteal.set(u.uid, list)
    }

    this.beginSection('准备回合 · 指挥战法')
    for (const u of this.units) {
      for (const s of u.skills) {
        if (!s) continue
        // 主战法非主动时，本战法不生效（乘间击隙这类）
        if ((s as unknown as { afterMainActiveStacks?: unknown }).afterMainActiveStacks
          && (u.skills[0] as unknown as { type?: string } | undefined)?.type !== 'active') {
          this.say('M168', [((u.name)), ((s.name))])
          continue
        }
        if (s.type === 'command' && s.phase === 'prep') this.castSkill(u, s)
      }
    }
    this.endSection()
  }

  turn(u: Unit) {
    if (!u.alive) return
    this.beginTurn(u)
    this.bumpTroopThresholds()
    // 兵力阈值类：跌破阈值后本次行动发动率提升
    for (const sk of u.skills) {
      const hb = SKILL_PATCHES[sk.id]?.hpBoost
      if (!hb) continue
      if (SKILL_PATCHES[sk.id]?.requireMainDamage && !this.mainHasDamage(u)) {
        this.say('M169', [((u.name)), ((sk.name))], undefined, 1)
        continue
      }
      const pct = (u.hp / u.maxHp) * 100
      const key = `${u.uid}:${sk.id}`
      const fired = this.hpBoostFired.get(key) ?? new Set<number>()
      const crossed = hb.thresholds.filter(t => pct <= t && !fired.has(t))
      if (!crossed.length) continue
      for (const t of crossed) fired.add(t)
      this.hpBoostFired.set(key, fired)
      const prevS = this.curSkill
      this.curSkill = sk.name
      this.say('M170', [((u.name)), ((crossed.join('%、'))), ((sk.name)), ((Math.round(hb.boost * 100)))], undefined, 1)
      this.applyStatus(u, u, { type: 'trigger_boost', rate: hb.boost, duration: 1 } as EngineStatus, 'passive')
      this.curSkill = prevS
    }
    this.dotTick(u)
    // 休整 / 持续型急救：每回合恢复
    for (const b of u.buffs) {
      if (b.type === 'rest' || b.type === 'first_aid') this.heal(u, u, b.amount)
    }
    if (!u.alive) { this.endTurn(u); return }

    // 到期的准备战法
    for (const p of u.pending.slice()) {
      if (p.due !== this.round) continue
      u.pending = u.pending.filter(x => x !== p)
      this.castSkill(u, p.skill)
    }

    if (!u.alive) { this.endTurn(u); return }
    const confused = hasBuff(u, 'confusion')
    const silent = hasBuff(u, 'hesitation') || hasBuff(u, 'self_hesitation')
    const coward = hasBuff(u, 'cowardice') || hasBuff(u, 'self_cowardice')
    if (confused) this.say('M171', [((u.name))])
    else if (silent) this.say('M172', [((u.name))])
    if (coward) this.say('M173', [((u.name))])

    // 指挥·回合型：每回合行动时判定一次
    if (!confused) {
      for (const s of u.skills) {
        if (!s || s.type !== 'command' || s.phase !== 'round') continue
        if ((s as { battleStartOnce?: boolean }).battleStartOnce) continue
        const every = (s as { everyNRounds?: number }).everyNRounds
        if (every && (this.round - 1) % Math.max(1, every) !== 0) continue
        const actRounds = (s as { actRounds?: number[] }).actRounds
        if (actRounds?.length && !actRounds.includes(this.round)) continue
        // 由友军行动触发的指挥（ally_*）不该由自己每回合凭空释放
        if (s.roundTrigger && s.roundTrigger !== 'on_act') continue
        const rate = this.castRate(u, Math.min(1, s.triggerRate ?? 1), s)
        this.emit({ type: 'trigger_chance', unitName: u.name, skill: s.name, chance: Math.round(rate * 100) } satisfies TriggerChanceEvent)
        const ok = this.rng() < rate
        this.markRateResult(u, s, ok)
        if (ok) this.castSkill(u, s)
        else this.emit({ type: 'trigger_fail', unitName: u.name, skill: s.name } satisfies TriggerFailEvent, undefined, 1)
      }
    }

    if (!confused && !silent) {
      // 只有确实带有主动战法时，才算「试图发动主动战法」
      if (u.skills.some(s => s.type === 'active')) this.fireAlly(u, 'ally_before_active', true)
      for (const s of u.skills) {
        if (!s || s.type !== 'active') continue
        for (const sk2 of u.skills) this.bumpCounter(u, sk2.id, sk2.name, 'activeAttempt')
        this.bumpAttemptEvery(u)
        this.bumpAllyActEvery(u)
        this.fireAllyActiveAttemptStrike(u)
        // 试图发动主动战法前（before_active）
        for (const sk3 of u.skills) {
          if (sk3.roundTrigger !== 'before_active') continue
          if (this.rng() > (sk3.triggerRate ?? 1)) continue
          this.castSkill(u, sk3)
        }
        const rate = this.castRate(u, Math.min(1, s.triggerRate ?? 1), s)
        this.emit({ type: 'trigger_chance', unitName: u.name, skill: s.name, chance: Math.round(rate * 100) } satisfies TriggerChanceEvent)
        if (this.rng() >= rate) { this.markRateResult(u, s, false); this.emit({ type: 'trigger_fail', unitName: u.name, skill: s.name } satisfies TriggerFailEvent, undefined, 1); continue }
        this.markRateResult(u, s, true)
        if (s.prepare) {
          // 试图发动准备主战法时触发（谋定后动）
          for (const sk4 of u.skills) {
            const ps = (sk4 as { onPrepareStart?: { mainSkillOnly?: boolean; output?: EngineEffect[] } }).onPrepareStart
            if (!ps?.output?.length) continue
            if (ps.mainSkillOnly && u.skills[0] !== s) continue
            const prevS = this.curSkill
            this.curSkill = sk4.name
            this.output(u, [u], ps.output, sk4.type)
            this.curSkill = prevS
          }
          let turns = num((s as { prepareTurns?: number }).prepareTurns, 1)
          const jp = u.buffs.find(b => b.type === 'jump_prep')
          if (jp) {
            const isMain = u.skills[0] === s
            if (jp.skipFirst) {
              jp.skipFirst--
            } else if ((!jp.mainSkillOnly || isMain) && this.rng() <= jp.amount) {
              const skip = num(jp.turns, 1)
              turns = Math.max(0, turns - skip)
              this.say('M174', [((u.name)), ((s.name)), ((skip))], undefined, 1)
              if (jp.charges !== undefined) {
                jp.charges--
                if (jp.charges <= 0) u.buffs = u.buffs.filter(b => b !== jp)
              }
            }
          }
          if (turns <= 0) {
            this.castSkill(u, s)
            continue
          }
          u.pending.push({ due: this.round + turns, skill: s })
          this.say('M175', [((this.round)), ((u.name)), ((s.name)), ((turns))])
        } else {
          this.castSkill(u, s)
        }
        if (!this.still(u)) return
      }
    }

    if (u.alive && !confused && !coward) {
      // 连击 / 连射：连射每回合 30% 概率再打一次，首回合必定
      const lianShe = (u.troopTraits ?? []).includes('连射')
        && (this.round === 1 || this.rng() < 0.3)
      const jin = this.treasureItem(u, '劲弩')
      if (jin && this.round === 1) this.say('M176', [((u.name))], undefined, 1)
      const hits = jin && this.round === 1 ? 0 : 1 + (hasType(u, 'combo') ? 1 : 0) + (lianShe ? 1 : 0)
      if (lianShe) this.say('M177', [((u.name))])
      let tgt = this.pickBasicTarget(u)
      for (let h = 0; h < hits; h++) {
        if (!tgt || !tgt.alive) tgt = this.pickBasicTarget(u)
        if (!tgt) {
          if (h === 0) this.say('M013', [((u.name))])
          break
        }
        const prevT = this.curType
        this.curType = 'basic' as typeof this.curType
        this.damage(u, tgt, 'physical', 100, false, true)
        this.curType = prevT
        if (tgt.alive) this.treasureAfterBasic(u, tgt)
        if (jin && this.round === 2 && !u.treasureUsed?.has('劲弩')) {
          u.treasureUsed?.add('劲弩')
          const all = this.candidates(u, rangeOf(u), false).filter(x => x.alive && x !== tgt)
          const prevSkill = this.curSkill
          this.curSkill = '宝物·劲弩'
          for (const n of all) {
            this.curType = 'basic' as typeof this.curType
            this.damage(u, n, 'physical', 100, false, true)
            this.curType = prevT
          }
          this.curSkill = prevSkill
          if (all.length) this.say('M178', [((u.name))], undefined, 1)
        }
        // 毒矢：普攻后随机挂动摇/恐慌/妖术（伤害率 80%，1 回合）
        if ((u.troopTraits ?? []).includes('毒矢') && tgt.alive) {
          const pickT = ['unrest', 'panic', 'sorcery'][Math.floor(this.rng() * 3)]
          tgt.buffs.push({
            type: pickT, srcName: u.name, srcSkill: '毒矢', srcUid: u.uid, kind: 'dot',
            amount: 80, remaining: 1, srcType: 'passive', srcStrategy: statOf(u, 'strategy'), srcHp: u.hp,
          })
          this.say('M179', [((u.name)), ((tgt.name)), ((cn(pickT)))])
        }
        // 点燃：普攻后额外触发一次目标身上的燃烧
        if ((u.troopTraits ?? []).includes('点燃') && tgt.alive) {
          const burns = tgt.buffs.filter(b => b.kind === 'dot' && b.type === 'burning')
          for (const b of burns) {
            this.say('M180', [((u.name))])
            const bsrc = { ...u, hp: b.srcHp, base: { ...u.base, strategy: b.srcStrategy } } as Unit
            this.damage(bsrc, tgt, 'strategy', b.amount, true)
          }
        }
        // 绝援：普攻后 20% 概率使目标无法恢复兵力，持续 1 回合
        if ((u.troopTraits ?? []).includes('绝援') && tgt.alive && this.rng() < 0.2
          && !tgt.buffs.some(b => b.type === 'block_heal')) {
          tgt.buffs.push({
            type: 'block_heal', srcName: u.name, srcSkill: '绝援', srcUid: u.uid, kind: 'control',
            amount: 0, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0,
          })
          this.say('M181', [((u.name)), ((tgt.name))])
        }
        for (const sk of u.skills) this.bumpCounter(u, sk.id, sk.name, 'basicAttack')
        this.bumpAllyEvent(u, 'allyActive')
        this.fireEvent(u, 'basicAttack')
        this.bumpAllyActEvery(u)
        // 普攻命中后触发（疾风迅雷这类）
        for (const s of u.skills) {
          const ob = (s as { onBasicHit?: { rate?: number; startRound?: number; endRound?: number; output?: EngineEffect[] } }).onBasicHit
          if (!ob?.output?.length) continue
          if (this.round < num(ob.startRound, 1)) continue
          if (ob.endRound !== undefined && this.round > num(ob.endRound, 8)) continue
          if (!tgt.alive) continue
          const ch = num(ob.rate, 1)
          this.emit({ type: 'effect_chance', unitName: u.name, skill: s.name, chance: Math.round(ch * 100) } satisfies EffectChanceEvent, undefined, 1)
          if (this.rng() > ch) {
            this.emit({ type: 'effect_none', unitName: u.name, skill: s.name } satisfies EffectNoneEvent, undefined, 2)
            continue
          }
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          const prevOwner = this.curSkillOwner
          this.curSkill = s.name
          this.curSkillObj = s
          this.curSkillOwner = u
          this.output(u, [tgt], ob.output, s.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
          this.curSkillOwner = prevOwner
        }

        // 普攻命中后按几率触发（合纵连横、计险远近这类）
        for (const s of u.skills) {
          const bp = (s as {
            basicHitProc?: { rate?: number; targetFactionNotSelf?: boolean; output?: EngineEffect[] }
          }).basicHitProc
          if (!bp?.output?.length || !tgt.alive) continue
          if (bp.targetFactionNotSelf && tgt.faction === u.faction) continue
          const ch = num(bp.rate, 1)
          this.emit({ type: 'effect_chance', unitName: u.name, skill: s.name, chance: Math.round(ch * 100) } satisfies EffectChanceEvent, undefined, 1)
          if (this.rng() > ch) {
            this.emit({ type: 'effect_none', unitName: u.name, skill: s.name } satisfies EffectNoneEvent, undefined, 2)
            continue
          }
          const prevS = this.curSkill
          const prevO = this.curSkillObj
          const prevOwner = this.curSkillOwner
          this.curSkill = s.name
          this.curSkillObj = s
          this.curSkillOwner = u
          this.output(u, [tgt], bp.output, s.type)
          this.curSkill = prevS
          this.curSkillObj = prevO
          this.curSkillOwner = prevOwner
        }

        // 疾射：首回合普攻后同时对目标附近的敌军造成伤害（50%）
        // 散射：首次普攻同时打附近敌军（40%）
        const scTgt = tgt
        if ((u.troopTraits ?? []).includes('散射') && !u.scatterUsed && scTgt) {
          u.scatterUsed = true
          const around = this.units.filter(x =>
            x.alive && x.side !== u.side && x !== scTgt && Math.abs(x.pos - scTgt.pos) <= 1)
          for (const n of around) {
            this.say('M182', [((u.name)), ((n.name))])
            this.damage(u, n, 'physical', 40, false, true, 'split')
          }
        }
        const jiSheTgt = tgt
        if ((u.troopTraits ?? []).includes('疾射') && this.round === 1 && jiSheTgt) {
          const near = this.units.filter(x =>
            x.alive && x.side !== u.side && x !== jiSheTgt && Math.abs(x.pos - jiSheTgt.pos) <= 1)
          for (const n of near) {
            this.say('M183', [((u.name)), ((n.name))])
            this.damage(u, n, 'physical', 50, false, true, 'split')
          }
        }
        // 分兵：对普攻目标相邻的敌军造成伤害
        const split = u.buffs.find(b => b.type === 'split')
        const mainTgt = tgt
        if (split && mainTgt) {
          const near = this.units.filter(x =>
            x.alive && x.side !== u.side && x !== mainTgt && Math.abs(x.pos - mainTgt.pos) <= 1)
          const prevT2 = this.curType
          this.curType = 'basic' as typeof this.curType   // 分兵不属于任何战法类型
          for (const n of near) {
            this.damage(u, n, 'physical', Math.max(10, num(split.amount, 100)), false, true, 'split')
          }
          this.curType = prevT2
        }
        // 主动判定前触发（令无空悬这类）
        for (const s of u.skills) {
          const blk = (s as { onActiveAttempt?: EngineBlock }).onActiveAttempt
          if (!blk?.output) continue
          const prevS = this.curSkill
          this.curSkill = s.name
          this.output(u, [u], blk.output, s.type)
          this.curSkill = prevS
        }
        // 追击判定前触发（势无虚动这类）
        for (const s of u.skills) {
          const blk = s.onPursuitAttempt
          if (!blk?.output) continue
          const prevS = this.curSkill
          this.curSkill = s.name
          this.output(u, [u], blk.output, s.type)
          this.curSkill = prevS
        }
        for (const s of u.skills) {
          if (!s || s.type !== 'pursuit') continue
          this.bumpAttemptEvery(u)
          this.bumpAllyActEvery(u)
          const rate = this.castRate(u, Math.min(1, s.triggerRate ?? 1), s)
          this.emit({ type: 'trigger_chance', unitName: u.name, skill: s.name, chance: Math.round(rate * 100) } satisfies TriggerChanceEvent)
          // 疾击其后例外：每段伤害率与目标都独立判定，不锁定本次普攻目标
          const pursuitTgt = this.lastBasicTarget ?? tgt
          if (this.rng() < rate) this.castSkill(u, s, s.id === 'jiji_qihou' ? undefined : pursuitTgt)
          else this.emit({ type: 'trigger_fail', unitName: u.name, skill: s.name } satisfies TriggerFailEvent, undefined, 1)
          if (!this.still(u)) return
        }
      }
      this.fireAlly(u, 'ally_act')
    }
    this.tick(u)
    this.afterEnemyActed(u)
    this.endTurn(u)
  }

  /** 宝物：兵种特性之后、被动之前；效果永不冲突、不可清除 */
  private applyTreasures() {
    if (!this.units.some(u => u.treasure)) return
    this.beginSection('准备回合 · 宝物')
    for (const u of this.units) {
      if (!u.treasure) continue
      let rt
      try {
        rt = resolveTreasure(u.treasure)
      } catch (err) {
        this.say('M184', [((u.name)), (((err as Error).message))])
        continue
      }
      if (rt.policy) {
        this.say('M185', [((u.name)), ((rt.name))])
        continue
      }
      u.treasureItems = [
        ...rt.effects.map(e => ({ name: e.name, value: e.finalValue ?? 0, unit: e.unit, text: e.text, numbers: e.numbers })),
        ...(rt.affix ? [{
          name: rt.affix.name, value: rt.affix.value, unit: rt.affix.unit, text: rt.affix.desc,
          numbers: (rt.affix.desc.match(/\d+(?:\.\d+)?/g) ?? []).map(Number),
        }] : []),
      ]
      const plans = treasureBuffs(rt, { cost: u.cost ?? 3, female: u.female === true })
      for (const p of plans) {
        const st = p.status
        u.buffs.push({
          type: String(st.type),
          kind: st.kind === 'control' ? 'control' : 'buff',
          amount: num(st.amount, 1),
          remaining: num(st.remaining, 999),
          srcName: u.name,
          srcSkill: `宝物·${p.name}`,
          srcUid: u.uid,
          srcType: 'passive',
          srcStrategy: 0,
          srcHp: 0,
          treasure: true,
          dmgType: typeof st.dmgType === 'string' ? st.dmgType : undefined,
          skillTypes: Array.isArray(st.skillTypes) ? (st.skillTypes as string[]) : undefined,
          mainSkillOnly: st.mainSkillOnly === true,
          attackOnly: st.attackOnly === true,
          preparedOnly: st.preparedOnly === true,
          skipFirst: st.skipFirst === undefined ? undefined : num(st.skipFirst, 0),
          coverPos: typeof st.coverPos === 'string' ? st.coverPos : undefined,
          dotTypes: Array.isArray(st.dotTypes) ? (st.dotTypes as string[]) : undefined,
          turns: st.turns === undefined ? undefined : num(st.turns, 1),
          percent: st.percent === true,
          charges: st.charges === undefined ? undefined : num(st.charges, 1),
        })
        this.say('M186', [((u.name)), ((p.name)), ((u.name)), ((p.desc))])
      }
    }
    this.endSection()
  }

  /** 设施加成：四大营满级效果，在被动战法之前结算 */
  private applyFacilities() {
    const camps: { key: string; label: string }[] = [
      { key: 'junji', label: '军机营满级使部队获得强化' },
      { key: 'jifeng', label: '疾风营满级使部队获得强化' },
      { key: 'shangwu', label: '尚武营满级使部队获得强化' },
      { key: 'tiebi', label: '铁壁营满级使部队获得强化' },
    ]
    this.beginSection('设施加成')
    for (const side of ['atk', 'def'] as const) {
      const team = this.units.filter(u => u.side === side)
      if (!team.length) continue
      this.note(side === 'atk' ? '攻方' : '防方')
      // 四大营：攻防谋速永久 +20
      for (const u of team) {
        for (const [type, name] of [['attack_buff', '攻击'], ['defense_buff', '防御'], ['strategy_buff', '谋略'], ['speed_buff', '速度']] as const) {
          u.buffs.push({
            type, srcName: '设施', srcSkill: '四大营', kind: 'buff', srcUid: u.uid,
            amount: 20, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0,
          })
        }
      }
      this.note('四大营满级：攻防谋速永久提高20', undefined, 1)

      // 军机营：随机友军单体首回合洞察
      const insightTarget = team[Math.floor(this.rng() * team.length)]
      this.note(camps[0].label)
      insightTarget.buffs.push({
        type: 'insight', srcName: '设施', srcSkill: '军机营', kind: 'buff', srcUid: insightTarget.uid,
        amount: 0, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0,
      })
      this.say('M187', [((insightTarget.name))], undefined, 1)

      // 疾风营：我军全体首回合速度 +10
      this.note(camps[1].label)
      for (const u of team) {
        const before = statOf(u, 'speed')
        u.buffs.push({
          type: 'speed_buff', srcName: '设施', srcSkill: '疾风营', kind: 'buff', srcUid: u.uid,
          amount: 10, remaining: 1, srcType: 'passive', srcStrategy: 0, srcHp: 0,
        })
        this.say('M188', [((u.name)), ((statOf(u, 'speed').toFixed(1)))], undefined, 1)
      }

      // 尚武营：我军单体首次伤害无视兵种相克
      const wuTarget = team[Math.floor(this.rng() * team.length)]
      this.note(camps[2].label)
      wuTarget.buffs.push({
        type: 'ignore_troop_counter', srcName: '设施', srcSkill: '尚武营', kind: 'buff', srcUid: wuTarget.uid,
        amount: 0, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0, charges: 1,
      })
      this.emit({ type: 'status_apply', toName: wuTarget.name, skill: '无视兵种相克(设施)', applied: true } satisfies StatusApplyEvent, undefined, 1)

      // 铁壁营：我军单体 100% 规避首次伤害
      const tieTarget = team[Math.floor(this.rng() * team.length)]
      this.note(camps[3].label)
      tieTarget.buffs.push({
        type: 'evasion', srcName: '设施', srcSkill: '铁壁营', kind: 'buff', srcUid: tieTarget.uid,
        amount: 0, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0, charges: 1,
      })
      this.emit({ type: 'status_apply', toName: tieTarget.name, skill: '规避(设施)', applied: true } satisfies StatusApplyEvent, undefined, 1)
    }
    this.endSection()
  }

  /** 阵营加成：同阵营 2 人 +8%，3 人 +10%（攻防谋速，按基础属性） */
  private applyFactionBonus() {
    this.beginSection('阵营加成')
    for (const side of ['atk', 'def'] as const) {
      const team = this.units.filter(u => u.side === side)
      if (!team.length) continue
      const count = new Map<string, number>()
      for (const u of team) count.set(u.faction, (count.get(u.faction) ?? 0) + 1)
      const [faction, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
      if (n < 2) continue
      const pct = n >= 3 ? 10 : 8
      this.say('M191', [((side === 'atk' ? '攻方' : '防方')), ((n)), ((faction)), ((pct))])
      for (const u of team.filter(x => x.faction === faction)) {
        for (const type of ['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff']) {
          u.buffs.push({
            type, srcName: '阵营', srcSkill: '阵营加成', kind: 'buff', srcUid: u.uid,
            amount: pct, percent: true, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0,
          })
        }
      }
    }
    this.endSection()
  }

  /** 兵种特性的回合类效果：疾行/先发（优先行动）、迎击（反击） */
  private applyTroopTraitBuffs() {
    for (const u of this.units) {
      const st = (n: string) => (u.troopTraits ?? []).includes(n)
      const add = (type: string, amount: number, remaining: number, skill: string) => {
        u.buffs.push({
          type, srcName: u.name, srcSkill: skill, srcUid: u.uid, kind: 'buff',
          amount, remaining, srcType: 'passive', srcStrategy: 0, srcHp: 0, clock: 'round',
        })
      }
      if (st('迎击')) add('counter', 75, 2, '迎击')
      if (st('横行')) add('ignore_def', 0.1, 99, '横行')
      if (st('骑射')) add('skill_range_buff', 1, 99, '骑射')
      if (st('野性') && !u.buffs.some(b => b.type === 'command_immune')) {
        u.buffs.push({
          type: 'command_immune', srcName: u.name, srcSkill: '野性', srcUid: u.uid,
          kind: 'buff', amount: 1, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0,
        })
        this.say('M192', [((u.name))], undefined, 1)
      }
      if (st('疾行')) add('priority', 0, 3, '疾行')
      if (st('先发')) add('priority', 0, 2, '先发')
    }
  }

  /** 兵种特性（只做战报展示，效果在伤害/属性通道里生效） */
  private logTroopTraits() {
    const list = this.units.filter(u => (u.troopTraits?.length ?? 0) > 0)
    if (!list.length) return
    // 站位顺序：大营 → 中军 → 前锋（按 pos 折算，攻守一致）
    const roleIdx = (pos: number) => [0, 1, 2, 2, 1, 0][pos] ?? 0
    this.beginSection('兵种特性加成')
    for (const side of ['atk', 'def'] as const) {
      const ordered = list.filter(x => x.side === side).sort((a, b) => roleIdx(a.pos) - roleIdx(b.pos))
      for (const u of ordered) {
        const seen = new Set<string>()
        for (const t of u.traitLog ?? []) {
          if (seen.has(t.name)) continue
          seen.add(t.name)
          this.say('M193', [((u.name)), ((t.name))])
          for (const line of t.lines) this.note(line)
        }
      }
    }
    this.endSection()
  }

  /** 兵种加成：同兵种 ≥2 人时，该兵种武将获得对应加成 */
  private applyTroopBonus() {
    const RULES: Record<string, { at: number; attrs: [string, string][]; label: string }> = {
      cavalry: { at: 3, attrs: [['attack_buff', '攻击'], ['speed_buff', '速度']], label: '骑兵' },
      infantry: { at: 3, attrs: [['attack_buff', '攻击'], ['defense_buff', '防御']], label: '步兵' },
      archer: { at: 3, attrs: [['defense_buff', '防御'], ['speed_buff', '速度']], label: '弓兵' },
    }
    this.beginSection('兵种加成')
    for (const side of ['atk', 'def'] as const) {
      const team = this.units.filter(u => u.side === side)
      if (!team.length) continue
      const count = new Map<string, number>()
      for (const u of team) count.set(u.troop, (count.get(u.troop) ?? 0) + 1)
      for (const [troop, n] of count.entries()) {
        const rule = RULES[troop]
        if (!rule || n < 2) continue
        const pct = n >= rule.at ? 10 : 5
        const names = rule.attrs.map(a => a[1]).join('、')
        this.say('M194', [((side === 'atk' ? '攻方' : '防方')), ((n)), ((rule.label)), ((names)), ((pct))])
        for (const u of team.filter(x => x.troop === troop)) {
          for (const [type] of rule.attrs) {
            u.buffs.push({
              type, srcName: '兵种', srcSkill: `${rule.label}加成`, kind: 'buff', srcUid: u.uid,
              amount: pct, percent: true, remaining: 999, srcType: 'passive', srcStrategy: 0, srcHp: 0,
            })
          }
        }
      }
    }
    this.endSection()
  }

  /** 主战法（1 号位）是否带伤害效果 */
  private mainHasDamage(u: Unit): boolean {
    const main = u.skills[0] as { output?: EngineEffect[]; prepare?: boolean } | undefined
    if (!main?.output) return false
    const has = (out: EngineEffect[]): boolean => out.some(e => {
      if (e.kind === 'physical_damage' || e.kind === 'strategy_damage') return true
      const sub = (e.outputs ?? e.output) as EngineEffect[] | undefined
      if (sub && has(sub)) return true
      return false
    })
    return has(main.output)
  }

  /** 普攻目标：挑衅强制，否则按攻击距离随机 */
  private pickBasicTarget(u: Unit): Unit | null {
    const snipe = this.takeSnipe(u)
    if (snipe) return snipe
    const taunt = u.buffs.find(b => b.type === 'taunt')
    const forced = taunt ? this.units.find(x => x.alive && x.uid === taunt.srcUid && x.side !== u.side) : undefined
    if (forced) return forced
    const imp = this.imperialBasicTarget(u)
    if (imp) return imp
    const pool = this.candidates(u, rangeOf(u), hasBuff(u, 'rampage'))
    return pool.length ? pool[Math.floor(this.rng() * pool.length)] : null
  }

  private still(u: Unit) {
    return u.alive
  }

  /* ---------------- 手动推演接口（Demo 用） ---------------- */

  /** 取出 since 之后产生的日志，并清空，避免重复 */
  private takeLines(from: number): LogLine[] {
    this.flush()
    const out: LogLine[] = []
    for (const g of this.groups.slice(from)) {
      if (g.kind === 'section') out.push({ text: g.title, indent: 0, section: true })
      out.push(...g.lines.map(l => ({ ...l })))
    }
    this.groups.length = from
    return out
  }

  manualUnits() {
    return this.units.map(u => ({
      uid: u.uid,
      name: u.name,
      side: u.side,
      pos: u.pos,
      hp: Math.max(0, Math.round(u.hp)),
      maxHp: u.maxHp,
      atk: statOf(u, 'atk'),
      def: statOf(u, 'def'),
      strategy: statOf(u, 'strategy'),
      speed: statOf(u, 'speed'),
      alive: u.alive,
      buffs: u.buffs.map(b => ({ type: b.type, amount: b.amount, skill: b.srcSkill })),
    }))
  }

  /** 准备回合：被动 + 指挥 */
  manualPrep(): LogLine[] {
    const from = this.groups.length
    this.start()
    return this.takeLines(from)
  }

  /** 回合前阶段 */
  manualRoundStart(round: number): LogLine[] {
    const from = this.groups.length
    if (round > 1) {
      this.beginSection(`第${round - 1}回合 · 回合后阶段`)
      this.lastRoundTargets = this.roundTargets
      this.roundTargets = new Map()
      this.tickRoundClock()
      this.endSection()
    }
    this.round = round
    this.roundStart()
    return this.takeLines(from)
  }

  /** 本回合行动顺序（按速度） */
  manualOrder(): number[] {
    return this.units.filter(u => u.alive)
      .sort((a, b) => {
        const pa = a.buffs.some(x => x.type === 'priority') ? 1 : 0
        const pb = b.buffs.some(x => x.type === 'priority') ? 1 : 0
        if (pa !== pb) return pb - pa
        return statOf(b, 'speed') - statOf(a, 'speed')
      })
      .map(u => u.uid)
  }

  /** 让某个单位行动：slot 为战法下标，null 表示不发动战法（普攻） */
  manualAct(uid: number, slot: number | null): LogLine[] {
    const from = this.groups.length
    const u = this.units.find(x => x.uid === uid)
    if (!u || !u.alive) return []
    this.beginTurn(u)
    if (slot === null) {
      const pool = this.candidates(u, rangeOf(u), hasBuff(u, 'rampage'))
      const tgt = pool.length ? pool[Math.floor(this.rng() * pool.length)] : null
      if (!tgt) this.say('M013', [((u.name))])
      if (tgt) {
        const prevT = this.curType
        this.curType = 'basic' as typeof this.curType
        this.damage(u, tgt, 'physical', 100, false, true)
        this.curType = prevT
      }
    } else {
      const sk = u.skills[slot]
      if (sk) this.castSkill(u, sk)
    }
    this.endTurn(u)
    return this.takeLines(from)
  }

  run(): Win {
    this.start()
    for (let r = 1; r <= MAX_ROUND; r++) {
      this.round = r
      this.beginSection(`第${r}回合 · 回合前阶段`)
      this.roundStart()
      this.endSection()
      const order = this.units.filter(u => u.alive).sort((a, b) => {
        const pa = a.buffs.some(x => x.type === 'priority') ? 1 : 0
        const pb = b.buffs.some(x => x.type === 'priority') ? 1 : 0
        if (pa !== pb) return pb - pa
        return statOf(b, 'speed') - statOf(a, 'speed')
      })
      for (const u of order) {
        if (this.campDown('atk') || this.campDown('def')) break
        this.turn(u)
      }
      if (this.campDown('atk') || this.campDown('def')) break
      // 回合后阶段：只放特殊的回合结束效果，普通状态到期仍在各自行动阶段结算
      this.beginSection(`第${r}回合 · 回合后阶段`)
      this.lastRoundTargets = this.roundTargets
      this.roundTargets = new Map()
      // 回合结束时额外触发（避锐治气：前 4 回合每回合结束各触发一次）
      // 必须在 tickRoundClock 之前，否则第 4 回合结束前标记已被移除
      for (const tr of this.magnitudeTriggers) {
        if (!tr.roundEndExtra || this.round > tr.endRound) continue
        for (const u of this.units) {
          if (!u.alive || !tr.allies.has(u.uid)) continue
          const mark = u.buffs.find(b => b.type === 'birui_mark' && b.srcUid === tr.casterUid)
          if (!mark) continue
          this.tryMagnitudeTrigger(tr, u)
        }
      }
      this.tickRoundClock()
      for (const u of this.units) {
        if (!u.alive) continue
        for (const sk of u.skills) {
          const blk = (sk as { roundEndOutput?: EngineBlock }).roundEndOutput
          if (!blk?.output) continue
          const prevS = this.curSkill
          this.curSkill = sk.name
          this.output(u, this.targetsFor(u, sk), blk.output, sk.type)
          this.curSkill = prevS
        }
      }
      this.endSection()
      if (this.campDown('atk') || this.campDown('def')) break
      for (const u of this.units) if (u.alive) u.wounded *= 1 - WOUND_DECAY
      if (this.campDown('atk')) return 'def'
      if (this.campDown('def')) return 'atk'
    }
    // 循环里因大营阵亡提前 break 时，也要给出胜负
    if (this.campDown('atk')) return 'def'
    if (this.campDown('def')) return 'atk'
    // 打满 8 回合、双方大营都还在 = 平局
    return null
  }
}

export function runBattle(seed: number, ours: UnitSeed[], foes: UnitSeed[], capture = false): { win: Win; log: string[]; groups: LogGroup[]; stats: BattleStats; events: BattleEvent[]; final: { name: string; side: 'atk' | 'def'; pos: number; hp: number; maxHp: number; alive: boolean; morale: number; wounded: number }[] } {
  const b = new Battle(seed, ours, foes, capture)
  const win = b.run()
  if (b.cur) { b.cur.hp = 0; b.groups.push(b.cur); b.cur = null }
  const final = b.units.map(u => ({
    name: u.name, side: u.side, pos: u.pos, hp: Math.max(0, Math.round(u.hp)),
    maxHp: u.maxHp, alive: u.alive, morale: u.morale ?? 100, wounded: Math.round(u.wounded),
  }))
  return { win, log: b.log, groups: b.groups, final, stats: b.getStats(), events: b.events }
}
