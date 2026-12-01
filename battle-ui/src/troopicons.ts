/** 兵种图标分类（public/ui/troops）

每一组都有两张：
  `_NN.png`   白色 = 未进阶
  `_NN_s.png` 上色 = 进阶

图标 ↔ 兵种对照、特性内容见 `文档/兵种图标与特性对照.md`（2026-11-28 调研）。
*/

export type TroopKind = 'infantry' | 'sowar' | 'archer'
export type TroopFamily = 'infantry' | 'cavalry' | 'archer'

export const TROOP_LABEL: Record<TroopKind, string> = {
  infantry: '步兵',
  sowar: '骑兵',
  archer: '弓兵',
}

/** 每个兵种可用的样式编号 */
export const TROOP_VARIANTS: Record<TroopKind, number[]> = {
  infantry: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  sowar: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  archer: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
}

/** 阵法图标（白/彩成对） */
export const FORMATION_ICONS = [1, 2, 3, 4]
/** 兵种特性图标（只有彩色） */
export const TRAIT_ICONS = [1, 2, 3, 13]

/** 已确认的兵种图标命名对照（其余编号待补） */
export const TROOP_ICON_ALIAS: Record<string, string> = {
  infantry_01: '步兵',
  infantry_02: '长枪兵',
  infantry_03: '禁卫',
  infantry_04: '蛮兵',
  infantry_05: '白衣死士',
  infantry_07: '飞熊军',
  infantry_08: '重步兵',
  infantry_10: '藤甲兵',
  infantry_11: '白毦兵',
  infantry_09: '黄巾兵',
  infantry_12: '大戟士',
  infantry_13: '黄巾轻步',
  infantry_15: '陷阵营',
  infantry_17: '重垣军',
  archer_10: '丹阳兵',
  archer_11: '解烦兵',
  archer_14: '耕战营',
  archer_15: '青囊兵',
  archer_01: '弓兵',
  archer_02: '死士',
  archer_03: '弩兵',
  archer_04: '连弩兵',
  archer_05: '长弓兵',
  archer_06: '火矢兵',
  archer_07: '无当飞军',
  sowar_01: '骑兵',
  sowar_03: '铁骑兵',
  sowar_04: '弓骑兵',
  sowar_05: '轻骑兵',
  sowar_06: '重骑兵',
  sowar_07: '象兵',
  sowar_08: '白马义从',
  sowar_09: '虎豹骑',
  sowar_14: '西凉铁骑',
  sowar_15: '伏龙兵',
  sowar_16: '木牛流马',
}

/** 特性图标按兵系取图：步 01 / 弓 02 / 骑 03（13 = 盔甲，用途待确认） */
export const TRAIT_ICON_BY_FAMILY: Record<TroopFamily, number> = {
  infantry: 1,
  archer: 2,
  cavalry: 3,
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 取图标的 URL */
export function troopIcon(kind: TroopKind, variant: number, advanced = true): string {
  return `/ui/troops/${kind}_${pad(variant)}${advanced ? '_s' : ''}.png`
}

export function formationIcon(n: number, advanced = true): string {
  return `/ui/troops/gdzf_icon_${n}${advanced ? '_s' : ''}.png`
}

export function traitIcon(n: number): string {
  return `/ui/troops/texing_icon_${pad(n)}.png`
}

/** 按兵系取特性图标 */
export function traitIconForFamily(family: TroopFamily): string {
  return traitIcon(TRAIT_ICON_BY_FAMILY[family])
}
