/** 锻造词条档位与标签底板（素材源/宝物标签-叠加） */
export type AffixTier = 'blue' | 'pink' | 'red'

export const AFFIX_LABEL: Record<AffixTier, string> = {
  blue: '/ui/gear/label_03.png',
  pink: '/ui/gear/label_01.png',
  red: '/ui/gear/label_02.png',
}

export function affixTier(name: string, value: number): AffixTier {
  const five15 = new Set(['骁锐', '天资', '筹算', '英勇', '仁心', '济世', '蓄锐', '采伐', '植垦'])
  const ten30 = new Set(['无畏', '善谋', '灵动', '艮止', '亢厉', '炫惑', '陷阵', '驱火', '选锋', '戒备', '藏锋', '商盈'])
  const ten20 = new Set(['破敌', '坚韧', '稳固', '颖悟', '强韧', '至策', '坚忍', '沉稳', '威势'])
  const three9 = new Set(['熟虑', '机敏', '奔袭', '击虚', '不屈', '不懈', '税丰'])
  if (five15.has(name)) return value <= 11 ? 'blue' : value <= 14 ? 'pink' : 'red'
  if (ten30.has(name)) return value <= 20 ? 'blue' : value <= 26 ? 'pink' : 'red'
  if (ten20.has(name)) return value <= 16 ? 'blue' : value <= 19 ? 'pink' : 'red'
  if (three9.has(name)) return value <= 6 ? 'blue' : value <= 8 ? 'pink' : 'red'
  if (name === '强击') return value <= 3 ? 'blue' : value === 4 ? 'pink' : 'red'
  if (name === '坚毅') return value <= 4 ? 'blue' : value === 5 ? 'pink' : 'red'
  if (name === '清毅') return value <= 6 ? 'blue' : value === 7 ? 'pink' : 'red'
  if (name === '识破' || name === '惑言') return value <= 2 ? 'blue' : value === 3 ? 'pink' : 'red'
  return 'blue'
}
