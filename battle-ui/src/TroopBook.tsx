import { useMemo, useState } from 'react'
import BackButton from './BackButton'
import { TROOPS, FAMILY_LABEL, type TroopFamily, type Troop } from './troops'
import { traitIconForFamily } from './troopicons'
import './troop-book.css'

const TABS: { key: 'all' | TroopFamily; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'infantry', label: '步兵系' },
  { key: 'cavalry', label: '骑兵系' },
  { key: 'archer', label: '弓兵系' },
]

export default function TroopBook({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const [tab, setTab] = useState<'all' | TroopFamily>('all')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Troop | null>(null)

  const list = useMemo(() => {
    const kw = q.trim()
    return TROOPS.filter(t =>
      (tab === 'all' || t.family === tab) && (!kw || t.name.includes(kw)),
    )
  }, [tab, q])

  return (
    <div className="tb">
      {!embedded && (
        <header className="tb-hd">
          <BackButton onClick={() => onClose?.()} />
          <span className="tb-title">兵种图鉴</span>
          <span className="tb-count">{list.length} / {TROOPS.length}</span>
        </header>
      )}

      <div className="tb-tabs">
        {TABS.map(t => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      <div className="tb-chain">
        克制：步兵 → 弓兵 → 骑兵 → 步兵（被克方受到该系伤害 −30%）
      </div>

      <input className="tb-search" placeholder="搜索兵种" value={q} onChange={e => setQ(e.target.value)} />

      <div className="tb-grid">
        {list.map(t => (
          <button key={t.id} className="tb-cell" onClick={() => setSel(t)}>
            <span className={`tb-icon ${t.family}`}>
              <img src={t.icon} alt="" />
            </span>
            <span className="tb-name">{t.name}</span>
          </button>
        ))}
      </div>

      {sel && (
        <div className="tb-mask" onClick={() => setSel(null)}>
          <div className="tb-sheet" onClick={e => e.stopPropagation()}>
            <button className="tb-x" onClick={() => setSel(null)}>×</button>
            <div className={`tb-big ${sel.family}`}>
              <img src={sel.icon} alt="" />
            </div>
            <div className="tb-plate">{sel.name}</div>

            <div className="tb-rows">
              <div><span>所属兵系</span><b>{FAMILY_LABEL[sel.family]}</b></div>
              <div>
                <span>克制</span>
                <b>{sel.counters.length ? sel.counters.map(c => FAMILY_LABEL[c]).join('、') : '图鉴未给出'}</b>
              </div>
            </div>

            <div className="tb-desc-h">兵种详情</div>
            <div className="tb-desc">{sel.desc || '—'}</div>

            <div className="tb-desc-h">兵种特性（固有）</div>
            {sel.traits.length === 0 && <div className="tb-desc">无</div>}
            <div className="tb-traits">
              {sel.traits.map(t => (
                <div key={t.name} className="tb-trait">
                  <img src={traitIconForFamily(sel.family)} alt="" />
                  <div>
                    <b>{t.name}</b>
                    <span>{t.desc}</span>
                  </div>
                </div>
              ))}
            </div>

            {sel.counters.length > 0 && (
              <div className="tb-note">
                克制 {sel.counters.map(c => FAMILY_LABEL[c]).join('、')}，被克方受到本系伤害 −30%
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
