/** 画像别名：某些武将复用同系列武将的画像 */
import { HI_RES_PORTRAITS } from './portrait-hi'

export const PORTRAIT_ALIAS: Record<string, string> = {
  '0098': '0099', // 姜维 → SP姜维
  '0155': '0156', // 甄洛 → SP甄洛
  '0088': '0087', // 许褚（低统率版）→ 许褚，官方素材缺 0088 立绘
}

/**
 * 按优先级返回候选画像地址。
 * 只把真实存在的高清图放进候选，避免请求缺失文件：部分静态服务器对不存在的路径
 * 会返回 index.html（HTTP 200、text/html），浏览器解码失败时先闪一下破图。
 */
export function portraitSources(id: string): string[] {
  const alias = PORTRAIT_ALIAS[id]
  const list: string[] = []
  if (HI_RES_PORTRAITS.has(id)) list.push(`/ui/portraits_hi/${id}.jpg`)
  if (alias) {
    if (HI_RES_PORTRAITS.has(alias)) list.push(`/ui/portraits_hi/${alias}.jpg`)
    list.push(`/ui/portraits/${alias}.jpg`)
  }
  list.push(`/ui/portraits/${id}.jpg`, '/ui/portraits/guard.jpg')
  return list
}
