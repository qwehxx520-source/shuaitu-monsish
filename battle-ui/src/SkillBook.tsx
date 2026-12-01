import { useMemo, useState } from 'react'
import { ENGINE_SKILLS } from './engine/skilldata'
import { SKILL_META, TYPE_ICON, ringOf, badgeOf, plateOf, LETTER_COLOR } from './engine/skillmeta'
import './skill-book.css'
import BackButton from './BackButton'
import SkillDetailSheet from './SkillDetailSheet'

const TABS = ['全部', '主动', '指挥', '被动', '追击'] as const
const QORDER: Record<string, number> = { S: 0, A: 1, B: 2, C: 3, D: 4 }

interface Item {
  id: string
  name: string
  type: string
  max: string | null
}

export interface SkillPickItem {
  id: string
  name: string
  type: string
}

export default function SkillBook({ onClose, onPick, items, disabledIds, title, embedded }: {
  onClose?: () => void
  /** 嵌入到合并图鉴时，不渲染自己的头部 */
  embedded?: boolean
  onPick?: (skill: SkillPickItem) => void
  /** 自定义列表（默认整本战法图鉴） */
  items?: SkillPickItem[]
  /** 不可选（已装配）的战法 */
  disabledIds?: string[]
  title?: string
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('全部')
  const [q, setQ] = useState('')
  const [detail, setDetail] = useState<Item | null>(null)

  const list = useMemo(() => {
    const src = items ?? (ENGINE_SKILLS as { id: string; name: string; type: string; prepare?: boolean }[]).map(s => ({
      id: s.id,
      name: s.name,
      type: SKILL_META[s.name]?.t
        || ({ active: '主动', pursuit: '追击', command: '指挥', passive: '被动' } as Record<string, string>)[s.type]
        || '主动',
      prepare: s.prepare,
    }))
    const rows: Item[] = src.map(s => ({
      id: s.id,
      name: s.name,
      type: s.type,
      max: (s as { prepare?: boolean }).prepare ? '准备' : null,
    }))
    return rows
      .filter(i => (tab === '全部' ? true : i.type === tab))
      .filter(i => (q ? i.name.includes(q) : true))
      .sort((a, b) => {
        const qa = QORDER[SKILL_META[a.name]?.q ?? 'Z'] ?? 9
        const qb = QORDER[SKILL_META[b.name]?.q ?? 'Z'] ?? 9
        return qa - qb || a.name.localeCompare(b.name, 'zh')
      })
  }, [tab, q, items])


  return (
    <div className="sb">
      {!embedded && (
        <header className="sb-hd">
          <BackButton onClick={() => onClose?.()} />
          <span className="sb-title">{title ?? '战法图鉴'}</span>
          <span className="sb-count">{list.length} 个</span>
        </header>
      )}

      <div className="sb-tools">
        <div className="sb-tabs">
          {TABS.map(t => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>
        <input className="sb-search" placeholder="搜索战法" value={q} onChange={e => setQ(e.target.value)} />
      </div>

      <div className="sb-grid">
        {list.map(i => {
          const m = SKILL_META[i.name]
          const qq = m?.q ?? 'C'
          const off = disabledIds?.includes(i.id) ?? false
          return (
            <button
              key={i.id} className={'sb-cell' + (off ? ' off' : '')}
              onClick={() => {
                if (onPick) { if (!off) onPick({ id: i.id, name: i.name, type: i.type }) }
                else setDetail(i)
              }}
            >
              <span className="sb-icon">
                <img className="sb-art" src={TYPE_ICON[i.type] ?? TYPE_ICON['主动']} alt="" />
                <img className="sb-ring" src={ringOf(qq)} alt="" />
                <img className="sb-badge" src={badgeOf(qq)} alt="" />
                {i.max && <i className="sb-tag">{i.max}</i>}
              </span>
              <span
                className={'sb-name' + (plateOf(qq) ? ' img' : '')}
                style={plateOf(qq) ? { backgroundImage: `url(${plateOf(qq)})` } : undefined}
              >{i.name}</span>
            </button>
          )
        })}
      </div>

      {detail && (
        <SkillDetailSheet
          item={detail}
          onClose={() => setDetail(null)}
          action={onPick ? {
            label: (disabledIds?.includes(detail.id) ? '已装配' : '选择此战法'),
            disabled: disabledIds?.includes(detail.id) ?? false,
            onClick: () => { onPick(detail); setDetail(null) },
          } : undefined}
        />
      )}
    </div>
  )
}
