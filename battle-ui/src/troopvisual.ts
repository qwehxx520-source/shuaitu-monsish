/** 兵种显示口径：详情页与卡面共用同一份解析，避免两处图标不一致。 */
import type { Hero } from './data'
import { TROOP_LEARN } from './trooplearn'
import { troopByName } from './troops'

const TROOP_CN: Record<string, string> = { cavalry: '骑', infantry: '步', archer: '弓' }

/** 兵系基础图标（没有进阶兵种、或兵种名查不到时兜底） */
const BASE_ICON: Record<string, string> = {
  cavalry: '/ui/troops/sowar_01_s.png',
  infantry: '/ui/troops/infantry_01_s.png',
  archer: '/ui/troops/archer_01_s.png',
}

/** 基础兵种名：有兵种学习表时用表里的 base，否则按兵系推 步兵/骑兵/弓兵 */
export function baseTroopName(hero: Hero): string {
  const learn = TROOP_LEARN[hero.id]
  return learn ? `${learn.base}兵` : `${TROOP_CN[hero.troop ?? 'archer']}兵`
}

/** 当前实际兵种：队伍里存了进阶兵种就用它；返回兵种名 + 图标地址 */
export function troopVisual(hero: Hero, equipped?: string): { name: string; icon: string } {
  const name = equipped || baseTroopName(hero)
  return {
    name,
    icon: troopByName(name)?.icon ?? BASE_ICON[hero.troop ?? 'archer'],
  }
}
