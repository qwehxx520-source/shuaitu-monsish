import { useState } from 'react'
import BackButton from './BackButton'
import SkillBook, { type SkillPickItem } from './SkillBook'
import TroopBook from './TroopBook'
import Traits from './Traits'
import './codex.css'

export type CodexTab = 'skill' | 'troop' | 'trait'

const TABS: { key: CodexTab; label: string }[] = [
  { key: 'skill', label: '战法' },
  { key: 'troop', label: '兵种' },
  { key: 'trait', label: '特性' },
]

export default function Codex({
  onClose, initialTab = 'skill', title, skillPick, disabledIds,
}: {
  onClose: () => void
  initialTab?: CodexTab
  title?: string
  /** 传入即进入「选战法」模式 */
  skillPick?: (s: SkillPickItem) => void
  /** 选择模式下已装配、不可选中的战法 */
  disabledIds?: string[]
}) {
  const [tab, setTab] = useState<CodexTab>(initialTab)

  return (
    <div className="cx">
      <header className="cx-hd">
        <BackButton onClick={onClose} />
        <span className="cx-title">{title ?? '图鉴'}</span>
        <span className="cx-sp" />
      </header>

      <nav className="cx-tabs">
        {TABS.map(t => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </nav>

      <div className="cx-body">
        {tab === 'skill' && (
          <SkillBook
            embedded
            onPick={skillPick}
            disabledIds={disabledIds}
            title={skillPick ? '选择战法' : '战法图鉴'}
          />
        )}
        {tab === 'troop' && <TroopBook embedded />}
        {tab === 'trait' && <Traits embedded />}
      </div>
    </div>
  )
}
