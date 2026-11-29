// 宝物数据解析与校验（P0）
// 战斗侧只认 TreasureLoadout；这里把它解析成带最终数值的运行时结构。
import { TREASURE_DEFS, FORGE_AFFIXES, type TreasureDefData, type TreasureEffectData } from './treasure-data'
import type { EngineStatus, TreasureLoadout } from './types'

/** 脏数据上限；品级/总次数限制由图鉴负责，这里不额外收紧 */
export const MAX_EFFECT_LEVEL = 10

export interface ResolvedTreasureEffect extends TreasureEffectData {
  /** 已按强化次数折算后的数值；无主数值时为 null */
  finalValue: number | null
  /** 本条实际生效的强化次数（第 3 条固定 0） */
  lv: number
}

export interface ResolvedTreasure {
  id: number
  name: string
  quality: TreasureDefData['quality']
  type: string
  /** 内政宝物不参与战斗 */
  policy: boolean
  effects: ResolvedTreasureEffect[]
  affix?: { name: string; value: number; unit: 'point' | 'percent'; desc: string }
}

/** 校验用：返回错误列表，空数组表示合法 */
export function validateTreasureLoadout(loadout: TreasureLoadout): string[] {
  const errs: string[] = []
  const def = TREASURE_DEFS[loadout?.tierId]
  if (!def) {
    errs.push(`未知宝物 id：${loadout?.tierId}`)
    return errs
  }
  if (!Array.isArray(loadout.lv) || loadout.lv.length !== 3) {
    errs.push('lv 必须是长度 3 的数组')
  } else {
    loadout.lv.forEach((n, i) => {
      if (!Number.isInteger(n) || n < 0 || n > MAX_EFFECT_LEVEL) errs.push(`lv[${i}] 必须是 0–${MAX_EFFECT_LEVEL} 的整数`)
      if (i === 2 && n !== 0) errs.push('第 3 条效果固定，lv[2] 必须为 0')
    })
  }
  if (loadout.forge) {
    const { name, value } = loadout.forge
    if (!def.forgePool.includes(name)) errs.push(`「${name}」不在${def.name}的锻造词条池里`)
    const affix = FORGE_AFFIXES[name]
    if (!affix) errs.push(`未知锻造词条：${name}`)
    else if (!Number.isFinite(value) || value < affix.min - 1e-9 || value > affix.max + 1e-9) {
      errs.push(`${name} 的数值 ${value} 超出 ${affix.min}~${affix.max}`)
    }
  }
  return errs
}

/** 解析成运行时结构；不合法时抛错（UI 侧先用 validate 拿错误列表） */
export function resolveTreasure(loadout: TreasureLoadout): ResolvedTreasure {
  const errs = validateTreasureLoadout(loadout)
  if (errs.length) throw new Error(`宝物配置不合法：${errs.join('；')}`)
  const def = TREASURE_DEFS[loadout.tierId]
  const effects = def.effects.map((e, i) => {
    const lv = e.slot === 3 ? 0 : loadout.lv[i] ?? 0
    const finalValue = e.value === null ? null : clean(e.value * (1 + lv))
    return { ...e, lv, finalValue }
  })
  const affixDef = loadout.forge ? FORGE_AFFIXES[loadout.forge.name] : undefined
  const affix = loadout.forge
    ? { name: loadout.forge.name, value: loadout.forge.value, unit: affixDef?.unit ?? 'point', desc: affixDef?.desc ?? '' }
    : undefined
  return {
    id: def.id,
    name: def.name,
    quality: def.quality,
    type: def.type,
    policy: def.policy,
    effects,
    affix,
  }
}

/** 只清浮点尾差；取整按规则总览 §5 在最终属性/战报统一处理 */
function clean(v: number): number {
  return Number(v.toFixed(4))
}

/** 取宝物的展示名（含品质） */
export function treasureLabel(loadout: TreasureLoadout): string {
  const def = TREASURE_DEFS[loadout.tierId]
  return def ? `${def.name}（${def.quality}）` : `未知宝物 ${loadout.tierId}`
}

export { TREASURE_DEFS, FORGE_AFFIXES }
export type { TreasureDefData, TreasureEffectData }

/* ---------------- P1：状态型效果 → Buff 计划 ---------------- */

export interface TreasureBuffPlan {
  /** 词条名（用于战报：宝物·骁锐） */
  name: string
  status: EngineStatus
  /** 结果文案后缀：攻击属性提高了15.0 */
  desc: string
}

const ATTR: Record<string, string> = { 攻击: 'attack_buff', 防御: 'defense_buff', 谋略: 'strategy_buff', 速度: 'speed_buff' }
const ATTR_CN: Record<string, string> = { attack_buff: '攻击', defense_buff: '防御', strategy_buff: '谋略', speed_buff: '速度' }
const pct = (v: number) => Math.round(v * 10) / 10

