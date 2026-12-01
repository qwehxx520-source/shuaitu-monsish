/** 战报事件：引擎只产出结构化数据，文案由 logrender.ts 生成 */

export interface DamageEvent {
  type: 'damage'
  /** 受伤方 */
  toName: string
  /** 实际损失 */
  amount: number
  /** 结算后剩余兵力 */
  hpAfter: number
  /** 来源（可为空：设施/状态伤害） */
  fromName?: string
  /** 造成的战法名（普攻时为 普通攻击） */
  skill?: string
  /** 战法类型：basic/active/pursuit/passive/command */
  skillType?: string
  /** 伤害性质：physical/strategy */
  damageKind?: string
}

export interface DamageModifierEvent {
  type: 'damage_modifier'
  /** 结算方（攻击者/施法者） */
  unitName: string
  /** 这次伤害/治疗的称呼：攻击伤害 / 策略伤害 / 妖术伤害… */
  kindLabel: string
  /** 无任何增减伤 */
  none?: boolean
  /** 提升或降低 */
  direction?: 'up' | 'down'
  /** 合计百分比（正数，如 61 表示 61%） */
  totalPct?: number
}

export interface HealEvent {
  type: 'heal'
  /** 治疗来源武将（攻心/受击回血时可能与受疗者相同） */
  fromName: string
  /** 受疗者 */
  toName: string
  /** 战法名（受击回血为触发它的战法） */
  skill: string
  amount: number
  hpAfter: number
  /** skill=战法治疗；lifesteal=攻心；trait=受击回血 */
  source: 'skill' | 'lifesteal' | 'trait'
}

export interface StatusApplyEvent {
  type: 'status_apply'
  /** 施加者（无来源时省略） */
  fromName?: string
  /** 战法名（无来源时省略） */
  skill?: string
  /** 被施加者 */
  toName: string
  /** 状态中文名，如「犹豫」「混乱」；纯施加确认时省略 */
  status?: string
  /** 持续回合 */
  rounds?: number
  /** 「效果已施加」类确认 */
  applied?: boolean
  /** 保护次数（如 7 次） */
  charges?: number
  /** 预备效果 */
  prep?: boolean
  /** 持续回合（显示为「持续N回合」） */
  duration?: number
}

export interface StatusExpireEvent {
  type: 'status_expire'
  unitName: string
  /** 来源战法 */
  skill: string
  /** 状态中文名 */
  status: string
}

export interface TriggerChanceEvent {
  type: 'trigger_chance'
  unitName: string
  skill: string
  /** 当前发动率（百分比整数） */
  chance: number
}

export interface TriggerFailEvent {
  type: 'trigger_fail'
  unitName: string
  skill: string
}

export interface EffectChanceEvent {
  type: 'effect_chance'
  unitName: string
  skill: string
  /** 生效几率（百分比整数） */
  chance: number
}

export interface EffectNoneEvent {
  type: 'effect_none'
  unitName: string
  skill: string
}

export interface RemoveEffectEvent {
  type: 'remove_effect'
  unitName: string
  /** 被移除的效果名（可能多个，用「、」连接） */
  removed: string
}

export interface RemoveNoneEvent {
  type: 'remove_none'
  unitName: string
}

/** 长尾文案：沿用 logtext 里的模板（key=Mxxx），参数原样传入 */
export interface LineEvent {
  type: 'line'
  key: string
  params: unknown[]
}

export type BattleEvent =
  | DamageEvent | DamageModifierEvent | HealEvent
  | StatusApplyEvent | StatusExpireEvent
  | TriggerChanceEvent | TriggerFailEvent
  | EffectChanceEvent | EffectNoneEvent
  | RemoveEffectEvent | RemoveNoneEvent
  | LineEvent
