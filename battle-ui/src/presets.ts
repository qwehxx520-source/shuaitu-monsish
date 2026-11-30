import type { UnitCfg } from './data'

/** 保存在本地的队伍预设（3 个武将的完整配置） */
export interface TeamPreset {
  id: string
  name: string
  units: UnitCfg[]
  /** 存的是哪一侧：atk 顺序=大营/中军/前锋，def 顺序=前锋/中军/大营 */
  side?: 'atk' | 'def'
  ts: number
  /** 被「修改」覆盖前的旧阵容（保留最近一次，兼容旧数据） */
  prevUnits?: UnitCfg[]
  prevTs?: number
  /** 全部历史版本，旧 → 新 */
  history?: { units: UnitCfg[]; ts: number }[]
  /** 家族代表：选中的那一代的 ts（不填 = 当前阵容） */
  repTs?: number
}

const KEY = 'stzb.team.presets.v1'

export function loadPresets(): TeamPreset[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter(p => p && Array.isArray(p.units)) : []
  } catch {
    return []
  }
}

export function savePresets(list: TeamPreset[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch { /* 隐私模式等，忽略 */ }
}

/** 深拷贝队伍，避免预设和当前队伍互相影响 */
export function cloneUnits(units: UnitCfg[]): UnitCfg[] {
  return units.map(u => ({
    ...u,
    points: [...u.points] as UnitCfg['points'],
    skills: [...u.skills],
    traitAlloc: u.traitAlloc ? ([...u.traitAlloc] as UnitCfg['traitAlloc']) : undefined,
    treasure: u.treasure
      ? { ...u.treasure, lv: [...u.treasure.lv] as [number, number, number], forge: u.treasure.forge ? { ...u.treasure.forge } : undefined }
      : undefined,
  }))
}
