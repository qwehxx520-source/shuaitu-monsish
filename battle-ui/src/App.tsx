import { useEffect, useRef, useState } from 'react'
import {
  HEROES, heroById,
  FACTION_COLOR, POS_LABEL,
  DEFAULT_OURS, DEFAULT_FOES,
  type Team, type UnitCfg, type SkillType, type Hero,
} from './data'
import ReportCover, { type TeamVM } from './demo/ReportCover'
import { GEAR_INFO } from './engine/gearextra'
import Gallery from './Gallery'
import Traits from './Traits'
import StatsPanel from './StatsPanel'
import SkillBook from './SkillBook'
import TroopBook from './TroopBook'
import GearBook from './GearBook'
import BackButton from './BackButton'
import TeamView from './TeamView'
import TeamConfig from './TeamConfig'
import { loadPresets, savePresets, cloneUnits, type TeamPreset } from './presets'
import { troopByName, TROOP_RANGE_DELTA } from './troops'
import './team-view.css'
import { simulate, simulateOnce, resultOf, type SimResult } from './engine'
import type { LogLine } from './engine/battle'
import { ENGINE_SKILLS } from './engine/skilldata'

const STEPS = [
  { v: 1000, label: '1000' },
  { v: 5000, label: '5000' },
  { v: 10000, label: '1万' },
]

const TYPE_COLOR: Record<SkillType, string> = {
  主动: '#c98a4a', 追击: '#b0603f', 指挥: '#4a7fc1', 被动: '#4a9c6d',
}

const ATTR_LABEL = ['攻击', '防御', '谋略', '速度']
const ROUND_CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八']


type View = 'edit' | 'report' | 'cover' | 'herobook' | 'traitbook' | 'stats' | 'book' | 'troopbook' | 'gearbook' | 'team' | 'config' | 'skillpick'

function Avatar({ id, size = 30 }: { id: string; size?: number }) {
  const h = heroById(id)
  return (
    <span className="ava" style={{ width: size, height: size, fontSize: size * 0.44, '--fc': FACTION_COLOR[h.faction] } as React.CSSProperties}>
      {h.name.replace(/^XP|^SP/, '')[0]}
    </span>
  )
}

