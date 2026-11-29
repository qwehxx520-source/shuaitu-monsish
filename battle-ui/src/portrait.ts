/** 画像别名：某些武将复用同系列武将的画像 */
export const PORTRAIT_ALIAS: Record<string, string> = {
  '0098': '0099', // 姜维 → SP姜维
  '0155': '0156', // 甄洛 → SP甄洛
}

/** 按优先级返回候选画像地址（高清 → 旧图 → 别名高清 → 别名旧图 → 兜底） */
export function portraitSources(id: string): string[] {
  const alias = PORTRAIT_ALIAS[id]
  const list = [`/ui/portraits_hi/${id}.jpg`]
  if (alias) list.push(`/ui/portraits_hi/${alias}.jpg`, `/ui/portraits/${alias}.jpg`)
  list.push(`/ui/portraits/${id}.jpg`, '/ui/portraits/guard.jpg')
  return list
}
