import type { EngineEffect } from './types'

export interface CounterCfg {
  key: string
  max: number
  /** 战斗开始时初始化层数 */
  initial?: number
  persist?: boolean
  bump: Record<string, number>
  /** 该事件发生时层数直接清零 */
  resetOn?: 'dealDamage' | 'takeDamage' | 'activeDamage'
  effect: (n: number) => EngineEffect[]
  onTake?: (n: number) => EngineEffect[]
}

/** 追加（进阶）效果：满足条件才额外生效 */
export interface AwakeRule {
  /** 我军三人同阵营 / 同兵种 */
  sameSide?: 'faction' | 'troop'
  /** 佩戴者姓名需包含 */
  hero?: string
  /** 佩戴者阵营需等于 */
  faction?: string
  /** 生效时追加的效果 */
  output?: EngineEffect[]
  /** 特殊标记（挂成状态由引擎识别） */
  flags?: ('ignore_troop_counter' | 'block_heal' | 'uncleansable')[]
}

/**
 * 追加效果表：默认按基础描述运行，满足条件时才追加。
 */
export const AWAKE_RULES: Record<string, AwakeRule> = {
  // 人中吕布：佩戴者是吕布；本战法伤害无视兵种相克
  renzhonglvbu: { hero: '吕布', flags: ['ignore_troop_counter'] },
  // 正始之变：我军3人同阵营；犹豫效果无法被清除
  zhengshi_zhibian: { sameSide: 'faction', flags: ['uncleansable'] },
  // 凤仪亭：我军3人兵种相同；伤害加成 20%→25%，期间自身不能回血
  fengyiting: {
    sameSide: 'troop',
    output: [{ kind: 'inflict_status', target: 'self', status: { type: 'damage_boost', rate: 0.05, duration: 999 } }],
    flags: ['block_heal'],
  },
  // 七擒七纵 / 当阳桥 / 桃园结义 / 汜水关 / 鼎足江东 / 威震逍遥 / 河内世泽 / 定军山：机制待补
}

export interface SkillPatch {
  /** 跳过战法自带的延迟结算（改由行动时判定） */
  skipDelayed?: boolean
  /** 延迟伤害改为「敌方行动时」触发 */
  delayedAtEnemyAct?: boolean
  /** 覆盖战法的每回合重复配置 */
  roundRepeat?: { startRound?: number; endRound?: number; rate?: number | number[]; targetMode?: string }
  /** 通用计数器（可多条） */
  counter?: CounterCfg | CounterCfg[]
  /** 三类事件成功后触发，随机选一个分支 */
  onEvent?: {
    events: ('basicAttack' | 'active' | 'pursuit')[]
    branches: EngineEffect[][]
  }
  /** 行动时按回合段执行 */
  onActSegments?: { startRound?: number; endRound?: number; rate?: number; output?: EngineEffect[] }[]
  /** 主战法必须带伤害效果才生效 */
  requireMainDamage?: boolean
  /** 只有处于这些站位时才生效 */
  requirePositions?: string[]
  /** 每回合行动时治疗，按回合提升次数 */
  turnHeal?: { rate?: number; schedule?: number[] }
  /** 攻心：造成伤害后按比例回血 */
  healOnDamage?: { healRate?: number; maxTriggers?: number; selfOnly?: boolean; startRound?: number }
  /** 发动主动战法后触发 */
  afterActive?: EngineEffect[]
  /** 自己造成伤害后触发 */
  onDealDamage?: { rate: number; output?: EngineEffect[]; branches?: EngineEffect[][] }
  /** 受到伤害时触发（可多条，支持条件） */
  onHurt?: {
    rate: number
    output: EngineEffect[]
    applyTo?: 'source' | 'self'
    when?: 'sourceTaunted'
    /** 只对指定距离内的来源生效 */
    maxDistance?: number
  }[]
  /** 兵力阈值：低于任一比例时，本次行动发动率 +boost（每次行动重算，不叠加） */
  hpBoost?: { thresholds: number[]; boost: number }
  /** 时机迁移：原本挂在回合开始的被动，改为该武将行动时触发 */
  timingShift?: 'turn'
  /** 屏蔽数据自带的回合开始块 */
  suppressRoundStart?: boolean
  /** 自己行动开始时触发 */
  onTurnStart?: { rate: number; until?: number; output: EngineEffect[] }
  /** 指定回合区间的回合开始效果 */
  roundStart?: { output: EngineEffect[]; from?: number; to?: number }
  /** 整段替换战法效果 */
  output?: EngineEffect[]
  /** 追加效果 */
  extra?: EngineEffect[]
}

/**
 * 战法修正表：覆盖数据与官方文案不一致的地方。
 * 来源：《战法效果-校对表》里用户逐条批注的内容。
 */