function RLine({ line, allyNames, foeNames, subject, groupSide }: {
  line: LogLine
  allyNames: Set<string>
  foeNames: Set<string>
  subject?: string
  groupSide?: 'atk' | 'def'
}) {
  const [open, setOpen] = useState(false)
  const parts = line.text.split(/(【[^】]+】)/g)
  /** 同名武将：分组主角按本组阵营，另一个同名按敌对阵营，其余按名单归属 */
  const colorOf = (nm: string): 'atk' | 'def' | undefined => {
    if (subject && nm === subject && groupSide) return groupSide
    const inAlly = allyNames.has(nm)
    const inFoe = foeNames.has(nm)
    if (inAlly && inFoe) return groupSide === 'atk' ? 'def' : 'atk'
    if (inAlly) return 'atk'
    if (inFoe) return 'def'
    return undefined
  }
  const d = line.detail
  return (
    <div className="rp-ln"
      style={{ paddingLeft: 10 + (line.indent ?? 0) * 14 }}>
      <div className="rp-txt">
        {parts.map((pt, k) => {
          if (!pt.startsWith('【')) return <span key={k}>{pt}</span>
          const nm = pt.slice(1, -1)
          const sd = colorOf(nm)
          return <b key={k} className={sd === 'def' ? 'foe' : sd === 'atk' ? 'own' : ''}>{nm}</b>
        })}
        {d && <button className="rp-x" onClick={() => setOpen(o => !o)}>{open ? '−' : '×'}</button>}
      </div>
      {open && d && (
        <div className="rp-dt">
          <div className="rp-dt-h down">
            <span>伤害降低合计</span><b>{Math.round((d.downTotal > 0 ? d.downTotal : 0) * 100)}%</b>
          </div>
          {d.down.length === 0 && <div className="rp-dt-e empty">无</div>}
          {d.down.map((e, k) => (
            <div className="rp-dt-e down" key={'d' + k}>
              <span>【{e.who}】【{e.skill}】伤害降低</span><b>{Math.round(e.value * 100)}%</b>
            </div>
          ))}
          <div className="rp-dt-h up">
            <span>伤害提升合计</span><b>{Math.round((d.upTotal > 0 ? d.upTotal : 0) * 100)}%</b>
          </div>
          {d.up.length === 0 && <div className="rp-dt-e empty">无</div>}
          {d.up.map((e, k) => (
            <div className="rp-dt-e up" key={'u' + k}>
              <span>【{e.who}】【{e.skill}】伤害提升</span><b>{Math.round(e.value * 100)}%</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function UnitCard({ cfg, slot, team, mine, onClick }:
  { cfg: UnitCfg; slot: number; team: Team; mine: boolean; onClick: () => void }) {
  const h = heroById(cfg.heroId)
  return (
    <button className={'card' + (mine ? ' mine' : '')} onClick={onClick}
      style={{ '--fc': FACTION_COLOR[h.faction] } as React.CSSProperties}>
      <span className="pos">{POS_LABEL[team][slot]}</span>
      <Avatar id={cfg.heroId} />
      <span className="nm">{h.name.replace(/＆.*/, '')}</span>
      <span className="lv">{cfg.level}级 · 红{cfg.red}</span>
    </button>
  )
}

export default function App() {
  const [mode, setMode] = useState<Team>('atk')
  const [ours, setOurs] = useState<UnitCfg[]>(DEFAULT_OURS)
  const [foes, setFoes] = useState<UnitCfg[]>(() => {
    // 敌方开局取「豹纹刀」队伍（存在时）
    try {
      const p = loadPresets().find(x => x.name.trim() === '豹纹刀')
      if (p && p.units.length >= 3) {
        const ordered = p.side === 'def' ? p.units : [...p.units].reverse()
        return cloneUnits(ordered.slice(0, 3))
      }
    } catch { /* 忽略 */ }
    return DEFAULT_FOES
  })
  const [n, setN] = useState(5000)
  const [moraleAtk, setMoraleAtk] = useState(120)
  const [moraleDef, setMoraleDef] = useState(120)
  const [res, setRes] = useState<SimResult | null>(null)
  const [iterateId, setIterateId] = useState<string>('')
  const [activePresetId, setActivePresetId] = useState<string>(() => {
    try { return localStorage.getItem('stzb.activePreset') || '' } catch { return '' }
  })
  const [presets, setPresets] = useState<TeamPreset[]>(() => {
    const list = loadPresets()
    // 老版本预设名用的是武将名，迁移成「队伍N」
    const fixed = list.map((p, i) => {
      const names = p.units.map(u => HEROES.find(h => h.id === u.heroId)?.name ?? u.heroId).join(' / ')
      return p.name === names ? { ...p, name: `队伍${i + 1}` } : p
    })
    if (fixed.some((p, i) => p !== list[i])) savePresets(fixed)
    return fixed
  })
  const [busy, setBusy] = useState(false)
  const [showLineup, setShowLineup] = useState(false)
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [terrain, setTerrain] = useState<'field' | 'building'>('field')

  const [view, setView] = useState<View | null>(null)
  /** 部队阵容草稿：null = 未选武将 */
  const [draft, setDraft] = useState<(UnitCfg | null)[]>([null, null, null])
  const [pickFor, setPickFor] = useState<{ kind: 'draft'; slot: number } | { kind: 'unit'; team: 'atk' | 'def'; slot: number } | null>(null)
  const [skillPick, setSkillPick] = useState<{ slot: number; idx: number } | null>(null)
  const [editing, setEditing] = useState<{ team: Team; slot: number } | null>(null)

  // 让系统返回键按「战法 → 武将配置 → 选武将 → 关闭」逐层退出
  const depthRef = useRef(0)
  const stackRef = useRef<View[]>([])
  /** popOnce 自己已经改过视图，等它触发的 popstate 到了只同步深度、别再改视图 */
  const skipPopRef = useRef(false)

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      // 这次 popstate 是 popOnce 自己 back() 出来的，视图已经改过
      if (skipPopRef.current) {
        skipPopRef.current = false
        depthRef.current = stackRef.current.length
        return
      }
      const target = (e.state as { depth?: number } | null)?.depth ?? 0
      if (target < stackRef.current.length) stackRef.current.pop()
      depthRef.current = stackRef.current.length
      setView(stackRef.current[stackRef.current.length - 1] ?? null)
    }
    // 刷新后历史里可能残留旧条目，先把当前条目标成 depth 0
    try { history.replaceState({ depth: 0 }, '') } catch { /* 忽略 */ }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const push = (v: View) => {
    const top = stackRef.current[stackRef.current.length - 1]
    // 同一个页面重复打开（双击/连点）不再压栈，避免关闭后残留旧页面
    if (top === v) { setView(v); return }
    stackRef.current.push(v)
    depthRef.current = stackRef.current.length
    try { history.pushState({ depth: depthRef.current }, '') } catch { /* 忽略 */ }
    setView(v)
  }
  /** 立即更新界面，同时让浏览器历史后退一步（系统返回键仍可用） */
  const popOnce = () => {
    if (stackRef.current.length > 0) {
      stackRef.current.pop()
      setView(stackRef.current[stackRef.current.length - 1] ?? null)
      skipPopRef.current = true
      try { history.back() } catch { skipPopRef.current = false }
    } else {
      setView(null)
    }
  }

  const againIdx = useRef(0)

  const run = async (useSeed?: number) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await simulate(ours, foes, n, mode, useSeed, moraleAtk, moraleDef, terrain)
      againIdx.current = 0
      setRes(r)
    } finally {
      setBusy(false)
    }
  }

  const openUnit = (team: Team, slot: number) => {
    setEditing({ team, slot })
    push('edit')
  }

  const applyUnit = (u: UnitCfg) => {
    if (!editing) return
    const next = [...(editing.team === 'atk' ? ours : foes)]
    next[editing.slot] = u
    if (editing.team === 'atk') setOurs(next)
    else setFoes(next)
    setRes(null)
  }

  /** 把一支队伍存成预设（快照） */
  const addPreset = (units: UnitCfg[], side: 'atk' | 'def') =>
    setPresets(prev => {
      const p: TeamPreset = { id: `p${Date.now()}`, name: `队伍${prev.length + 1}`, units: cloneUnits(units), side, ts: Date.now() }
      const next = [p, ...prev]; savePresets(next); return next
    })
  /** 把预设套到我方/敌方；预设按存的时候的站位存，套用前先归一成大营/中军/前锋 */
  const applyPreset = (p: TeamPreset, side: 'atk' | 'def') => {
    const atkOrder = p.side === 'def' ? [...p.units].reverse() : p.units
    const units = side === 'def' ? [...atkOrder].reverse() : atkOrder
    if (side === 'atk') {
      setOurs(cloneUnits(units))
      setActivePresetId(p.id)
      try { localStorage.setItem('stzb.activePreset', p.id) } catch { /* 忽略 */ }
    } else setFoes(cloneUnits(units))
    setRes(null)
  }
  /** 迭代页：选某一代作为家族代表（仅影响队伍展示） */
  const setRepresentative = (p: TeamPreset, ts: number) => {
    setPresets(prev => {
      const next = prev.map(x => (x.id === p.id ? { ...x, repTs: ts === x.ts ? undefined : ts } : x))
      savePresets(next); return next
    })
  }
  /** 删除某一代历史 */
  const deleteGeneration = (p: TeamPreset, ts: number) => {
    setPresets(prev => {
      const next = prev.map(x => {
        if (x.id !== p.id) return x
        const hist = (x.history ?? []).filter(h => h.ts !== ts)
        return { ...x, history: hist, prevUnits: undefined, prevTs: undefined, repTs: x.repTs === ts ? undefined : x.repTs }
      })
      savePresets(next); return next
    })
  }
  const renamePreset = (id: string, name: string) =>
    setPresets(prev => { const next = prev.map(p => (p.id === id ? { ...p, name } : p)); savePresets(next); return next })
  const deletePreset = (id: string) =>
    setPresets(prev => { const next = prev.filter(p => p.id !== id); savePresets(next); return next })
  /** 打开配置：清空草稿，作为独立视图压栈（返回/选将后都回得到配置页） */
  const startConfig = () => { setDraft([null, null, null]); setEditingPresetId(null); push('config') }
  /** 修改已有队伍：把它的三名武将载入配置页 */
  const editPreset = (p: TeamPreset) => {
    const units = p.units.slice(0, 3).map(u => cloneUnits([u])[0])
    while (units.length < 3) units.push(null as unknown as UnitCfg)
    setDraft(units as (UnitCfg | null)[])
    setEditingPresetId(p.id)
    push('config')
  }
  /** 点武将框 → 进选将 */
  const pickHero = (slot: number) => { setPickFor({ kind: 'draft', slot }); push('herobook') }
  const chooseHero = (h: Hero) => {
    const fresh: UnitCfg = { heroId: h.id, level: 50, red: 0, points: [0, 0, 0, 0], skills: [h.mainId, null, null] }
    if (pickFor?.kind === 'draft') {
      setDraft(d => { const next = [...d]; next[pickFor.slot] = fresh; return next })
    } else if (pickFor?.kind === 'unit') {
      if (pickFor.team === 'atk') setOurs(prev => prev.map((u, i) => (i === pickFor.slot ? fresh : u)))
      else setFoes(prev => prev.map((u, i) => (i === pickFor.slot ? fresh : u)))
      setRes(null)
    }
    setPickFor(null)
    popOnce()
  }
  /** 配置里直接给草稿换战法 */
  const setDraftUnit = (slot: number, unit: UnitCfg) => {
    setDraft(d => d.map((u, i) => (i === slot ? unit : u)))
  }
  const setDraftSkill = (slot: number, idx: number, skillId: string) => {
    setDraft(d => d.map((u, i) => (
      i === slot && u ? { ...u, skills: u.skills.map((s, j) => (j === idx ? skillId : s)) } : u
    )))
  }
  /** 三个位置都有武将才存 */
  const saveDraft = () => {
    const units = draft.filter((u): u is UnitCfg => !!u)
    if (units.length !== 3) return
    if (editingPresetId) {
      // 修改已有队伍：覆盖原队伍内容，保留名称
      setPresets(prev => {
        const next = prev.map(p => {
          if (p.id !== editingPresetId) return p
          const oldHist = p.history ?? (p.prevUnits ? [{ units: p.prevUnits, ts: p.prevTs ?? p.ts }] : [])
          return {
            ...p,
            prevUnits: cloneUnits(p.units), prevTs: p.ts,
            history: [...oldHist, { units: cloneUnits(p.units), ts: p.ts }],
            units: cloneUnits(units), ts: Date.now(),
          }
        })
        savePresets(next)
        return next
      })
    } else {
      addPreset(units, 'atk')
    }
    setEditingPresetId(null)
    popOnce()
  }

  const reportRounds = res ? [...new Set(res.groups.map(g => g.round).filter(r => r > 0))] : []
  const allyNames = new Set(ours.map(c => HEROES.find(h => h.id === c.heroId)?.name ?? ''))
  const foeNames = new Set(foes.map(c => HEROES.find(h => h.id === c.heroId)?.name ?? ''))
  const rate = res ? Math.round(res.winRate * 1000) / 10 : 0
  const drawRate = res ? Math.round((res.draws / res.n) * 1000) / 10 : 0
  const loseRate = res ? Math.round((1 - res.winRate - res.draws / res.n) * 1000) / 10 : 0
  const modeWord = mode === 'atk' ? '进攻' : '防守'
  return (
    <div className="app">
      <header className="hdr">
        <div className="top-row">
          <div className="brand">
            <span className="crest" />
            <div>
              <div className="t1">战斗模拟</div>
              <div className="t2">8 回合 · 3v3</div>
            </div>
          </div>

          <div className="nav-row">
            <button onClick={() => push('herobook')}>武将</button>
            <button onClick={() => push('book')}>战法</button>
          <button onClick={() => push('troopbook')}>兵种</button>
            <button onClick={() => push('gearbook')}>宝物</button>
            <button onClick={() => push('traitbook')}>特性</button>
          </div>
        </div>

        <div className="mode-row top">
          <button className={'mode-btn' + (mode === 'atk' ? ' on' : '')} onClick={() => setMode('atk')}>进攻</button>
          <div className="seg small">
            <button onClick={() => push('team')}>队伍</button>
            <button onClick={() => push('cover')} disabled={!res}>战报</button>
          </div>
          <button className={'mode-btn' + (mode === 'def' ? ' on' : '')} onClick={() => setMode('def')}>防守</button>
        </div>
      </header>

      <div className="morale-row">
        <label className="morale-grp">
          <span className="morale-lb">我方士气</span>
          <input
            className="morale-in"
            type="number"
            inputMode="numeric"
            min={0}
            max={200}
            value={moraleAtk}
            onChange={e => {
              const v = Number(e.target.value)
              setMoraleAtk(Number.isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : 120)
            }}
            onFocus={e => e.currentTarget.select()}
          />
        </label>
        <button
          className={'terrain-btn' + (terrain === 'building' ? ' on' : '')}
          onClick={() => setTerrain(t => (t === 'field' ? 'building' : 'field'))}
          title="切换作战地形"
        >{terrain === 'building' ? '建筑' : '野地'}</button>
        <label className="morale-grp">
          <span className="morale-lb">敌方士气</span>
          <input
            className="morale-in"
            type="number"
            inputMode="numeric"
            min={0}
            max={200}
            value={moraleDef}
            onChange={e => {
              const v = Number(e.target.value)
              setMoraleDef(Number.isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : 120)
            }}
            onFocus={e => e.currentTarget.select()}
          />
        </label>
      </div>

      <section className="field">
        <div className="line">
          <div className="half">
            {ours.map((c, i) => (
              <UnitCard key={i} cfg={c} slot={i} team="atk" mine onClick={() => openUnit('atk', i)} />
            ))}
          </div>
          <div className="front"><span>前锋线</span></div>
          <div className="half">
            {foes.map((c, i) => (
              <UnitCard key={i} cfg={c} slot={i} team="def" mine={false} onClick={() => openUnit('def', i)} />
            ))}
          </div>
        </div>
      </section>

      <section className="bar">
        <div className="steps">
          <span className="steps-lb">场次</span>
          {STEPS.map(s => (
            <button key={s.v} className={n === s.v ? 'on' : ''} onClick={() => setN(s.v)}>{s.label}</button>
          ))}
        </div>
        <button className={'run' + (busy ? ' busy' : '')} onClick={() => run()} disabled={busy}>
          {busy ? '推演中…' : '开始模拟'}
        </button>
      </section>

      {res && (
        <section className="result">
          <div className="r-top">
            <div>
              <div className="lbl">我方{modeWord}</div>
              <div className="big">{rate.toFixed(1)}<span>%</span></div>
            </div>
            <div className="r-meta">
              <div>±{(res.ci * 100).toFixed(1)}%</div>
              <div>{res.n.toLocaleString()} 场</div>
              <div>{(res.ms / 1000).toFixed(2)}s</div>
            </div>
          </div>
          <div className="rbar">
            <i style={{ width: `${Math.max(3, Math.min(97, rate))}%` }} />
            <b style={{ left: '50%' }} />
          </div>
          <div className="wdl">
            <div><span className="wdl-k win">胜</span><b>{rate.toFixed(1)}%</b></div>
            <div><span className="wdl-k draw">平</span><b>{drawRate.toFixed(1)}%</b></div>
            <div><span className="wdl-k lose">负</span><b>{loseRate.toFixed(1)}%</b></div>
          </div>
          <div className="r-note">
            95% 置信区间 ±{(res.ci * 100).toFixed(1)}% · 种子 {res.seed.toString(16)}
            <button className="seed-again" onClick={() => run(res.seed)}>同种子重跑</button>
          </div>
          <button className="report-btn" onClick={() => push('cover')}>查看战报 ›</button>
        </section>
      )}


      {!res && (
        <div className="empty">
          <div className="empty-i">⚔</div>
          <p>点击武将配置红度、等级与战法</p>
          <p className="dim">当前参战 {ours.length} 人</p>
        </div>
      )}

      {/* ---------------- 武将配置（图鉴详情页完成全部编辑） ---------------- */}
      {view === 'edit' && editing && (() => {
        const u = (editing.team === 'atk' ? ours : foes)[editing.slot]
        return (
          <Gallery
            key={`edit-${editing.team}-${editing.slot}-${u.heroId}`}
            bare
            unit={u}
            posLabel={POS_LABEL[editing.team][editing.slot]}
            onClose={() => popOnce()}
            onSave={next => { applyUnit(next); popOnce() }}
            onChangeHero={() => {
              setPickFor({ kind: 'unit', team: editing.team, slot: editing.slot })
              push('herobook')
            }}
          />
        )
      })()}

      {view === 'book' && <SkillBook onClose={() => popOnce()} />}
      {view === 'traitbook' && (
        <div className="sheet-bg" onClick={() => popOnce()}>
          <div className="sheet tall" onClick={e => e.stopPropagation()}>
            <Traits onClose={() => popOnce()} />
          </div>
        </div>
      )}
      {view === 'stats' && res && <StatsPanel res={res} ours={ours} foes={foes} onClose={() => popOnce()} />}
      {view === 'troopbook' && <TroopBook onClose={() => popOnce()} />}
      {view === 'herobook' && (
        pickFor !== null
          ? <Gallery onPick={chooseHero} onClose={() => { setPickFor(null); popOnce() }} />
          : <Gallery onClose={() => popOnce()} />
      )}
      {view === 'gearbook' && <GearBook onClose={() => popOnce()} />}
      {view === 'config' && (
        <TeamConfig
          draft={draft}
          onPickHero={pickHero}
          onPickSkill={(slot, idx) => { setSkillPick({ slot, idx }); push('skillpick') }}
          onSaveUnit={setDraftUnit}
          onSave={saveDraft}
          onClose={() => popOnce()}
        />
      )}

      {view === 'skillpick' && skillPick && draft[skillPick.slot] && (
        <SkillBook
          title="选择战法"
          onClose={() => popOnce()}
          onPick={sk => { setDraftSkill(skillPick.slot, skillPick.idx, sk.id); popOnce() }}
          disabledIds={(draft[skillPick.slot]!.skills.filter((x, j) => !!x && j !== skillPick.idx) as string[])}
        />
      )}

      {view === 'team' && (
        <TeamView
          ours={ours} foes={foes} presets={presets} activeId={activePresetId}
          onSetRepresentative={setRepresentative}
          onDeleteGeneration={deleteGeneration}
          iterateId={iterateId}
          onOpenIterate={id => setIterateId(id)}
          onCloseIterate={() => setIterateId('')}
          onSavePreset={addPreset}
          onDeletePreset={deletePreset}
          onRenamePreset={renamePreset}
          onApplyPreset={applyPreset}
          onStartConfig={startConfig}
          onEditPreset={editPreset}
          onClose={() => popOnce()}
        />
      )}

      {view === 'cover' && res && (() => {
        const mk = (side: 'atk' | 'def'): TeamVM => {
          const list = res.final.filter(u => u.side === side)
            .sort((x, y) => (side === 'atk' ? x.pos - y.pos : y.pos - x.pos))
          const hp = list.reduce((a, u) => a + Math.max(0, u.hp), 0)
          const maxHp = list.reduce((a, u) => a + u.maxHp, 0)
          const morale = list.length ? Math.round(list.reduce((a, u) => a + u.morale, 0) / list.length) : 100
          return {
            hp, maxHp, morale,
            cards: list.map(u => {
              const h = HEROES.find(x => x.name === u.name)
              const cfg = [...ours, ...foes].find(c => c.heroId === h?.id)
              return {
                name: u.name,
                faction: h?.faction ?? '群',
                troop: (cfg?.troop ? troopByName(cfg.troop)?.family : undefined) ?? h?.troop ?? 'archer',
                troopIcon: cfg?.troop ? troopByName(cfg.troop)?.icon.replace('/ui/troops/', '').replace('.png', '') : undefined,
                cost: Math.round(h?.cost ?? 3),
                range: Math.max(1, (h?.range ?? 3) + (() => {
                  const ct = cfg?.troop ? troopByName(cfg.troop) : undefined
                  const names = [...(ct?.traits.map(x => x.name) ?? []), ...(cfg?.learned ?? [])].filter(Boolean) as string[]
                  return (names.includes('短兵') ? -1 : 0) + (names.includes('远离') || names.includes('策马') ? 1 : 0)
                })()),
                stars: 5, awake: cfg?.red ?? 0,
                bp: u.hp, loss: Math.max(0, u.maxHp - u.hp),
                lv: cfg?.level ?? 50, plus: 0,
                heroId: h?.id ?? 'guard',
                treasure: cfg?.treasure
                  ? { name: GEAR_INFO[String(cfg.treasure.tierId)]?.n ?? '', affix: cfg.treasure.forge?.name }
                  : undefined,
              }
            }),
          }
        }
        return <ReportCover enemy={mk('def')} ally={mk('atk')} seal={res.result}
          onLog={() => push('report')}
          onStats={() => push('stats')}
          onLineup={() => { setShowLineup(true); push('report') }}
          onClose={() => popOnce()}
          onAgain={() => {
            const idx = (againIdx.current += 1)
            simulateOnce(ours, foes, res.seed, idx, moraleAtk, moraleDef, mode, terrain).then(one => {
              setRes(r => r ? {
                ...r, final: one.final, groups: one.groups, log: one.log, rounds: one.rounds,
                // 重打一场后印章必须跟着这一场的胜负走，否则会出现「战败盖平」
                result: resultOf(one.win),
              } : r)
            })
          }} />
      })()}

      {view === 'report' && res && (
        <div className="report">
          <header className="rp-hd">
            <BackButton onClick={() => popOnce()} />
            <span className="rp-title">战报</span>
            <button className="rp-lineup" onClick={() => push('stats')}>统计</button>
            <button className="rp-lineup" onClick={() => setShowLineup(v => !v)}>阵容</button>
          </header>
          {(() => {
            const now = [
              ...ours.map(c => ({ side: 'atk', name: HEROES.find(h => h.id === c.heroId)?.name ?? '', skills: c.skills.filter(Boolean).map(id => ENGINE_SKILLS.find(k => k.id === id)?.name ?? id) })),
              ...foes.map(c => ({ side: 'def', name: HEROES.find(h => h.id === c.heroId)?.name ?? '', skills: c.skills.filter(Boolean).map(id => ENGINE_SKILLS.find(k => k.id === id)?.name ?? id) })),
            ]
            const stale = JSON.stringify(now) !== JSON.stringify(res.lineup)
            return stale ? <div className="rp-stale">当前配置已变更，这份战报是修改前的结果 · 重新模拟后再看</div> : null
          })()}
          {showLineup && (
            <div className="rp-lineupbox">
              {res.lineup.map((u, i) => (
                <div key={i} className={'rp-lu ' + u.side}>
                  <b>{u.name}</b>
                  <span>{u.skills.join(' / ') || '（无战法）'}</span>
                </div>
              ))}
            </div>
          )}
          {reportRounds.length > 0 && (
            <nav className="rp-nav">
              {reportRounds.map((n, i) => (
                <span key={n} className="rp-nav-item">
                  {i > 0 && <i className="rp-nav-sep" />}
                  <button
                    onClick={() => document.getElementById('rp-r' + n)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  >{'一二三四五六七八九十'[n - 1] ?? n}</button>
                </span>
              ))}
            </nav>
          )}
          <div className="rp-body">
            {res.groups.map((g, i) => {
              const newRound = g.round > 0 && (i === 0 || res.groups[i - 1].round !== g.round)
              return (
                <div key={i}>
                  {newRound && <div className="rp-round" id={'rp-r' + g.round}>第 {g.round} 回合</div>}
                  {g.kind === 'section' ? (
                    <div className="rp-grp sec">
                      <div className="rp-gh"><span className="rp-nm">{g.title}</span></div>
                      {g.lines.map((l, j) => (
                        <RLine key={j} line={l} allyNames={allyNames} foeNames={foeNames} groupSide={g.side} />
                      ))}
                    </div>
                  ) : (
                    <div className={'rp-grp ' + g.side}>
                      <div className="rp-gh">
                        <span className="rp-ava">{g.title.replace(/ .*/, '').replace(/^XP|^SP/, '')[0]}</span>
                        <span className="rp-nm">{g.title}</span>
                        {g.hp > 0 && <span className="rp-hp">兵力 {Math.round(g.hp)}</span>}
                      </div>
                      {g.lines.map((l, j) => (
                        <RLine key={j} line={l} allyNames={allyNames} foeNames={foeNames} groupSide={g.side}
                          subject={g.title.replace(/^【/, '').replace(/】.*$/, '')} />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
