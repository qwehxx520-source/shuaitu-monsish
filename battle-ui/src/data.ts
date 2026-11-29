import { HEROES, SKILLS } from './gamedata'
import type { TreasureLoadout } from './engine/types'
export { HEROES, SKILLS }

export type Faction = '晋' | '魏' | '蜀' | '吴' | '群' | '汉'
export type Team = 'atk' | 'def'
export type SkillType = '主动' | '追击' | '指挥' | '被动'

export interface SkillDef {
  id: string
  name: string
  type: SkillType
  desc: string
  range?: number
}

export interface Hero {
  id: string
  name: string
  faction: Faction
  cost: number
  range: number
  base: [number, number, number, number]
  growth: [number, number, number, number]
  main: string
  mainId: string
  mainKind: SkillType
  troop?: string
}

/** 一个上阵单位：武将 + 红度 + 等级 + 3 个战法（首个锁主战法） */
export interface UnitCfg {
  heroId: string
  level: number
  red: number
  /** 自由属性点分配：攻 / 防 / 谋 / 速 */
  points: [number, number, number, number]
  skills: (string | null)[]
  /** 已选特性 id（昂扬/审慎/砥砺等） */
  traitId?: string
  /** 砥砺：攻/防/谋/速 各分配多少点，合计 ≤12 */
  traitAlloc?: [number, number, number, number]
  /** 纵横：目标阵营；精进：属性键 atk/def/strategy/speed */
  traitOption?: string
  /** 精进：选定时的固定加成值（基础属性×5%，之后不随加点变化） */
  traitValue?: number
  /** 已转换的兵种名（如「重步兵」）；未填 = 基础兵种 */
  troop?: string
  /** 该兵种已学的两个通用特性 */
  learned?: (string | null)[]
  /** 宝物：具体品级 + 强化次数 + 固定锻造词条 */
  treasure?: TreasureLoadout
}

/** 已知女性武将（按名字包含匹配，SP/XP 前缀不影响） */
const FEMALE_NAMES = [
  '小乔', '大乔', '骊姬', '关银屏', '冯嫽', '吕姬', '妲己', '孙鲁班', '张宁',
  '胡芳', '何太后', '卫子夫', '周姬', '孙尚香', '张姬', '张春华', '步皇后',
  '王元姬', '王异', '王昭君', '祝融夫人', '董白', '褒姒', '貂蝉', '郭皇后',
  '阴丽华', '马云禄', '黄月英', '甄洛', '卞夫人', '妺喜', '蔡文姬', '西施',
]

export function isFemaleHero(h: Hero): boolean {
  const n = h.name.replace(/^(SP|XP)/, '')
  return FEMALE_NAMES.some(x => n.includes(x))
}

export const FACTION_COLOR: Record<Faction, string> = {
  晋: '#8f6bc4', 魏: '#4a7fc1', 蜀: '#4a9c6d', 吴: '#c1504a', 群: '#b08a4a', 汉: '#c2a24a',
}

export const POS_LABEL: Record<Team, string[]> = {
  atk: ['大营', '中军', '前锋'],
  def: ['前锋', '中军', '大营'],
}

export const LEVEL_MIN = 40
export const LEVEL_MAX = 50
export const RED_MAX = 5

export function heroById(id: string): Hero {
  return HEROES.find(h => h.id === id) ?? HEROES[0]
}

/** 每点红度提供的自由属性点（待确认） */
export const POINTS_PER_RED = 10
/** 每级 1 点自由属性：40 级 40 点、50 级 50 点 */
export const POINTS_PER_LEVEL = 1

/** 兵力 = 40 级基数 9000 + (等级 − 40) × 100 + 红度 × 200 */
export function calcTroops(level: number, red: number): number {
  return 9000 + (level - 40) * 100 + red * 200
}

/**
 * 自由属性点按阈值发放：只有到 10 / 20 / 30 / 40 / 50 级时才多 10 点。
 * 因此 40~49 级都是 40 点，50 级 50 点。
 */
export function totalPoints(level: number, red: number): number {
  const fromLevel = Math.floor(level / 10) * 10
  return fromLevel + red * POINTS_PER_RED
}

/** 属性 = 基础 + 成长×(等级-40) + 自由点。红度只给点数，不自动加成 */
export function calcStats(h: Hero, level: number, points: number[]): [number, number, number, number] {
  // base 是 1 级属性，实际属性 = base + growth × (等级 − 1)
  const t = level - 1
  return h.base.map((b, i) => Math.round(b + h.growth[i] * t + (points[i] ?? 0))) as [number, number, number, number]
}

/** 红度下调后，把超出的点数从后往前收回 */
export function trimPoints(points: number[], total: number): [number, number, number, number] {
  const p = [...points]
  let used = p.reduce((a, b) => a + b, 0)
  for (let i = p.length - 1; i >= 0 && used > total; i--) {
    const cut = Math.min(p[i], used - total)
    p[i] -= cut
    used -= cut
  }
  return p as [number, number, number, number]
}

export function skillById(id: string | null): SkillDef | null {
  if (!id) return null
  return SKILLS.find(s => s.id === id) ?? null
}

export function mainSkillOf(heroId: string): SkillDef {
  const h = heroById(heroId)
  return skillById(h.mainId) ?? { id: h.mainId, name: h.main, type: h.mainKind, desc: '武将主战法，固定携带。' }
}

export const DEFAULT_OURS: UnitCfg[] = [
  { heroId: '0024', level: 50, red: 1, points: [6, 0, 0, 4], skills: ['yinlong_gudan', 'xianqu_tuji', 'dashang_sanjun'] },
  { heroId: '0108', level: 50, red: 0, points: [0, 0, 0, 0], skills: ['huangyi_liuli', 'biqi_fengmang', 'wenjiu_zhanjiang'] },
  { heroId: '0027', level: 48, red: 2, points: [15, 5, 0, 0], skills: ['xuejian_huangsha', 'xiansheng_duoren', 'wenjiu_zhanjiang'] },
]

export const DEFAULT_FOES: UnitCfg[] = [
  { heroId: '0078', level: 49, red: 0, points: [0, 0, 0, 0], skills: ['hubu_guanyou', 'wenjiu_zhanjiang', 'bubu_weiyin'] },
  { heroId: '0033', level: 50, red: 0, points: [0, 0, 0, 0], skills: ['qiji_rufeng', 'fangzhen_tuji', 'bubu_weiyin'] },
  { heroId: '0038', level: 50, red: 0, points: [0, 0, 0, 0], skills: ['moumou_weiwo', 'fanji_zhence', 'jiagong'] },
]
