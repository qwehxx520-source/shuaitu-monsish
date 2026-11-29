export interface EngineStatus {
  type: string
  duration?: number | number[]
  rate?: number | number[]
  amount?: number | number[]
  hitChance?: number | number[]
  chance?: number | number[]
  [k: string]: unknown
}

export interface EngineEffect {
  kind: string
  rate?: number | number[]
  growthRate?: number | number[]
  /** 多段攻击的段数（数字或区间） */
  repeats?: number | number[]
  /** 逐段线性增量（百分点）：第 i 段 = rate + i×ratePerRepeat */
  ratePerRepeat?: number
  /** 逐段等比乘数：第 i 段 = rate × rateMulPerRepeat^i（可与 ratePerRepeat 叠加） */
  rateMulPerRepeat?: number
  /** 士气分支：按谁的士气判定（缺省 caster） */
  by?: 'caster' | 'target'
  /** 士气分支：与自身士气比较（目标不低于自身 → high） */
  compareTo?: 'caster'
  /** 士气分支阈值：>= 为 high（缺省 100） */
  threshold?: number
  /** 段级目标：排除自己（友军分支） */
  excludeSelf?: boolean
  strategyScaled?: boolean
  chance?: number | number[]
  status?: EngineStatus | EngineStatus[]
  targetMode?: string
  targetSide?: string
  output?: EngineEffect[]
  [k: string]: unknown
}

export interface EngineBlock {
  [k: string]: unknown
  victim?: string
  casterPositions?: string[]
  requirePositions?: string[]
  output?: EngineEffect[]
  rate?: number | number[]
  chance?: number | number[]
  applyTo?: string
  maxTriggers?: number
  firstGuaranteed?: boolean
  oddRounds?: boolean
  evenRounds?: boolean
  startRound?: number
  endRound?: number
}

export type SkillKind = 'active' | 'pursuit' | 'command' | 'passive'

export interface EngineSkill {
  /** 其余字段原样保留（黑名单策略），引擎按需读取 */
  [k: string]: unknown
  id: string
  name: string
  type: SkillKind
  prepare?: boolean
  range?: number
  triggerRate?: number
  targetMode?: string
  targetSide?: string
  phase?: string
  roundTrigger?: string
  timing?: string
  output: EngineEffect[]
  initialOutput?: EngineEffect[]
  commandImmune?: boolean
  delayedOutput?: { atRound?: number; output?: EngineEffect[] }
  delayedOutputs?: { atRound?: number; output?: EngineEffect[] }[]
  roundRepeat?: { startRound?: number; endRound?: number; rate?: number | number[]; [k: string]: unknown }
  onHurt?: EngineBlock
  roundStartRepeat?: EngineBlock
  roundStartChance?: EngineBlock
  afterActive?: EngineBlock
  onActiveAttempt?: EngineBlock
  onPursuitAttempt?: EngineBlock
  roundEndOutput?: EngineBlock
  onBasicHit?: EngineBlock
  onDotReceived?: EngineBlock
  onHeal?: EngineBlock
  afterEnemyAct?: EngineBlock
  hurtEvery?: EngineBlock
  healOnDamage?: EngineBlock
  lastActStrike?: EngineBlock
  afterAct?: EngineBlock
  allyDealStack?: EngineBlock
}

/** 战斗侧使用的宝物词条（已解析数值） */
export interface TreasureHookItem {
  name: string
  value: number
  unit: 'point' | 'percent'
  text: string
  numbers: number[]
}

/** 武将身上的宝物（存进 UnitCfg / TeamPreset / UnitSeed） */
export interface TreasureLoadout {
  /** 具体宝物 id（对应某一品级） */
  tierId: number
  /** 三条效果的强化次数，第三条固定 0 */
  lv: [number, number, number]
  /** 锻造词条：名字 + 预设里固定的数值 */
  forge?: { name: string; value: number }
}
