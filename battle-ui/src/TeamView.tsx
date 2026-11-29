import { useMemo, useState } from 'react'
import { HEROES, SKILLS, type UnitCfg } from './data'
import BackButton from './BackButton'
import { cardIconOf, AVATAR_NO_ICON, AVATAR_EMPTY } from './cardicons'
import type { TeamPreset } from './presets'
import { GEAR_INFO } from './engine/gearextra'

const POS = ['大营', '中军', '前锋']
const heroName = (id: string) => HEROES.find(h => h.id === id)?.name ?? id
const treasureText = (u: UnitCfg) => {
  if (!u.treasure) return ''
  return (GEAR_INFO[String(u.treasure.tierId)]?.n ?? '') + (u.treasure.forge ? `·${u.treasure.forge.name}` : '')
}
const heroNames = (units: UnitCfg[]) => units.map(u => heroName(u.heroId))

function Avatar({ heroId, empty }: { heroId?: string; empty?: boolean }) {
  const initial = heroId ? heroName(heroId).replace(/^(SP|XP)/, '').slice(0, 1) : ''
  const chain = empty || !heroId
    ? [AVATAR_EMPTY]
    : [cardIconOf(heroId), AVATAR_NO_ICON].filter(Boolean) as string[]
  const [i, setI] = useState(0)
  return (
    <span className="tv-avawrap">
      {!empty && <span className="tv-avaletter">{initial}</span>}
      <img
        className="tv-ava" src={chain[Math.min(i, chain.length - 1)]} alt=""
        onError={() => setI(v => v + 1)}
      />
    </span>
  )
}

export default function TeamView({
  ours, foes, presets, onClose, onSavePreset, onDeletePreset, onRenamePreset,
  onApplyPreset, onStartConfig, onEditPreset,
}: {
  ours: UnitCfg[]
  foes: UnitCfg[]
  presets: TeamPreset[]
  onClose: () => void
  onSavePreset: (units: UnitCfg[], side: 'atk' | 'def') => void
  onDeletePreset: (id: string) => void
  onRenamePreset: (id: string, name: string) => void
  onApplyPreset: (preset: TeamPreset, side: 'atk' | 'def') => void
  onStartConfig: () => void
  onEditPreset: (preset: TeamPreset) => void
}) {
  const [saving, setSaving] = useState(false)
  const [q, setQ] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [viewing, setViewing] = useState<TeamPreset | null>(null)
  const [applying, setApplying] = useState<TeamPreset | null>(null)

  const ordered = (p: TeamPreset) => (p.side === 'def' ? [...p.units].reverse() : p.units)

  const list = useMemo(() => {
    const kw = q.trim()
    if (!kw) return presets
    return presets.filter(p =>
      heroNames(p.units).some(n => n.includes(kw)) || p.name.includes(kw),
    )
  }, [presets, q])

  const save = (units: UnitCfg[], side: 'atk' | 'def') => {
    onSavePreset(units, side)
    setSaving(false)
  }

  return (
    <div className="tv">
      <header className="tv-hd">
        <BackButton onClick={onClose} />
        <span className="tv-title">队伍</span>
        <button className={'tv-config' + (saving ? ' on' : '')} onClick={() => setSaving(v => !v)}>存入</button>
      </header>

      <div className="tv-body">
        {saving && (
          <div className="tv-savebar">
            <span>把当前队伍存为预设</span>
            <button onClick={() => save(ours, 'atk')}>我方</button>
            <button onClick={() => save(foes, 'def')}>敌方</button>
            <button className="tv-ph" onClick={() => { onStartConfig(); setSaving(false) }}>配置</button>
          </div>
        )}

        <input
          className="tv-search" placeholder="搜索队伍 / 武将"
          value={q} onChange={e => setQ(e.target.value)}
        />

        {list.length > 0 ? (
          <div className="tv-grid">
            {list.map(p => (
              <div key={p.id} className="tv-team">
                <button className="tv-teamdel" onClick={() => onDeletePreset(p.id)}>×</button>
                <div className="tv-avas">
                  {ordered(p).map((u, i) => (
                    <span key={u.heroId} className="tv-avacell">
                      <Avatar heroId={u.heroId} />
                      <i className="tv-pos">{POS[i]}</i>
                    </span>
                  ))}
                </div>
                {renaming === p.id ? (
                  <input
                    className="tv-renamein" value={draftName} autoFocus
                    onChange={e => setDraftName(e.target.value)}
                    onBlur={() => {
                      const n = draftName.trim()
                      if (n && n !== p.name) onRenamePreset(p.id, n)
                      setRenaming(null)
                    }}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                  />
                ) : (
                  <div className="tv-teamname">{p.name}</div>
                )}
                <div className="tv-teamheroes">{heroNames(p.units).join(' / ')}</div>
                {(() => {
                  const ts = ordered(p).map(treasureText).filter(Boolean)
                  return ts.length ? <div className="tv-teamtreasure">宝物：{ts.join(' / ')}</div> : null
                })()}
                <div className="tv-teamfoot">
                  <button className="tv-rename" onClick={() => { setRenaming(p.id); setDraftName(p.name) }}>改名</button>
                  <button className="tv-apply" onClick={() => setApplying(p)}>应用</button>
                  <button className="tv-edit" onClick={() => onEditPreset(p)}>修改</button>
                  <button className="tv-view" onClick={() => setViewing(p)}>查看</button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="tv-empty">
            {presets.length ? '没有匹配的队伍' : '还没有存队伍。点右上角「存入」保存当前队伍，或点保存栏里的「配置」新建一支。'}
          </div>
        )}
      </div>

      {applying && (
        <div className="tv-applymask" onClick={() => setApplying(null)}>
          <div className="tv-applypanel" onClick={e => e.stopPropagation()}>
            <div className="tv-applytitle">{applying.name}</div>
            <div className="tv-applysub">应用到我方还是敌方？</div>
            <div className="tv-applybtns">
              <button onClick={() => { onApplyPreset(applying, 'atk'); setApplying(null) }}>我方</button>
              <button onClick={() => { onApplyPreset(applying, 'def'); setApplying(null) }}>敌方</button>
            </div>
            <button className="tv-applycancel" onClick={() => setApplying(null)}>取消</button>
          </div>
        </div>
      )}

      {viewing && (
        <div className="tv-viewmask" onClick={() => setViewing(null)}>
          <div className="tv-viewpanel" onClick={e => e.stopPropagation()}>
            <div className="tv-viewhd">
              <span>{viewing.name}</span>
              <button onClick={() => setViewing(null)}>×</button>
            </div>
            {(viewing.side === 'def' ? [...viewing.units].reverse() : viewing.units).map((u, ui) => {
              const h = HEROES.find(x => x.id === u.heroId)
              return (
                <div key={u.heroId} className="tv-viewrow">
                  <div className="tv-viewname">{h?.name ?? u.heroId}<i>{['大营','中军','前锋'][ui]} · {h?.faction} · Lv.{u.level} · 红{u.red}</i></div>
                  <div className="tv-viewskills">
                    {u.skills.map((id, j) => (
                      <span key={j}>{id ? SKILLS.find(x => x.id === id)?.name ?? id : '—'}</span>
                    ))}
                  </div>
                  {u.treasure && <div className="tv-viewtreasure">宝物：{treasureText(u)}</div>}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
