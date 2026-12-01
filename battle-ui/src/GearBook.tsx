import { useMemo, useState } from 'react'
import { GEAR_GROUPS, GEAR_QUALITY_COLOR, topTier, type GearGroup, type GearTier } from './engine/geardata'
import { GEAR_INFO, FORGE_GROUPS, type GearInfo } from './engine/gearextra'
import './gear-book.css'
import BackButton from './BackButton'
import { AFFIX_LABEL, affixTier } from './gearLabels'
import type { TreasureLoadout } from './engine/types'

const TYPES = ['全部', '弓', '长兵', '刀', '剑', '扇', '其他'] as const

/** 组在列表里的展示名：最高品阶的名字，没有则取最低阶 */
function labelOf(g: GearGroup): string {
  return topTier(g).name
}


/** 把文本里的数值按强化倍率放大；区间（1~5）与 #...# 原样保留 */
function scaleText(text: string, lv: number): string {
  const k = 1 + Math.max(0, lv)
  if (k === 1) return text
  return text.replace(/\d+(?:\.\d+)?%?/g, (m, offset: number, src: string) => {
    const before = src[offset - 1] ?? ''
    const after = src[offset + m.length] ?? ''
    if (before === '~' || after === '~' || before === '#' || after === '#') return m
    const pct = m.endsWith('%')
    const v = parseFloat(m) * k
    const num = Math.round(v * 10) / 10
    return (Number.isInteger(num) ? String(num) : num.toFixed(1)) + (pct ? '%' : '')
  })
}


/** 解析锻造词条里的数值区间：#5%~15%# / 第#5~8#回合 */
function parseRange(text: string): { min: number; max: number; pct: boolean; step: number } | null {
  const m = text.match(/#\s*([\d.]+)\s*(%?)\s*[~\-]\s*([\d.]+)\s*(%?)\s*#/)
  if (!m) return null
  const min = parseFloat(m[1]); const max = parseFloat(m[3])
  const pct = Boolean(m[2] || m[4])
  const step = Number.isInteger(min) && Number.isInteger(max) ? 1 : 0.1
  return { min, max, pct, step }
}

/** 用选定值替换区间写法 */
function applyRange(text: string, v: number, pct: boolean): string {
  return text.replace(/#\s*[\d.]+\s*%?\s*[~\-]\s*[\d.]+\s*%?\s*#/, `${v}${pct ? '%' : ''}`)
}


const PRESET_KEY = 'gear-presets:v1'
interface Preset { name: string; lv: number[]; forge: Record<number, number> }
type PresetMap = Record<string, Preset[]>

/** 宝物库条目：一件已保存的预设 */
interface LibEntry { key: string; tier: GearTier; group: GearGroup; info: GearInfo; preset: Preset }

function loadPresets(): PresetMap {
  try { return JSON.parse(localStorage.getItem(PRESET_KEY) || '{}') } catch { return {} }
}
function savePresets(m: PresetMap) {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(m)) } catch { /* 忽略 */ }
}

/** 预设 → 战斗用宝物配置 */
export function presetToLoadout(tierId: number, p: Preset, inf: GearInfo): TreasureLoadout {
  const idx = Object.keys(p.forge ?? {})[0]
  const ef = idx === undefined
    ? null
    : (FORGE_GROUPS.find(g => g.id === inf.fg)?.effects ?? [])[Number(idx)]
  return {
    tierId,
    lv: [p.lv?.[0] ?? 0, p.lv?.[1] ?? 0, p.lv?.[2] ?? 0],
    forge: ef && idx !== undefined ? { name: ef.name, value: p.forge[Number(idx)] } : undefined,
  }
}

