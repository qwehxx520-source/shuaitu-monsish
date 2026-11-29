import { SKILL_META, TYPE_ICON, ringOf, badgeOf, plateOf, LETTER_COLOR } from './engine/skillmeta'
import './skill-book.css'

export interface SkillSheetItem {
  id: string
  name: string
  type: string
}

/** 战法详情弹窗（战法图鉴与武将配置共用） */
export default function SkillDetailSheet({ item, onClose, action }: {
  item: SkillSheetItem
  onClose: () => void
  action?: { label: string; disabled?: boolean; onClick: () => void }
}) {
  const meta = SKILL_META[item.name]
  const quality = meta?.q ?? 'C'

  return (
    <div className="sb-mask" onClick={onClose}>
      <div className="sb-sheet" onClick={e => e.stopPropagation()}>
        <button className="sb-x" onClick={onClose} aria-label="关闭">×</button>
        <div className="sb-big">
          <img className="sb-bigart" src={TYPE_ICON[item.type] ?? TYPE_ICON['主动']} alt="" />
          <img className="sb-bigring" src={ringOf(quality)} alt="" />
          <img className="sb-bigbadge" src={badgeOf(quality)} alt="" />
        </div>
        <div
          className={'sb-plate' + (plateOf(quality) ? ' img' : '')}
          style={plateOf(quality) ? { backgroundImage: `url(${plateOf(quality)})` } : undefined}
        >{item.name}</div>

        <div className="sb-rows">
          <div><span>战法品质</span><b style={{ color: LETTER_COLOR[quality] ?? '#eee' }}>{quality} 级</b></div>
          <div><span>战法类型</span><b>{item.type}</b></div>
          <div><span>有效距离</span><b>{meta?.r || '—'}</b></div>
          <div><span>发动几率</span><b>{meta?.p || '—'}</b></div>
          <div><span>目标类型</span><b>{meta?.g || '—'}</b></div>
        </div>

        <div className="sb-desc-h">战法描述</div>
        <div className="sb-desc">{meta?.d || '（暂无描述）'}</div>

        {action && (
          <button className="sb-pick" disabled={action.disabled} onClick={action.onClick}>
            {action.label}
          </button>
        )}
      </div>
    </div>
  )
}
