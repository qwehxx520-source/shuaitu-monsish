import { useState } from 'react'
import './traits.css'
import BackButton from './BackButton'

export interface Trait {
  id: string
  short: string
  name: string
  img: string
  group: string
  desc: string
  note?: string
}

// 名称与效果依据：官方公告（2024-07-10 首发 + 2025-03-06 调整）
export const TRAITS: Trait[] = [
  { id: 'chushi_chizhong', short: '持重', name: '出师·持重', img: 'chizhong', group: '出师', desc: '提升武将 0.5 统率值，属性提升' },
  { id: 'chushi_zhengxian', short: '争先', name: '出师·争先', img: 'chizhong', group: '出师', desc: '降低武将 0.5 统率值' },
  { id: 'zongheng', short: '纵横', name: '纵横', img: 'zongheng', group: '阵营', desc: '武将改为享受特定阵营的战斗、内政加成' },
  { id: 'jingjin', short: '精进', name: '精进', img: 'su', group: '属性', desc: '提升武将 5% 的指定属性', note: '2025-03 调整后固定 5%（原 4%~10%）' },
  { id: 'dili', short: '砥砺', name: '砥砺', img: 'dili', group: '属性', desc: '以随机数值提升武将共计 4~12 点属性' },
  { id: 'minxue', short: '敏学', name: '敏学', img: 'minxue', group: '星级', desc: '将非 5 星武将提升至 5 星，属性大幅提升，有概率进阶兵种；回到备战区时返还原版武将卡' },
  { id: 'angyang_gong', short: '物攻', name: '昂扬·攻', img: 'shenshen', group: '造成伤害', desc: '令武将造成的攻击伤害提升 5%', note: '2025-03 调整后固定 5%' },
  { id: 'angyang_mou', short: '谋攻', name: '昂扬·谋', img: 'shenshen', group: '造成伤害', desc: '令武将造成的策略伤害提升 5%', note: '2025-03 调整后固定 5%' },
  { id: 'shenshen_gong', short: '物防', name: '审慎·攻', img: 'shenshen', group: '受到伤害', desc: '令武将受到的攻击伤害降低 5%', note: '2025-03 调整后固定 5%' },
  { id: 'shenshen_mou', short: '谋防', name: '审慎·谋', img: 'shenshen', group: '受到伤害', desc: '令武将受到的策略伤害降低 5%', note: '2025-03 调整后固定 5%' },
  { id: 'zhengmu_su', short: '募速', name: '征募·速', img: 'zhengmu', group: '经营', desc: '自身征兵所需时间降低' },
  { id: 'zhengmu_jian', short: '募俭', name: '征募·俭', img: 'zhengmu', group: '经营', desc: '自身征兵资源消耗降低' },
  { id: 'changqu', short: '长驱', name: '长驱', img: 'changqu', group: '经营', desc: '自身行军速度提升' },
  { id: 'bacheng', short: '拔城', name: '拔城', img: 'bacheng', group: '经营', desc: '自身的攻城属性提升' },
]

/** 已实装的特性：出师·持重 + 昂扬/审慎 + 砥砺 */
const IMPLEMENTED = new Set(['chushi_chizhong', 'dili', 'angyang_gong', 'angyang_mou', 'shenshen_gong', 'shenshen_mou', 'zongheng', 'jingjin'])

export default function Traits({ onClose, onSelect, onRemove, appliedId, selectable, embedded }: {
  onClose?: () => void
  /** 应用到当前武将 */
  onSelect?: (t: Trait) => void
  /** 卸下当前武将已有的特性 */
  onRemove?: () => void
  /** 当前武将已应用的特性 id */
  appliedId?: string
  selectable?: boolean
  /** 嵌入到合并图鉴时，不渲染自己的头部 */
  embedded?: boolean
}) {
  const [sel, setSel] = useState<Trait | null>(null)

  return (
    <div className="tr">
      {!embedded && (
        <header className="tr-hd">
          {onClose && <BackButton onClick={onClose} />}
          <span className="tr-title">{selectable ? '特性图鉴 · 选择' : '特性'}</span>
          <span className="tr-count">{TRAITS.length}</span>
        </header>
      )}

      <div className="tr-grid">
        {TRAITS.map(t => (
          <button key={t.id} className={'tr-card' + (appliedId === t.id ? ' on' : '')}
            onClick={() => setSel(t)}>
            <img src={`/ui/traits/${t.img}.webp`} alt={t.name}
              onError={e => { (e.currentTarget as HTMLImageElement).src = `/ui/traits/${t.img}.png` }} />
            <span className="tr-vlabel">{t.short}</span>
          </button>
        ))}
      </div>

      {sel && (
        <div className="tr-mask" onClick={() => setSel(null)}>
          <div className="tr-sheet" onClick={e => e.stopPropagation()}>
            <button className="tr-x" onClick={() => setSel(null)} aria-label="关闭">×</button>
            <img className="tr-art" src={`/ui/traits/${sel.img}.webp`} alt={sel.name}
              onError={e => { (e.currentTarget as HTMLImageElement).src = `/ui/traits/${sel.img}.png` }} />
            <div className="tr-name">{sel.name}</div>
            <div className="tr-tag">{sel.group}</div>
            <p className="tr-desc">{sel.desc}</p>
            {sel.note && <p className="tr-note">{sel.note}</p>}
            {selectable && (
              <div className="tr-acts">
                <button
                  className="tr-apply"
                  disabled={!IMPLEMENTED.has(sel.id) || !onSelect}
                  onClick={() => { onSelect?.(sel); setSel(null) }}
                >
                  {IMPLEMENTED.has(sel.id) ? '应用到当前武将' : '暂未实装'}
                </button>
                <button className="tr-remove" disabled={!onRemove} onClick={() => { onRemove?.(); setSel(null) }}>
                  卸下
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