export default function GearBook({ onClose, onPick, selectedTierId, onClear }: {
  onClose: () => void
  /** 选择模式：点卡片直接选中并回传 */
  onPick?: (loadout: TreasureLoadout) => void
  /** 选择模式下已穿戴的宝物，用于高亮 */
  selectedTierId?: number
  /** 选择模式下允许卸下 */
  onClear?: () => void
}) {
  const picking = !!onPick
  const [type, setType] = useState<(typeof TYPES)[number]>('全部')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<GearGroup | null>(null)
  const [tierId, setTierId] = useState<number | null>(null)
  const [lv, setLv] = useState<number[]>([0, 0, 0])
  const [pick, setPick] = useState(0)
  const [forge, setForge] = useState<Record<number, number>>({})   // 词条下标 → 取值
  const [presets, setPresets] = useState<PresetMap>(() => loadPresets())
  const [presetIdx, setPresetIdx] = useState(-1)
  const [showPresets, setShowPresets] = useState(false)
  const [view, setView] = useState<'book' | 'lib'>(picking ? 'lib' : 'book')
  const [readOnly, setReadOnly] = useState(false)
  const [roName, setRoName] = useState('')

  const list = useMemo(() => GEAR_GROUPS.filter(g => {
    const top = topTier(g)
    if (topTier(g).name === '—') return false          // 过滤占位组
    const matchType = type === '全部' || g.t === type
    const kw = q.trim()
    const matchKw = !kw || g.tiers.some(t => t.name.includes(kw))
    return matchType && matchKw
  }), [type, q])

  const tier: GearTier | null = sel
    ? sel.tiers.find(t => t.id === tierId) ?? topTier(sel)
    : null
  const info = tier ? GEAR_INFO[String(tier.id)] : undefined
  const capOf = (q: string) => (q === '精品' ? 5 : 10)   // 精品 5 次，罕俦/稀世 10 次（前两条共享）
  const maxTotal = info ? capOf(info.q) : 0
  const used = info ? lv.slice(0, info.q === '精品' ? 1 : 2).reduce((a, b) => a + b, 0) : 0
  const forgeOf = (fg: number) => FORGE_GROUPS.find(g => g.id === fg)?.effects
  const curPresets = tier ? (presets[String(tier.id)] ?? []) : []

  // 宝物库：把所有已保存的预设摊平；按宝物名/预设名搜索
  const libAll = useMemo(() => {
    const out: LibEntry[] = []
    for (const [tid, arr] of Object.entries(presets)) {
      const id = Number(tid)
      const group = GEAR_GROUPS.find(g => g.tiers.some(t => t.id === id))
      const t = group?.tiers.find(x => x.id === id)
      const inf = GEAR_INFO[tid]
      if (!group || !t || !inf) continue
      arr.forEach((preset, i) => out.push({ key: `${tid}:${i}`, tier: t, group, info: inf, preset }))
    }
    return out
  }, [presets])
  const lib = useMemo(() => {
    const kw = q.trim()
    return libAll.filter(e =>
      (type === '全部' || e.group.t === type) &&
      (!kw || e.tier.name.includes(kw) || e.preset.name.includes(kw))
    )
  }, [libAll, q, type])

  const open = (g: GearGroup) => {
    setSel(g)
    setTierId(topTier(g).id)
    setLv([0, 0, 0])
    setPick(0)
    setForge({})
    setRoName('')
    setReadOnly(false)
  }
  const openPreset = (e: LibEntry) => {
    setSel(e.group)
    setTierId(e.tier.id)
    setLv([...(e.preset.lv ?? [0, 0, 0])])
    setForge({ ...(e.preset.forge ?? {}) })
    setPick(-1)
    setShowPresets(false)
    setRoName(e.preset.name)
    setReadOnly(true)
  }
  const close = () => { setSel(null); setReadOnly(false); setRoName('') }

  const presetIndex = (e: LibEntry) => Number(e.key.split(':')[1])
  const renamePreset = (e: LibEntry) => {
    const name = window.prompt('重命名预设', e.preset.name)
    if (name === null) return
    const nn = name.trim()
    if (!nn) return
    const idx = presetIndex(e)
    const tid = String(e.tier.id)
    const next = { ...presets, [tid]: (presets[tid] ?? []).map((p, i) => (i === idx ? { ...p, name: nn } : p)) }
    setPresets(next); savePresets(next)
  }
  const removePreset = (e: LibEntry) => {
    if (!window.confirm(`删除预设「${e.preset.name}」？`)) return
    const idx = presetIndex(e)
    const tid = String(e.tier.id)
    const arr = (presets[tid] ?? []).filter((_, i) => i !== idx)
    const next = { ...presets }
    if (arr.length) next[tid] = arr
    else delete next[tid]
    setPresets(next); savePresets(next)
  }

  const affixOf = (p: Preset, inf: GearInfo) => {
    const idx = Object.keys(p.forge ?? {})[0]
    if (idx === undefined) return null
    const ef = (FORGE_GROUPS.find(g => g.id === inf.fg)?.effects ?? [])[Number(idx)]
    return ef ? { name: ef.name, value: p.forge[Number(idx)] } : null
  }

  return (
    <div className="gb">
      <header className="gb-hd">
        <BackButton onClick={onClose} />
        <span className="gb-title">{picking ? '选择宝物' : '宝物图鉴'}</span>
        <span className="gb-count">{view === 'book' ? `${list.length} / ${GEAR_GROUPS.length}` : lib.length}</span>
      </header>

      {!picking && <div className="gb-views">
        <button className={view === 'book' ? 'on' : ''} onClick={() => { setView('book'); setQ(''); setSel(null); setReadOnly(false); setRoName('') }}>图鉴</button>
        <button className={view === 'lib' ? 'on' : ''} onClick={() => { setView('lib'); setQ(''); setSel(null); setReadOnly(false); setRoName('') }}>宝物库{libAll.length > 0 ? ` ${libAll.length}` : ''}</button>
      </div>}

      {view === 'book' ? (
      <>
      <div className="gb-tools">
        <div className="gb-tabs">
          {TYPES.map(t => (
            <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t}</button>
          ))}
        </div>
        <input className="gb-search" placeholder="搜索宝物" value={q} onChange={e => setQ(e.target.value)} />
      </div>

      <div className="gb-grid">
        {list.map(g => {
          const top = topTier(g)
          const color = GEAR_QUALITY_COLOR[top.q] ?? '#888'
          const multi = g.tiers.length > 1
          return (
            <button key={top.id} className="gb-cell" onClick={() => open(g)}>
              <span className="gb-disc" style={{ boxShadow: `inset 0 0 0 2px ${color}` }}>
                {top.ok ? <img src={`/ui/gear/${top.id}.webp`} alt="" loading="lazy" /> : <i>缺图</i>}
                {multi && <em className="gb-lv">×{g.tiers.length}</em>}
              </span>
              <span className="gb-name" style={{ color }}>{labelOf(g)}</span>
            </button>
          )
        })}
      </div>
      </>
      ) : (
        <>
          <div className="gb-tools">
            <div className="gb-tabs">
              {TYPES.map(t => (
                <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t}</button>
              ))}
            </div>
            <input className="gb-search" placeholder="搜索宝物 / 预设名" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <div className="gb-lib">
            {lib.length === 0 && (
              <div className="gb-libempty">
                {libAll.length === 0 ? '还没有预设。到图鉴里调好强化/锻造，点「保存」，就会出现在这里。' : '没有匹配的预设'}
              </div>
            )}
            {lib.map(e => {
              const color = GEAR_QUALITY_COLOR[e.tier.q] ?? '#888'
              const aff = affixOf(e.preset, e.info)
              return (
                <div
                  key={e.key}
                  className={'gb-tcard' + (picking && selectedTierId === e.tier.id ? ' on' : '')}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (picking) onPick?.(presetToLoadout(e.tier.id, e.preset, e.info))
                    else openPreset(e)
                  }}
                  onKeyDown={ev => {
                    if (ev.key !== 'Enter') return
                    if (picking) onPick?.(presetToLoadout(e.tier.id, e.preset, e.info))
                    else openPreset(e)
                  }}
                >
                  <div className="gb-tart">
                    {e.tier.ok ? <img src={`/ui/gear/${e.tier.id}.webp`} alt="" loading="lazy" /> : <i>缺图</i>}
                    <em className="gb-tq" style={{ color, borderColor: color }}>{e.tier.q}</em>
                    <span className="gb-tacts">
                      <button onClick={ev => { ev.stopPropagation(); renamePreset(e) }}>改</button>
                      <button className="danger" onClick={ev => { ev.stopPropagation(); removePreset(e) }}>删</button>
                    </span>
                    {aff && (
                      <b
                        className="gb-ttag"
                        style={{ backgroundImage: `url(${AFFIX_LABEL[affixTier(aff.name, aff.value)]})` }}
                      >{aff.name}</b>
                    )}
                  </div>
                  <div className="gb-tbar"><b>{e.tier.name}</b></div>
                </div>
              )
            })}
          </div>
          {picking && onClear && selectedTierId !== undefined && (
            <button className="gb-tpclear" onClick={onClear}>卸下当前宝物</button>
          )}
        </>
      )}

      {sel && tier && (
        <div className="gb-mask" onClick={close}>
          <div className="gb-sheet" onClick={e => e.stopPropagation()}>
            <button className="gb-x" onClick={close}>×</button>
            <div className="gb-top">
              <div className="gb-big" style={{ boxShadow: `inset 0 0 0 3px ${GEAR_QUALITY_COLOR[tier.q] ?? '#888'}` }}>
                {tier.ok ? <img src={`/ui/gear/${tier.id}.webp`} alt="" /> : <i>缺图</i>}
              </div>
              {!readOnly && (<div className="gb-side">
                <button className="gb-save" onClick={() => {
                  const auto = `${tier.name}·预设${(curPresets.length + 1)}`
                  const name = (window.prompt('预设名称（留空自动命名）', auto) ?? '').trim() || auto
                  const next = { ...presets, [String(tier.id)]: [...curPresets, { name, lv: [...lv], forge: { ...forge } }] }
                  setPresets(next); savePresets(next); setPresetIdx(curPresets.length)
                }}>保存</button>
                <button className="gb-preset" onClick={() => setShowPresets(v => !v)}>预设</button>
                {showPresets && (
                  <div className="gb-presetlist">
                    {curPresets.length === 0 && <span>暂无预设</span>}
                    {curPresets.map((p, i) => (
                      <button key={p.name + i} className={i === presetIdx ? 'on' : ''}
                        onClick={() => {
                          setPresetIdx(i)
                          setLv([...p.lv]); setForge({ ...p.forge })
                          setShowPresets(false)
                        }}>{p.name}</button>
                    ))}
                  </div>
                )}
              </div>)}
            {readOnly && <div className="gb-ro">只读</div>}
            </div>
            <div className="gb-plate" style={{ borderColor: GEAR_QUALITY_COLOR[tier.q] ?? '#888' }}>{tier.name}</div>
            {readOnly && roName && <div className="gb-roname">预设：{roName}</div>}

            {!readOnly && sel.tiers.length > 1 && (
              <div className="gb-tiers">
                {sel.tiers.map(t => (
                  <button
                    key={t.id}
                    className={t.id === tier.id ? 'on' : ''}
                    style={t.id === tier.id ? { borderColor: GEAR_QUALITY_COLOR[t.q], color: GEAR_QUALITY_COLOR[t.q] } : undefined}
                    onClick={() => { setTierId(t.id); setLv([0, 0, 0]); setPick(0); setForge({}); setPresetIdx(-1) }}
                  >{t.q}</button>
                ))}
              </div>
            )}

            <div className="gb-rows">
              <div><span>品质</span><b style={{ color: GEAR_QUALITY_COLOR[tier.q] ?? '#ddd' }}>{tier.q}</b></div>
              <div><span>类型</span><b>{sel.t}</b></div>
              <div><span>编号</span><b>{tier.id}</b></div>
            </div>

            {info && (
              <>
                <div className="gb-h">效果</div>
                <div className="gb-effs">
                  {info.e.map((e, i) => {
                    const fixed = info.q === '稀世' && i === 2
                    const l = fixed ? 0 : (lv[i] ?? 0)
                    return (
                      <button
                        key={e.name + i}
                        className={'gb-eff' + (pick === i && !fixed && !readOnly ? ' on' : '') + (fixed || readOnly ? ' fixed' : '')}
                        onClick={() => { if (!fixed && !readOnly) setPick(i) }}
                      >
                        <b>{e.name}</b>
                        <span>{scaleText(e.text, l)}</span>
                        {fixed ? <em>固定</em> : <i className="gb-efflv">+{l}</i>}
                      </button>
                    )
                  })}
                </div>

                {!readOnly && (<div className="gb-cmds">
                  <button onClick={() => setLv([0, 0, 0])}>重置</button>
                  <button onClick={() => setLv(v => v.map((x, i) => (i === pick ? Math.max(0, x - 1) : x)))}>退回</button>
                  <button
                    className="primary"
                    disabled={used >= maxTotal}
                    onClick={() => setLv(v => (used >= maxTotal ? v : v.map((x, i) => (i === pick ? x + 1 : x))))}
                  >强化</button>
                  <span className="gb-cmdhint">
                    {info.e[pick]?.name ?? '—'}　已用 {used}/{maxTotal} 次
                  </span>
                </div>)}

                {info.p && (
                  <>
                    <div className="gb-h">内政效果</div>
                    <div className="gb-eff"><b>{info.p[0]}</b><span>{info.p[1]}</span></div>
                  </>
                )}

                <div className="gb-h">锻造{readOnly ? '（固定）' : `（可自选 ${Object.keys(forge).length}/1）`}</div>
                {readOnly ? (
                  <div className="gb-forge">
                    {Object.keys(forge).length === 0 && <div className="gb-eff small fixed"><span>无锻造词条</span></div>}
                    {Object.entries(forge).map(([k, v]) => {
                      const ef = (forgeOf(info.fg) ?? [])[Number(k)]
                      if (!ef) return null
                      const r = parseRange(ef.text)
                      return (
                        <div key={k} className="gb-eff small fixed">
                          <b>{ef.name}</b>
                          <span>{r ? applyRange(ef.text, v, r.pct) : ef.text}</span>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="gb-forge">
                    {(forgeOf(info.fg) ?? []).map((e, i) => {
                      const r = parseRange(e.text)
                      const chosen = forge[i] !== undefined
                      return (
                        <div key={e.name + i} className={'gb-eff small' + (chosen ? ' on' : '')}>
                          <button
                            className="gb-fpick"
                            onClick={() => setForge(f => {
                              if (f[i] !== undefined) { const n = { ...f }; delete n[i]; return n }
                              if (Object.keys(f).length >= 1) return f
                              return { ...f, [i]: r ? r.min : 0 }
                            })}
                          >{chosen ? '✓' : '+'}</button>
                          <b>{e.name}</b>
                          <span>{r && chosen ? applyRange(e.text, forge[i], r.pct) : e.text}</span>
                          {r && chosen && (
                            <input
                              className="gb-frange"
                              type="range" min={r.min} max={r.max} step={r.step}
                              value={forge[i]}
                              onChange={ev => setForge(f => ({ ...f, [i]: Number(ev.target.value) }))}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="gb-h">说明</div>
                <div className="gb-desc">{info.d}</div>
                <div className="gb-note">获取：{info.c}</div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