function attrStatus(type: string, v: number, percent: boolean): EngineStatus {
  return { type, amount: v, percent, remaining: 999 }
}
function attrDesc(type: string, v: number, percent: boolean): string {
  return `${ATTR_CN[type]}属性提高了${percent ? pct(v) + '%' : v}`
}

/** 解析「攻击、谋略属性提高」里的属性列表 */
function attrsOf(text: string): string[] {
  const head = text.split('属性提高')[0]
  return head.split('、').map(s => ATTR[s.trim()]).filter(Boolean)
}

/**
 * 把一件已解析宝物编译成开局 Buff。
 * P1 只覆盖状态型；条件/计数/限时类在 P2 另行钩子处理。
 */
export function treasureBuffs(rt: ResolvedTreasure, ctx: { cost: number; female?: boolean }): TreasureBuffPlan[] {
  const out: TreasureBuffPlan[] = []
  const add = (name: string, status: EngineStatus, desc: string) => out.push({ name, status, desc })

  const one = (name: string, e: { value: number | null; unit: 'point' | 'percent'; text: string }) => {
    const v = e.value ?? 0
    const isPct = e.unit === 'percent'
    const t = e.text

    switch (name) {
      case '骁锐':
        add(name, attrStatus('attack_buff', v, isPct), attrDesc('attack_buff', v, isPct)); return
      case '稳固':
        add(name, attrStatus('defense_buff', v, isPct), attrDesc('defense_buff', v, isPct)); return
      case '天资':
        add(name, attrStatus('strategy_buff', v, isPct), attrDesc('strategy_buff', v, isPct)); return
      case '灵动':
        add(name, attrStatus('speed_buff', v, isPct), attrDesc('speed_buff', v, isPct)); return

      case '英才': {
        for (const type of attrsOf(t)) add(name, attrStatus(type, v, isPct), attrDesc(type, v, isPct))
        return
      }
      case '明镜': {
        add(name, attrStatus('strategy_buff', v, false), attrDesc('strategy_buff', v, false))
        if (ctx.cost < 3) {
          const extra = 1.5
          add(name, attrStatus('defense_buff', extra, false), `初始统率低于3，防御属性提高了${extra}`)
        }
        return
      }

      // ── 增伤 ──
      case '亢厉': {
        const skills = t.includes('主动及追击') ? ['active', 'pursuit'] : t.includes('追击') ? ['pursuit'] : ['active']
        const main = t.includes('主战法')
        const dmgType = t.includes('攻击伤害') ? 'physical' : t.includes('策略伤害') ? 'strategy' : undefined
        add(name, { type: 'damage_boost', amount: v / 100, dmgType, skillTypes: skills, mainSkillOnly: main, remaining: 999 },
          `造成的${skills.includes('active') ? '主动' : ''}${skills.includes('pursuit') ? '追击' : ''}${dmgType ? (dmgType === 'physical' ? '攻击' : '策略') : ''}伤害提高了${pct(v)}%`)
        return
      }
      case '无畏':
        add(name, { type: 'damage_boost', amount: v / 100, skillTypes: ['pursuit'], remaining: 999 }, `造成的追击战法伤害提高了${pct(v)}%`); return
      case '至策':
        add(name, { type: 'damage_boost', amount: v / 100, skillTypes: ['active'], remaining: 999 }, `造成的主动战法伤害提高了${pct(v)}%`); return
      case '陷阵': {
        const rounds = t.includes('前4回合') ? 4 : 999
        add(name, { type: 'damage_boost', amount: v / 100, dmgType: 'physical', attackOnly: true, remaining: rounds },
          `造成的普通攻击伤害提高了${pct(v)}%`); return
      }
      case '勇猛':
        add(name, { type: 'damage_boost', amount: v / 100, dmgType: 'physical', remaining: 999 }, `造成的攻击伤害提高了${pct(v)}%`); return
      case '妙算':
        add(name, { type: 'damage_boost', amount: v / 100, dmgType: 'strategy', skillTypes: ['active'], remaining: 999 },
          `主动战法造成的策略伤害提高了${pct(v)}%`); return
      case '睚眦':
        add(name, { type: 'damage_boost', amount: v / 100, dotTypes: ['panic', 'sorcery', 'burning', 'ignite'], remaining: 999 },
          `恐慌、妖术、燃烧、火攻伤害提高了${pct(v)}%`); return
      case '炎势':
        add(name, { type: 'damage_boost', amount: v / 100, dotTypes: ['ignite', 'burning'], remaining: 999 },
          `火攻、燃烧伤害提高了${pct(v)}%`); return
      case '驱火':
        add(name, { type: 'damage_boost', amount: v / 100, dotTypes: ['burning', 'ignite'], remaining: 999 },
          `燃烧及火攻伤害提高了${pct(v)}%`); return
      case '炫惑':
        add(name, { type: 'damage_boost', amount: v / 100, dotTypes: ['panic', 'sorcery'], remaining: 999 },
          `恐慌及妖术伤害提高了${pct(v)}%`); return
      case '盛气':
        add(name, { type: 'damage_boost', amount: v / 100, dmgType: 'physical', remaining: 2 }, `前2回合造成的攻击伤害提高了${pct(v)}%`); return
      case '机先':
        add(name, { type: 'damage_boost', amount: v / 100, dmgType: 'strategy', charges: 2 }, `前2次策略伤害提高了${pct(v)}%`); return

      // ── 减伤 ──
      case '不移': {
        const dmgType = t.includes('攻击伤害') ? 'physical' : undefined
        add(name, { type: 'damage_reduce', amount: v / 100, dmgType, remaining: 999 },
          `受到的${dmgType ? '攻击' : '所有'}伤害降低了${pct(v)}%`); return
      }
      case '坚忍':
        add(name, { type: 'damage_reduce', amount: v / 100, skillTypes: ['active'], remaining: 999 }, `受到的主动战法伤害降低了${pct(v)}%`); return
      case '强韧':
        add(name, { type: 'damage_reduce', amount: v / 100, attackOnly: true, remaining: 999 }, `受到的普通攻击伤害降低了${pct(v)}%`); return
      case '先知':
        add(name, { type: 'damage_reduce', amount: v / 100, dmgType: 'strategy', remaining: 999 }, `受到的策略伤害降低了${pct(v)}%`); return
      case '沉稳':
        add(name, { type: 'damage_reduce', amount: v / 100, skillTypes: ['command'], remaining: 999 }, `受到的指挥战法伤害降低了${pct(v)}%`); return
      case '戒备':
        add(name, { type: 'damage_reduce', amount: v / 100, remaining: 2 }, `前2回合受到的所有伤害降低了${pct(v)}%`); return

      // ── 无视 ──
      case '破敌':
        add(name, { type: 'ignore_def', amount: v / 100, dmgType: 'physical', remaining: 999 }, `造成的攻击伤害无视目标${pct(v)}%的防御属性`); return
      case '颖悟':
        add(name, { type: 'ignore_def', amount: v / 100, dmgType: 'strategy', remaining: 999 }, `造成的策略伤害无视目标${pct(v)}%的谋略属性`); return

      // ── 距离 ──
      case '穿杨':
        add(name, { type: 'range_buff', amount: v, remaining: 999 }, `攻击距离提高了${v}`); return
      case '豪纵':
        add(name, { type: 'skill_range_buff', amount: v, remaining: 999 }, `主动主战法的战法距离提高了${v}`); return

      // ── 治疗 ──
      case '抖擞':
        add(name, { type: 'heal_boost', amount: v / 100, remaining: 999 }, `受到的恢复效果提高了${pct(v)}%`); return
      case '仁心':
        add(name, { type: 'heal_out', amount: v / 100, remaining: 999 }, `造成的恢复效果提高了${pct(v)}%`); return
      case '矜节':
        if (!ctx.female) return
        add(name, { type: 'heal_out', amount: v / 100, remaining: 999 }, `造成的恢复效果提高了${pct(v)}%`); return

      case '艮止':
        add(name, { type: 'self_cowardice', kind: 'control', amount: 0, remaining: 999 }, `无法普通攻击`)
        add(name, { type: 'strategy_buff', amount: v, percent: false, remaining: 999 }, `谋略属性提高了${v}`)
        return

      // ── 发动率 ──
      case '机敏':
        add(name, { type: 'trigger_boost', amount: v / 100, mainSkillOnly: true, remaining: 999 }, `主战法发动率提高了${pct(v)}%`); return
      case '奔袭':
        add(name, { type: 'trigger_boost', amount: v / 100, skillTypes: ['pursuit'], remaining: 999 }, `追击战法发动率提高了${pct(v)}%`); return
      case '熟虑':
        add(name, { type: 'trigger_boost', amount: v / 100, skillTypes: ['active'], mainSkillOnly: true, preparedOnly: true, remaining: 999 },
          `需要准备的主动主战法发动率提高了${pct(v)}%`); return

      // ── 援护 ──
      case '护主':
        add(name, { type: 'cover', amount: 1, remaining: 2, coverPos: '大营' }, `前2回合援护我军大营`); return

      case '识破':
        add(name, { type: 'ignore_evasion', skillTypes: ['active', 'pursuit'], mainSkillOnly: true, remaining: v },
          `前${v}回合主动及追击主战法伤害无视规避`); return

      case '谋断':
        add(name, { type: 'jump_prep', amount: 1, turns: 1, mainSkillOnly: true, skipFirst: 1, charges: 1, remaining: 999 },
          `第2次需要准备的主动主战法跳过1回合准备`); return

      default:
        return
    }
  }

  for (const e of rt.effects) {
    one(e.name, { value: e.finalValue, unit: e.unit, text: e.text })
  }
  if (rt.affix) {
    const a = rt.affix
    one(a.name, { value: a.value, unit: a.unit, text: a.desc })
  }
  return out
}
