import * as LOG from './logtext'
import type {
  BattleEvent, DamageEvent, DamageModifierEvent, HealEvent,
  StatusApplyEvent, StatusExpireEvent, TriggerChanceEvent, TriggerFailEvent,
  EffectChanceEvent, EffectNoneEvent, RemoveEffectEvent, RemoveNoneEvent, LineEvent,
} from './events'

/** 伤害：与旧文案逐字一致 */
function renderDamage(ev: DamageEvent): string[] {
  return [`【${ev.toName}】损失${ev.amount}兵力(${ev.hpAfter})`]
}

/** 增减伤合计行 */
function renderDamageModifier(ev: DamageModifierEvent): string[] {
  if (ev.none) return [`【${ev.unitName}】该次${ev.kindLabel}未受增减伤影响`]
  return [`【${ev.unitName}】该次${ev.kindLabel}共计${ev.direction === 'up' ? '提升' : '降低'}${ev.totalPct}%`]
}

/** 治疗 */
function renderHeal(ev: HealEvent): string[] {
  if (ev.source === 'lifesteal') {
    return [`【${ev.fromName}】的【${ev.skill}】攻心，恢复了${ev.amount}兵力(${ev.hpAfter})`]
  }
  return [`【${ev.fromName}】的【${ev.skill}】使【${ev.toName}】恢复了${ev.amount}兵力(${ev.hpAfter})`]
}

/** 状态施加 */
function renderStatusApply(ev: StatusApplyEvent): string[] {
  if (ev.applied) {
    if (ev.prep) return [`【${ev.toName}】的【${ev.skill}】预备效果已施加`]
    if (ev.charges != null) return [`【${ev.toName}】的【${ev.skill}】已施加（${ev.charges}次保护）`]
    if (ev.duration != null) return [`【${ev.toName}】的【${ev.skill}】效果已施加（持续${ev.duration}回合）`]
    return [`【${ev.toName}】的【${ev.skill}】效果已施加`]
  }
  const lead = ev.fromName && ev.skill ? `【${ev.fromName}】的【${ev.skill}】使` : ''
  const tail = ev.rounds != null ? `状态（${ev.rounds}回合）` : '状态'
  return [`${lead}【${ev.toName}】陷入【${ev.status}】${tail}`]
}

/** 状态失效 */
function renderStatusExpire(ev: StatusExpireEvent): string[] {
  return [`【${ev.unitName}】来自【${ev.skill}】的【${ev.status}】效果已失效`]
}

/** 发动率显示 */
function renderTriggerChance(ev: TriggerChanceEvent): string[] {
  return [`【${ev.unitName}】的【${ev.skill}】当前发动率为${ev.chance}%`]
}

/** 未发动 */
function renderTriggerFail(ev: TriggerFailEvent): string[] {
  return [`【${ev.unitName}】的【${ev.skill}】没有发动`]
}

/** 生效几率 */
function renderEffectChance(ev: EffectChanceEvent): string[] {
  return [`【${ev.unitName}】的【${ev.skill}】当前生效几率为${ev.chance}%`]
}

/** 没有生效 */
function renderEffectNone(ev: EffectNoneEvent): string[] {
  return [`【${ev.unitName}】的【${ev.skill}】没有发动`]
}

/** 移除效果 */
function renderRemoveEffect(ev: RemoveEffectEvent): string[] {
  return [`【${ev.unitName}】移除了【${ev.removed}】效果`]
}

/** 没有可移除效果 */
function renderRemoveNone(ev: RemoveNoneEvent): string[] {
  return [`【${ev.unitName}】没有效果可以移除`]
}

/** 长尾文案：仍用 logtext 的模板，但由渲染器统一调用 */
function renderLine(ev: LineEvent): string[] {
  const fn = (LOG as unknown as Record<string, (...a: unknown[]) => string>)[ev.key]
  return fn ? [fn(...ev.params)] : []
}

/** 事件 → 文案行（唯一出文案的地方） */
export function renderEvent(ev: BattleEvent): string[] {
  switch (ev.type) {
    case 'damage':
      return renderDamage(ev)
    case 'damage_modifier':
      return renderDamageModifier(ev)
    case 'heal':
      return renderHeal(ev)
    case 'status_apply':
      return renderStatusApply(ev)
    case 'status_expire':
      return renderStatusExpire(ev)
    case 'trigger_chance':
      return renderTriggerChance(ev)
    case 'trigger_fail':
      return renderTriggerFail(ev)
    case 'effect_chance':
      return renderEffectChance(ev)
    case 'effect_none':
      return renderEffectNone(ev)
    case 'remove_effect':
      return renderRemoveEffect(ev)
    case 'remove_none':
      return renderRemoveNone(ev)
    case 'line':
      return renderLine(ev)
    default:
      return []
  }
}
