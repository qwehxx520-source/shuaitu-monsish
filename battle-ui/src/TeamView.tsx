import { useMemo, useRef, useState } from 'react'
import { HEROES, SKILLS, type UnitCfg } from './data'
import BackButton from './BackButton'
import { cardIconOf, AVATAR_NO_ICON, AVATAR_EMPTY } from './cardicons'
import type { TeamPreset } from './presets'
import { GEAR_INFO } from './engine/gearextra'

const POS = ['大营', '中军', '前锋']
const heroName = (id: string) => HEROES.find(h => h.id === id)?.name ?? id
const treasureText = (u: UnitCfg) => {
  if (!u.treasure) return '未配置'
  return (GEAR_INFO[String(u.treasure.tierId)]?.n ?? '未配置') + (u.treasure.forge ? `·${u.treasure.forge.name}` : '')
}
const heroNames = (units: UnitCfg[]) => units.map(u => heroName(u.heroId))

type MenuItem = { label: string; icon?: 'trash' | 'iter' | 'edit' | 'cancel'; danger?: boolean; disabled?: boolean; onPick: () => void }

function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const W = 168, H = items.length * 44 + 12
  const left = Math.max(8, Math.min(x - W / 2, window.innerWidth - W - 8))
  const top = y + H + 16 > window.innerHeight ? y - H - 8 : y + 8
  return (
    <>
      <div className="ctx-backdrop" onClick={onClose} onContextMenu={e => e.preventDefault()} />
      <div className="ctx-menu" style={{ left, top, width: W }} onClick={e => e.stopPropagation()}>
        {items.map((it, i) => (
          <button key={i} className={'ctx-item' + (it.danger ? ' danger' : '')} disabled={it.disabled}
            onClick={() => { if (!it.disabled) { it.onPick(); onClose() } }}>
            <span className="ctx-ico">{it.icon === 'trash' ? '🗑' : it.icon === 'iter' ? '↻' : it.icon === 'edit' ? '✎' : '×'}</span>
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}

function Avatar({ heroId, empty }: { heroId?: string; empty?: boolean }) {
  const initial = heroId ? heroName(heroId).replace(/^(SP|XP)/, '').slice(0, 1) : ''
  const chain = empty || !heroId
    ? [AVATAR_EMPTY]
    : [cardIconOf(heroId), AVATAR_NO_ICON].filter(Boolean) as string[]
  const [i, setI] = useState(0)
  return (
    <span className="tv-avawrap">
      {!empty && <span className="tv-avaletter">{initial}</span>}
      <img className="tv-ava" src={chain[Math.min(i, chain.length - 1)]} alt="" onError={() => setI(v => v + 1)} />
    </span>
  )
}

export default function TeamView({
  ours, foes, presets, activeId, onClose, onSavePreset, onDeletePreset, onRenamePreset,
  onApplyPreset, onStartConfig, onEditPreset, onSetRepresentative, onDeleteGeneration, iterateId, onOpenIterate, onCloseIterate,
}: {
  ours: UnitCfg[]
  foes: UnitCfg[]
  presets: TeamPreset[]
  activeId?: string
  onClose: () => void
  onSavePreset: (units: UnitCfg[], side: 'atk' | 'def') => void
  onDeletePreset: (id: string) => void
  onRenamePreset: (id: string, name: string) => void
  onApplyPreset: (preset: TeamPreset, side: 'atk' | 'def') => void
  onStartConfig: () => void
  onEditPreset: (preset: TeamPreset) => void
  /** 选某一代作为家族代表（只影响展示，不动阵容与历史） */
  onSetRepresentative: (preset: TeamPreset, ts: number) => void
  /** 删除某一代历史 */
  onDeleteGeneration: (preset: TeamPreset, ts: number) => void
  /** 当前正在迭代的队伍 id（由外部持有，退出配置后能回到迭代页） */
  iterateId?: string
  onOpenIterate: (id: string) => void
  onCloseIterate: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [q, setQ] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [viewing, setViewing] = useState<TeamPreset | null>(null)
  const [menuFor, setMenuFor] = useState<TeamPreset | null>(null)
  const iterating = useMemo(() => presets.find(p => p.id === iterateId) ?? null, [presets, iterateId])
  const [selGen, setSelGen] = useState(-1)
  const suppressClick = useRef(false)
  const pressTimer = useRef<number | null>(null)
  const genTimer = useRef<number | null>(null)
  const [genMenu, setGenMenu] = useState<{ preset: TeamPreset; ts: number; label: string; current: boolean; x: number; y: number } | null>(null)
  const [teamMenu, setTeamMenu] = useState<{ preset: TeamPreset; x: number; y: number } | null>(null)
  const [applying, setApplying] = useState<TeamPreset | null>(null)

  const ordered = (p: TeamPreset) => (p.side === 'def' ? [...p.units].reverse() : p.units)

  /** 家族代表那一代的阵容（未选则用当前） */
  const repUnits = (p: TeamPreset) => {
    const hist = p.history ?? (p.prevUnits ? [{ units: p.prevUnits, ts: p.prevTs ?? p.ts }] : [])
    if (p.repTs != null && p.repTs !== p.ts) {
      const h = hist.find(x => x.ts === p.repTs)
      if (h) return p.side === 'def' ? [...h.units].reverse() : h.units
    }
    return ordered(p)
  }

  const list = useMemo(() => {
    const kw = q.trim()
    if (!kw) return presets
    return presets.filter(p => heroNames(p.units).some(n => n.includes(kw)) || p.name.includes(kw))
  }, [presets, q])

  const save = (units: UnitCfg[], side: 'atk' | 'def') => { onSavePreset(units, side); setSaving(false) }

  const gensOf = (p: TeamPreset) => {
    const hist = p.history ?? (p.prevUnits ? [{ units: p.prevUnits, ts: p.prevTs ?? p.ts }] : [])
    return [
      ...hist.map((h, i) => ({ label: `迭代前 · 第${i + 1}代`, units: p.side === 'def' ? [...h.units].reverse() : h.units, ts: h.ts })),
      { label: '当前', units: ordered(p), ts: p.ts },
    ]
  }

  // —— 迭代页：可拖动/缩放的取景框 ——
  const vpRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [cam, setCam] = useState({ x: 0, y: 0, s: 1 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const start = useRef({ x: 0, y: 0, cx: 0, cy: 0, dist: 0, s: 1 })
  const dragged = useRef(false)

  const clampCam = (x: number, y: number, sc: number) => {
    const vp = vpRef.current, cv = canvasRef.current
    if (!vp || !cv) return { x, y, s: sc }
    const vw = vp.clientWidth, vh = vp.clientHeight
    const cw = cv.offsetWidth * sc, ch = cv.offsetHeight * sc
    // 视野边界：内容边缘之外再留出半个屏的余量，方便把内容拖到中间看
    const padX = vw * 0.55, padY = vh * 0.65
    const minX = Math.min(0, vw - cw) - padX, maxX = padX
    const minY = Math.min(0, vh - ch) - padY, maxY = padY
    return { x: Math.max(minX, Math.min(maxX, x)), y: Math.max(minY, Math.min(maxY, y)), s: sc }
  }

  const onCamDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    dragged.current = false
    if (pointers.current.size === 1) {
      start.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, dist: 0, s: cam.s }
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      start.current.dist = Math.hypot(a.x - b.x, a.y - b.y)
      start.current.s = cam.s
      start.current.cx = cam.x; start.current.cy = cam.y
      start.current.x = (a.x + b.x) / 2; start.current.y = (a.y + b.y) / 2
    }
  }
  const onCamMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 1) {
      const dx = e.clientX - start.current.x, dy = e.clientY - start.current.y
      if (Math.hypot(dx, dy) > 6) dragged.current = true
      setCam(c => clampCam(start.current.cx + dx, start.current.cy + dy, c.s))
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const ratio = start.current.dist ? dist / start.current.dist : 1
      const sc = Math.max(0.5, Math.min(2.0, start.current.s * ratio))
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
      const dx = mx - start.current.x, dy = my - start.current.y
      setCam(() => clampCam(start.current.cx + dx, start.current.cy + dy, sc))
      dragged.current = true
    }
  }
  const onCamUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size === 0) {
      start.current.dist = 0
      window.setTimeout(() => { dragged.current = false }, 60)
    }
  }

  const openIterate = (p: TeamPreset) => {
    onOpenIterate(p.id)
    setCam({ x: 0, y: 0, s: 1 })
    const gens = gensOf(p)
    setSelGen(gens.length - 1)
    setMenuFor(null)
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

        <input className="tv-search" placeholder="搜索队伍 / 武将" value={q} onChange={e => setQ(e.target.value)} />

        {list.length > 0 ? (
          <div className="tv-grid">
            {list.map(p => {
              const active = p.id === activeId
              return (
                <div
                  key={p.id}
                  className={'tv-team' + (active ? ' selected' : '')}
                  onClick={() => { if (suppressClick.current) { suppressClick.current = false; return } onApplyPreset(p, 'atk') }}
                  onPointerDown={e => {
                    const x = e.clientX, y = e.clientY
                    if (pressTimer.current) window.clearTimeout(pressTimer.current)
                    pressTimer.current = window.setTimeout(() => { suppressClick.current = true; setTeamMenu({ preset: p, x, y }) }, 450)
                  }}
                  onPointerUp={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current) }}
                  onPointerLeave={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current) }}
                  onPointerCancel={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current) }}
                >
                  <button className="tv-teamdel" onClick={e => { e.stopPropagation(); onDeletePreset(p.id) }}>×</button>
                  {active && <div className="tv-activebadge">当前出战</div>}
                  <div className="tv-avas">
                    {repUnits(p).map((u, i) => (
                      <span key={u.heroId} className="tv-avacell">
                        <Avatar heroId={u.heroId} />
                        <i className="tv-pos">{POS[i]}</i>
                      </span>
                    ))}
                  </div>
                  {renaming === p.id ? (
                    <input
                      className="tv-renamein" value={draftName} autoFocus
                      onClick={e => e.stopPropagation()}
                      onChange={e => setDraftName(e.target.value)}
                      onBlur={() => { const n = draftName.trim(); if (n && n !== p.name) onRenamePreset(p.id, n); setRenaming(null) }}
                      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                    />
                  ) : (
                    <div className="tv-teamname">{p.name}</div>
                  )}
                  <div className="tv-teamheroes">{heroNames(repUnits(p)).join(' / ')}</div>
                  <div className="tv-teamtreasure">宝物：{repUnits(p).map(treasureText).join(' / ')}</div>
                  <div className="tv-teamfoot">
                    <button className="tv-rename" onClick={e => { e.stopPropagation(); setRenaming(p.id); setDraftName(p.name) }}>改名</button>
                    <button className="tv-apply" onClick={e => { e.stopPropagation(); setApplying(p) }}>应用</button>
                    <button className="tv-view" onClick={e => { e.stopPropagation(); setViewing(p) }}>查看</button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="tv-empty">
            {presets.length ? '没有匹配的队伍' : '还没有存队伍。点右上角「存入」保存当前队伍，或点保存栏里的「配置」新建一支。'}
          </div>
        )}
      </div>

      {teamMenu && (
        <ContextMenu
          x={teamMenu.x} y={teamMenu.y}
          onClose={() => setTeamMenu(null)}
          items={[
            { label: '修改', icon: 'edit', onPick: () => onEditPreset(teamMenu.preset) },
            { label: '迭代', icon: 'iter', disabled: gensOf(teamMenu.preset).length < 2,
              onPick: () => openIterate(teamMenu.preset) },
            { label: '删除队伍', icon: 'trash', danger: true, onPick: () => onDeletePreset(teamMenu.preset.id) },
          ]}
        />
      )}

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

      {iterating && (
        <div className="tv-iterpage">
          <header className="tv-hd">
            <BackButton onClick={onCloseIterate} />
            <span className="tv-title">迭代</span>
            <span className="tv-itercount">旧 → 新</span>
          </header>
          <div
            className="iter-vp" ref={vpRef}
            onPointerDown={onCamDown} onPointerMove={onCamMove}
            onPointerUp={onCamUp} onPointerCancel={onCamUp}
          >
          <div
            className="iter-canvas" ref={canvasRef}
            style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})` }}
          >
            {gensOf(iterating).map((g, i) => (
              <div key={g.ts + '-' + i} className="tv-cmpwrap">
                <div className="tv-cmptag">
                  {g.label}
                  {(iterating.repTs ?? iterating.ts) === g.ts && <i className="tv-repbadge">家族代表</i>}
                </div>
                <div
                  className={'tv-team tv-static' + (selGen === i ? ' selected' : '')}
                  onClick={() => setSelGen(i)}
                  onPointerDown={e => {
                    const x = e.clientX, y = e.clientY
                    if (genTimer.current) window.clearTimeout(genTimer.current)
                    genTimer.current = window.setTimeout(() => setGenMenu({
                      preset: iterating, ts: g.ts, label: g.label,
                      current: i === gensOf(iterating).length - 1, x, y,
                    }), 450)
                  }}
                  onPointerUp={() => { if (genTimer.current) window.clearTimeout(genTimer.current) }}
                  onPointerLeave={() => { if (genTimer.current) window.clearTimeout(genTimer.current) }}
                  onPointerCancel={() => { if (genTimer.current) window.clearTimeout(genTimer.current) }}
                >
                  <div className="tv-avas">
                    {g.units.map((u, k) => (
                      <span key={k} className="tv-avacell">
                        <Avatar heroId={u.heroId} />
                        <i className="tv-pos">{POS[k]}</i>
                      </span>
                    ))}
                  </div>
                  <div className="tv-teamname">{iterating.name}</div>
                  <div className="tv-teamheroes">{heroNames(g.units).join(' / ')}</div>
                  <div className="tv-teamtreasure">宝物：{g.units.map(treasureText).join(' / ')}</div>
                  <div className="tv-iterfoot">
                    <button className="tv-edit" onClick={e => { e.stopPropagation(); onEditPreset({ ...iterating, units: g.units }) }}>修改</button>
                    <button className="tv-apply" onClick={e => {
                      e.stopPropagation()
                      setSelGen(i)
                      onSetRepresentative(iterating, g.ts)
                      onCloseIterate()
                    }}>应用</button>
                    <button className="tv-view" onClick={e => { e.stopPropagation(); setViewing({ ...iterating, units: g.units }) }}>查看</button>
                  </div>
                </div>
                {i < gensOf(iterating).length - 1 && <div className="tv-cmparrow">↓</div>}
              </div>
            ))}
          </div>
          </div>
        </div>
      )}

      {genMenu && (
        <ContextMenu
          x={genMenu.x} y={genMenu.y}
          onClose={() => setGenMenu(null)}
          items={[{
            label: genMenu.current ? '当前代不可删' : '删除该代',
            icon: 'trash', danger: !genMenu.current, disabled: genMenu.current,
            onPick: () => {
              onDeleteGeneration(genMenu.preset, genMenu.ts)
            },
          }]}
        />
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
                  <div className="tv-viewname">{h?.name ?? u.heroId}<i>{POS[ui]} · {h?.faction} · Lv.{u.level} · 红{u.red}</i></div>
                  <div className="tv-viewskills">
                    {u.skills.map((id, j) => (
                      <span key={j}>{id ? SKILLS.find(x => x.id === id)?.name ?? id : '—'}</span>
                    ))}
                  </div>
                  <div className="tv-viewtreasure">宝物：{treasureText(u)}</div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