export const SKILL_PATCHES: Record<string, SkillPatch> = {
  // ---- 时机迁移：描述为「每回合行动时」的被动，从回合开始改到该武将行动时 ----
  jishi: { timingShift: 'turn' },
  bingwu_changshi: { timingShift: 'turn' },
  jiangmen_youjiang: { timingShift: 'turn' },
  xuefen_duanbing: { timingShift: 'turn' },
  duanshou_henu: { timingShift: 'turn' },

  // 敛众定气：数据漏了「50% 几率免疫围困 2 回合」
  lianzhong_dingqi: {
    extra: [{ kind: 'inflict_status', chance: 0.5, status: { type: 'siege_immune', duration: 2 } }],
  },

  // 胜负先征：每回合自身行动时（不是回合开始）
  shengfu_xianzheng: {
    timingShift: 'turn',
  },

  // 逆谋：数据只写了减伤，漏了「造成攻击伤害时恢复伤害值 50%」
  nimou: {
    healOnDamage: { healRate: 50, selfOnly: true },
  },

  // 血溅黄砂：数据只写了增伤，漏了「使自身犹豫」
  xuejian_huangsha: {
    // 自残式犹豫：无法发动主动战法，且不可被移除
    extra: [{ kind: 'inflict_status', target: 'self', status: { type: 'self_hesitation', duration: 999 } }],
  },

  // 青囊秘要：治疗效果属于「休整」，不是一次性治疗
  qingnang_miyao: {
    output: [
      { kind: 'inflict_status', target: 'self', status: { type: 'rest', rate: 150, duration: 999 } },
    ],
  },

  // 三军齐出：90% 几率获得分兵，伤害率 70%，持续 1 回合；时机为「行动时」
  sanjun_qichu: {
    timingShift: 'turn',
    output: [
      { kind: 'inflict_status', target: 'self', chance: 0.9, status: { type: 'split', rate: 70, duration: 1 } },
    ],
  },

  // 红颜铁骑：连击持续到战斗结束
  hongyan_tieqi: {
    output: [
      { kind: 'inflict_status', target: 'self', status: { type: 'attack_buff', amount: 50, duration: 999 } },
      { kind: 'inflict_status', target: 'self', status: { type: 'combo', duration: 999 } },
    ],
  },

  // 裸衣鏖战：数据缺「攻击 -15% 永久」，补在攻击最高的敌军身上；触发时机为「行动时」
  luoyi_aozhan: {
    timingShift: 'turn',
  },

  // 舍身卫主：前 3 回合由携带者承担敌军对友军的攻击伤害
  //   （原始数据的 output 是一段 120% 伤害，属于误录，这里整段替换）
  sheshen_weizhu: {
    requirePositions: ['前锋', '中军'],
    output: [
      { kind: 'grant_cover', duration: 3 },
    ],
    onHurt: [
      {
        rate: 0.6,
        applyTo: 'source',
        maxDistance: 2,
        output: [{ kind: 'physical_damage', rate: 120 }],
      },
    ],
  },

  // 不动如山：属性变化持续到战斗结束（数据写的是 1 回合）
  budong_rushan: {
    timingShift: 'turn',
    output: [
      { kind: 'remove_debuffs', target: 'self' },
      { kind: 'inflict_status', target: 'self', status: { type: 'defense_buff', amount: 100, duration: 999 } },
      { kind: 'inflict_status', target: 'self', status: { type: 'strategy_buff', amount: 25, duration: 999 } },
    ],
  },

  // 以诱待来：受到伤害时 50% 给伤害来源施加挑衅
  //   （数据里是空效果；「受到挑衅者伤害时恢复 150%」还需要条件判定，暂未接入）
  yiyou_dailai: {
    onHurt: [
      // 受到伤害时 50% 给来源挂挑衅
      { rate: 0.5, applyTo: 'source', output: [{ kind: 'inflict_status', status: { type: 'taunt', duration: 1 } }] },
      // 受到「被我挑衅的人」伤害时，恢复 150%（立即型急救）
      { rate: 1, applyTo: 'self', when: 'sourceTaunted', output: [{ kind: 'heal', rate: 150, target: 'self' }] },
    ],
  },

  // 垒实迎击：受普攻前 50% 回血 200% 并获得规避
  leishi_yingji: {
    onHurt: [
      {
        rate: 0.5,
        applyTo: 'self',
        output: [
          { kind: 'heal', rate: 200, target: 'self' },
          { kind: 'inflict_status', target: 'self', status: { type: 'evasion', duration: 1 } },
        ],
      },
      {
        rate: 0.5,
        applyTo: 'self',
        output: [
          { kind: 'remove_by_source_skill_type', target: 'self', skillTypes: ['active', 'pursuit'], debuffsOnly: true },
        ],
      },
    ],
    roundStart: {
      output: [{ kind: 'grant_cover', chance: 0.5, duration: 1 }],
    },
  },

  // 令无空悬第二段：每次试图发动主动战法 +30%（最多 4 层），
  // 作用于下一个主动战法的伤害，生效后全部归零
  lingwu_kongxuan: {
    timingShift: 'turn',
    counter: {
      key: 'ls', max: 4, persist: false,
      bump: { activeAttempt: 1 },
      resetOn: 'activeDamage',
      effect: (n) => (n > 0
        ? [{ kind: 'inflict_status', target: 'self', status: { type: 'damage_boost', rate: 0.3 * n, duration: 999, skillTypes: ['active'] } }]
        : []),
    },
  },

  // 枭雄：准备回合挂「自残式犹豫」；之后每回合行动开始时 90% 获得洞察
  xiaoxiong: {
    suppressRoundStart: true,
    output: [
      { kind: 'inflict_status', target: 'self', status: { type: 'self_hesitation', duration: 4 } },
    ],
    onTurnStart: {
      rate: 0.9,
      until: 4,
      output: [
        { kind: 'inflict_status', target: 'self', status: { type: 'insight', duration: 1 } },
      ],
    },
  },

  // 白衣渡江：怯战按 1-2 回合重复；第 3 回合的伤害改为「敌军行动时」触发
  baiyi_dujiang: {
    roundRepeat: { startRound: 1, endRound: 2, rate: 1, targetMode: 'group' },
    skipDelayed: true,
    delayedAtEnemyAct: true,
  },

  // 皇裔流离：指挥回合施加，治疗量当场确定，受击时 50% 回血，每生效 3 次 +5%
  huangyi_liuli: {
    output: [
      { kind: 'grant_heal_on_hit', targetMode: 'all', targetSide: 'ally',
        rate: 50, healRate: 68, growthRate: 0.6, every: 3, increment: 5 },
    ],
  },

  // 千里单骑：回血属于攻心（按造成伤害的 30% 回复），不是治疗
  qianli_danqi: {
    output: [{ kind: 'physical_damage', rate: 200 }],
    healOnDamage: { healRate: 30 },
  },

  // 反计之策：距离4内敌军群体2目标；首回合行动时 100% 犹豫；前3回合主动战法伤害大幅降低
  fanji_zhence: {
    output: [
      { kind: 'inflict_status', targetMode: 'group', groupCount: 2, status: { type: 'hesitation_pending', duration: 3 } },
      { kind: 'inflict_status', targetMode: 'group', groupCount: 2, status: { type: 'damage_boost', rate: -999, duration: 3, skillTypes: ['active'] } },
    ],
  },

  // 巾帼战阵：无法进行普通攻击（自残式怯战，不可移除）
  jinguo_zhanzhen: {
    extra: [{ kind: 'inflict_status', target: 'self', status: { type: 'self_cowardice', duration: 999 } }],
  },

  // 言出必克：每回合行动时 60% 为友军承担一次 50% 策略伤害
  yanchu_bike: {
    onActSegments: [
      { startRound: 1, endRound: 8, output: [
        { kind: 'inflict_status', target: 'self', chance: 0.6,
          status: { type: 'damage_absorb', rate: 0.5, damageKind: 'strategy', charges: 1, duration: 1 } },
      ] },
    ],
  },

  // 僭号天子：玉玺承担我军全体 32% 伤害
  jianhao_tianzi: {
    output: [
      { kind: 'inflict_status', target: 'self',
        status: { type: 'damage_absorb', rate: 0.32, duration: 999, seal: true } },
    ],
  },

  // 鸾凤和鸣：我军全体获得「控制扩散」——施加控制时额外多一个目标
  luanfeng_heming: {
    timingShift: 'turn',
    output: [
      { kind: 'inflict_status', targetMode: 'all', targetSide: 'ally', status: { type: 'control_spread', duration: 999 } },
    ],
  },

  // 三军夺帅：普攻 / 主动 / 追击成功后，二选一
  //   A：对距离 5 内单体 180% 攻击，自身攻击 +10（叠加，持续到战斗结束）
  //   B：对敌军 2 目标 100% 策略攻击，目标谋略 -5（叠加，持续到战斗结束）
  sanjun_duoshuai: {
    onEvent: {
      events: ['basicAttack', 'active', 'pursuit'],
      branches: [
        [
          { kind: 'physical_damage', rate: 180, targetMode: 'random_single', range: 5 },
          { kind: 'inflict_status', target: 'self', status: { type: 'attack_buff', amount: 10, duration: 999, stack: true } },
        ],
        [
          { kind: 'strategy_damage', rate: 100, targetMode: 'group', groupCount: 2, strategyScaled: true },
          { kind: 'inflict_status', targetMode: 'group', groupCount: 2, status: { type: 'strategy_buff', amount: -5, duration: 999, stack: true } },
        ],
      ],
    },
  },

  // 京观垒冢：造成伤害后 70% 几率对敌军群体再来一发 200%（攻击或策略二选一）
  jingguan_leizhong: {
    onDealDamage: {
      rate: 0.7,
      // 额外一次，打的是刚刚受伤的那个目标
      branches: [
        [{ kind: 'physical_damage', rate: 200 }],
        [{ kind: 'strategy_damage', rate: 200 }],
      ],
    },
  },

  // 甚陷不惧：兵力低于 90/70/50/30% 时，下次行动主战法发动率 +50%
  shenxian_bujv: {
    hpBoost: { thresholds: [90, 70, 50, 30], boost: 0.5 },
    requireMainDamage: true,
  },

  // 奉令护蜀：友军发动主动/追击/普攻后，自身普攻伤害 +35%、受伤 -20%，各最多 5 层
  fengling_hushu: {
    counter: [
      // 增伤：出手一次后全部清空
      {
        key: 'fb', max: 5, persist: false, bump: { allyActive: 1 }, resetOn: 'dealDamage',
        effect: (n) => (n > 0
          ? [{ kind: 'inflict_status', target: 'self', status: { type: 'damage_boost', damageType: 'physical', rate: 0.35 * n, duration: 999 } }]
          : []),
      },
      // 减伤：挨打一次后全部清空
      {
        key: 'fr', max: 5, persist: false, bump: { allyActive: 1 }, resetOn: 'takeDamage',
        effect: (n) => (n > 0
          ? [{ kind: 'inflict_status', target: 'self', status: { type: 'damage_reduce', rate: 0.2 * n, duration: 999 } }]
          : []),
      },
    ],
  },

  // 百战无怯：造成伤害 n+1、受到伤害 n-1（0~3），减伤 = 20% × n，递减时回血 200%
  baizhan_wuqie: {
    counter: {
      key: 'n',
      max: 3,
      initial: 3,
      persist: true,
      bump: { dealDamage: 1, takeDamage: -1 },
      effect: (n) => (n > 0
        ? [{ kind: 'inflict_status', target: 'self', status: { type: 'damage_reduce', rate: 0.2 * n, duration: 999 } }]
        : []),
      onTake: (n) => (n > 0 ? [{ kind: 'heal', rate: 200, target: 'self' }] : []),
    },
  },

  // 霸王渡江：每次造成攻击伤害，生效几率 +3%，最多 5 层
  bawang_dujiang: {
    timingShift: 'turn',
    counter: {
      key: 'p',
      max: 5,
      persist: true,
      bump: { dealDamage: 1 },
      effect: (n) => (n > 0
        ? [{ kind: 'inflict_status', target: 'self', status: { type: 'effect_chance', rate: 0.03 * n, duration: 999 } }]
        : []),
    },
  },

  // 健卒不殆：受伤前 50% 使本次伤害降低 50%，并获得 40% 反击（持续整场）
  jianzu_budai: {
    output: [
      { kind: 'inflict_status', target: 'self', status: { type: 'damage_cut', rate: 0.5, duration: 999, hitChance: 0.5 } },
      { kind: 'inflict_status', target: 'self', status: { type: 'counter', rate: 40, duration: 999 } },
    ],
  },

  // 胜敌益强：每回合行动时恢复 120%（数据里是空效果）
  shengdi_yiqiang: {
    output: [],
    turnHeal: { rate: 120, schedule: [2, 4, 6] },
  },

  // 先声夺人：仅前三回合，每回合 60% 独立获得连击/分兵，并附带一次物攻；时机为「行动时」
  xiansheng_duoren: {
    timingShift: 'turn',
    output: [],
    roundStart: {
      from: 1, to: 3,
      output: [
        { kind: 'inflict_status', target: 'self', chance: 0.6, status: { type: 'combo', duration: 1 } },
        { kind: 'inflict_status', target: 'self', chance: 0.6, status: { type: 'split', rate: 70, duration: 1 } },
        { kind: 'physical_damage', chance: 0.6, rate: 110, targetMode: 'random_single' },
      ],
    },
  },

  // 擅兵不寡：每回合恢复 180%（休整），另有 30% 几率额外恢复 300%（持续型急救）
  shanbing_bugua: {
    output: [
      { kind: 'inflict_status', target: 'self', status: { type: 'rest', rate: 180, duration: 999 } },
      { kind: 'inflict_status', target: 'self', chance: 0.3, status: { type: 'first_aid', rate: 300, duration: 1 } },
    ],
  },
}
