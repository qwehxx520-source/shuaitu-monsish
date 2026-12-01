import { useState, type CSSProperties } from 'react'
import { portraitSources } from './portrait'

/** 立绘：按 高清 → 旧图 → 别名 → 兜底 依次回退，任何一层失败都不会留下破图 */
export default function Portrait({ id, className, style }: {
  id: string
  className?: string
  style?: CSSProperties
}) {
  const sources = portraitSources(id)
  const [idx, setIdx] = useState(0)
  const cur = Math.min(idx, sources.length - 1)
  return (
    <img
      className={className}
      style={style}
      src={sources[cur]}
      alt=""
      onError={() => setIdx(i => Math.min(i + 1, sources.length - 1))}
    />
  )
}
