import { useEffect, useRef, useState } from 'react'
import { DEFAULT_FOES, DEFAULT_OURS, HEROES, SKILLS, calcStats, calcTroops } from '../data'
import Gallery from '../Gallery'
import SkillBook from '../SkillBook'
import { Battle, type LogLine } from '../engine/battle'
import type { UnitSeed } from '../engine/battle'
import type { EngineSkill } from '../engine/types'
import { ENGINE_SKILLS } from '../engine/skilldata'
import BackButton from '../BackButton'
import ReportCover, { type TeamVM } from './ReportCover'

type Side = 'atk' | 'def'

interface Snap {
  uid: number
  name: string
  side: Side
  pos: number
  hp: number
  maxHp: number
  speed: number
  alive: boolean
  buffs: { type: string; amount: number; skill: string }[]
}

interface Line { id: number; text: string; side: Side | 'sys'; indent: number; head?: boolean; detail?: { up?: { who: string; skill: string; value: number }[]; down?: { who: string; skill: string; value: number }[] } }
interface SlotCfg { heroId: string; skills: (string | null)[] }
interface BattleState { round: number; order: number[]; acted: number[]; current: number | null }

const CN: Record<string, string> = {
  cowardice: '怯战', hesitation: '犹豫', confusion: '混乱', rampage: '暴走', siege: '围困', taunt: '挑衅',
  burning: '燃烧', panic: '恐慌', unrest: '动摇', sorcery: '妖术', ignite: '火攻',
  attack_buff: '攻击', defense_buff: '防御', strategy_buff: '谋略', speed_buff: '速度',
  damage_boost: '增伤', damage_reduce: '减伤', evasion: '规避', combo: '连击', split: '分兵',
  insight: '洞察', cover: '援护', rest: '休整', first_aid: '急救', counter: '反击',
  trigger_boost: '发动率', ignore_def: '无视防御', ignore_evasion: '无视规避',
}
const cn = (t: string) => CN[t] ?? t
const KIND: Record<string, string> = { active: '主动', pursuit: '追击', command: '指挥', passive: '被动' }
const MAX_ROUND = 8

let seq = 0
const alive = (u: Snap) => u.alive && u.hp > 0

const defaultCfg = (cfgs: typeof DEFAULT_OURS): SlotCfg[] =>
  cfgs.map(c => ({ heroId: c.heroId, skills: [c.skills[0] ?? null, c.skills[1] ?? null, c.skills[2] ?? null] }))

function ReportScroll({ bodyRef, deps }: { bodyRef: React.RefObject<HTMLDivElement | null>; deps: number }) {
  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [deps])
  return null
}

export default function Demo() {
  const [oursCfg, setOursCfg] = useState<SlotCfg[]>(() => defaultCfg(DEFAULT_OURS))
  const [foesCfg, setFoesCfg] = useState<SlotCfg[]>(() => defaultCfg(DEFAULT_FOES))
  const [units, setUnits] = useState<Snap[]>([])
  const [battle, setBattle] = useState<BattleState>({ round: 0, order: [], acted: [], current: null })
  const [started, setStarted] = useState(false)
  const [log, setLog] = useState<Line[]>([])
  const [dragUid, setDragUid] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [report, setReport] = useState(false)
  const [cover, setCover] = useState(false)
  const [openDetail, setOpenDetail] = useState<Record<number, boolean>>({})
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({})
  const reportBody = useRef<HTMLDivElement>(null)
  const lineupRef = useRef<{ ours: string[]; foes: string[] }>({ ours: [], foes: [] })
  const logRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const dragStart = useRef(0)

  const engine = useRef<Battle | null>(null)
  /** uid -> 每个槽位在引擎 skills 数组里的下标（-1 表示空） */
  const slotMap = useRef<Record<number, number[]>>({})
  const skillDefs = useRef<Record<number, (EngineSkill | null)[]>>({})

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  const HILITE = /(损失\d+兵力(?:\(\d+\))?|恢复了\d+兵力(?:\(\d+\))?|阵亡|陷入【[^】]+】|规避了本次伤害)/g
  const renderText = (text: string) =>
    text.split(HILITE).map((part, i) => {
      if (!part) return null
      if (/^损失\d+兵力/.test(part)) return <span key={i} className="hl-loss">{part}</span>
      if (/^恢复了\d+兵力/.test(part)) return <span key={i} className="hl-heal">{part}</span>
      if (part === '阵亡') return <span key={i} className="hl-die">{part}</span>
      if (/^陷入【/.test(part)) return <span key={i} className="hl-ctrl">{part}</span>
      if (part === '规避了本次伤害') return <span key={i} className="hl-dodge">{part}</span>
      return part
    })

  const toLines = (raw: LogLine[], all: Snap[]): Line[] =>
    raw.map(l => {
      const head = !!l.section
      const m = l.text.match(/【([^】]+)】/)
      const owner = m ? all.find(u => u.name === m[1]) : undefined
      return { id: ++seq, text: l.text, side: owner ? owner.side : 'sys', indent: l.indent ?? 0, head, detail: (l as { detail?: Line['detail'] }).detail }
    })

  const seedOf = (side: Side, pos: number, cfg: SlotCfg, uid: number): UnitSeed => {
    const hero = HEROES.find(h => h.id === cfg.heroId)!
    const [atk, def, strategy, speed] = calcStats(hero, 50, [0, 0, 0, 0] as number[])
    const defs = cfg.skills.map(id => (id ? ENGINE_SKILLS.find(k => k.id === id) ?? null : null))
    const idx: number[] = []
    const skills: EngineSkill[] = []
    for (const sk of defs) {
      if (sk) { idx.push(skills.length); skills.push(sk) } else idx.push(-1)
    }
    slotMap.current[uid] = idx
    skillDefs.current[uid] = defs
    return {
      name: hero.name, side, pos, hp: 9000, atk, def, strategy, speed,
      range: hero.range, faction: hero.faction, troop: hero.troop ?? '', skills,
    }
  }

  const start = () => {
    slotMap.current = {}
    const ours = oursCfg.map((c, i) => seedOf('atk', i, c, i))
    const foes = foesCfg.map((c, i) => seedOf('def', i, c, i + 3))
    const b = new Battle(0x20240501, ours, foes, true)
    engine.current = b
    const desc = (cfgs: SlotCfg[]) => cfgs.map(c => {
      const hero = HEROES.find(h => h.id === c.heroId)!
      const sk = c.skills.map(id => (id ? SKILLS.find(x => x.id === id)?.name ?? id : '—')).join(' / ')
      return `${hero.name}（${sk}）`
    })
    lineupRef.current = { ours: desc(oursCfg), foes: desc(foesCfg) }

    const prep = b.manualPrep()
    const snap = b.manualUnits()
    const round1 = b.manualRoundStart(1)
    const order = b.manualOrder()
    const cur = order[0] ?? null
    setUnits(snap)
    setLog([...toLines(prep, snap), ...toLines(round1, snap)])
    setBattle({ round: 1, order, acted: cur === null ? [] : [cur], current: cur })
    setStarted(true)
  }

  /** 执行一次行动（战法或普攻），不自动轮到下一位 */
  const perform = (slot: number | null) => {
    const b = engine.current
    if (!b || battle.current === null) return
    const uid = battle.current
    const slotIdx = slot === null ? null : slotMap.current[uid]?.[slot] ?? -1
    const raw = b.manualAct(uid, slotIdx !== null && slotIdx < 0 ? null : slotIdx)
    const snap = b.manualUnits()
    const out = toLines(raw, snap)
    setUnits(snap)
    setLog(p => [...p.slice(-400), ...out])
    setBattle({ ...battle, acted: battle.acted.includes(uid) ? battle.acted : [...battle.acted, uid] })
  }

  /** 不发动战法：跳过当前武将，轮到下一位 */
  const skip = () => {
    const b = engine.current
    if (!b || battle.current === null) return
    const uid = battle.current
    const snap0 = b.manualUnits()
    const acted = battle.acted.includes(uid) ? battle.acted : [...battle.acted, uid]
    const idx = battle.order.indexOf(uid)
    let found: number | null = null
    for (let i = idx + 1; i < battle.order.length; i++) {
      const u = snap0.find(x => x.uid === battle.order[i])
      if (u && u.alive && !acted.includes(u.uid)) { found = u.uid; break }
    }
    const out: Line[] = []
    if (found === null) {
      const a = snap0.filter(u => u.side === 'atk' && u.alive).length
      const d = snap0.filter(u => u.side === 'def' && u.alive).length
      if (a === 0 || d === 0) {
        out.push({ id: ++seq, text: a === 0 ? '敌方获胜' : '我方获胜', side: 'sys', indent: 0, head: true })
        setLog(p => [...p.slice(-400), ...out]); setBattle({ ...battle, acted, current: null })
        return
      }
      if (battle.round >= MAX_ROUND) {
        out.push({ id: ++seq, text: '回合上限，结束', side: 'sys', indent: 0, head: true })
        setLog(p => [...p.slice(-400), ...out]); setBattle({ ...battle, acted, current: null })
        return
      }
      const round = battle.round + 1
      const rs = b.manualRoundStart(round)
      const order2 = b.manualOrder()
      const cur2 = order2[0] ?? null
      const snap2 = b.manualUnits()
      out.push(...toLines(rs, snap2))
      setUnits(snap2)
      setLog(p => [...p.slice(-400), ...out])
      setBattle({ round, order: order2, acted: cur2 === null ? [] : [cur2], current: cur2 })
      return
    }
    setLog(p => [...p.slice(-400), ...out])
    setBattle({ ...battle, acted, current: found })
  }

  /** 手动指定当前行动的武将（点行动顺序条） */
  const selectUnit = (uid: number) => {
    const u = units.find(x => x.uid === uid)
    if (!u || !alive(u)) return
    setBattle({ ...battle, current: uid })
  }

  const buildExport = () => {
    const t = new Date()
    const p2 = (n: number) => String(n).padStart(2, '0')
    const ts = `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}`
    const lines: string[] = []
    lines.push(`# seed=0x20240501 time=${ts} round=${battle.round}`)
    lineupRef.current.ours.forEach((x, i) => lines.push(`# OURS${i + 1} ${x}`))
    lineupRef.current.foes.forEach((x, i) => lines.push(`# FOES${i + 1} ${x}`))
    lines.push('# format=[R回合][行动者] 内容（缩进=层级）')
    lines.push('')
    let round = 0
    let actor = '-'
    for (const l of log) {
      const mh = l.text.match(/^第\s*(\d+)\s*回合/)
      if (l.head) {
        if (mh) round = Number(mh[1])
        else if (l.text.includes('准备回合')) round = 0
      }
      const ma = l.text.match(/^【([^】]+)】行动开始/)
      if (ma) actor = ma[1]
      const pad = '  '.repeat(l.indent ?? 0)
      lines.push(`[R${round}][${actor}] ${pad}${l.text}`)
    }
    lines.push('')
    lines.push('--- 结束时兵力 ---')
    for (const u of units) {
      lines.push(`[HP] ${u.side === 'atk' ? 'OURS' : 'FOES'} ${u.name} ${u.hp}/${u.maxHp}${alive(u) ? '' : ' DEAD'}`)
    }
    return lines.join('\n')
  }

  const copyExport = async () => {
    try { await navigator.clipboard.writeText(buildExport()) } catch { /* ignore */ }
  }

  const back = () => {
    engine.current = null
    setStarted(false); setUnits([]); setLog([])
    setBattle({ round: 0, order: [], acted: [], current: null })
  }

  /* ---------------- 拖动调整顺序 ---------------- */

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragUid === null || !barRef.current) return
    const rect = barRef.current.getBoundingClientRect()
    const n = battle.order.length
    if (!n) return
    const slot = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - rect.left) / rect.width) * n)))
    const from = battle.order.indexOf(dragUid)
    if (slot === from || from < 0) return
    const next = battle.order.slice()
    next.splice(from, 1)
    next.splice(slot, 0, dragUid)
    setBattle({ ...battle, order: next })
  }

  /* ---------------- 编成页 ---------------- */

  const [picker, setPicker] = useState<{ kind: 'hero' | 'skill'; side: Side; i: number; k: number } | null>(null)

  const cfgEditor = (list: SlotCfg[], set: (v: SlotCfg[]) => void, side: Side) => (
    <div className="dm-cfg">
      <div className={'dm-cfgtitle ' + side}>{side === 'atk' ? '我方' : '敌方'}</div>
      {list.map((c, i) => (
        <div className="dm-cfgrow" key={i}>
          <button className="dm-pickbtn" onClick={() => setPicker({ kind: 'hero', side, i, k: 0 })}>
            {HEROES.find(h => h.id === c.heroId)?.name ?? '选择武将'}
          </button>
          {[1, 2].map(k => {
            const sid = c.skills[k]
            const sname = sid ? (SKILLS.find(x => x.id === sid)?.name ?? sid) : '（空）'
            return (
              <button key={k} className="dm-pickbtn" onClick={() => setPicker({ kind: 'skill', side, i, k })}>
                {sname}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )

  if (!started) {
    return (
      <div className="dm">
        <header className="dm-hd">
          <span className="dm-title">战法推演 · 编成</span>
          <span className="dm-round" />
          <button className="dm-reset" onClick={() => {
            setOursCfg(defaultCfg(DEFAULT_OURS))
            setFoesCfg(defaultCfg(DEFAULT_FOES))
          }}>默认</button>
        </header>
        <div className="dm-setup">
          {cfgEditor(oursCfg, setOursCfg, 'atk')}
          {cfgEditor(foesCfg, setFoesCfg, 'def')}
        </div>
        <button className="dm-go" onClick={start}>开始测试</button>

        {picker && (
          <div className="dm-picker">
            {picker.kind === 'hero' ? (
              <Gallery
                onClose={() => setPicker(null)}
                onPick={h => {
                  const list = picker.side === 'atk' ? oursCfg : foesCfg
                  const set = picker.side === 'atk' ? setOursCfg : setFoesCfg
                  const next = list.slice()
                  next[picker.i] = { heroId: h.id, skills: [h.mainId ?? null, next[picker.i].skills[1], next[picker.i].skills[2]] }
                  set(next)
                  setPicker(null)
                }}
              />
            ) : (
              <SkillBook
                onClose={() => setPicker(null)}
                onPick={picked => {
                  const list = picker.side === 'atk' ? oursCfg : foesCfg
                  const set = picker.side === 'atk' ? setOursCfg : setFoesCfg
                  const next = list.slice()
                  const sk = [...next[picker.i].skills]
                  sk[picker.k] = SKILLS.find(x => x.name === picked.name)?.id ?? null
                  next[picker.i] = { ...next[picker.i], skills: sk }
                  set(next)
                  setPicker(null)
                }}
              />
            )}
          </div>
        )}
      </div>
    )
  }

  const cur = units.find(u => u.uid === battle.current) ?? null
  const ours = units.filter(u => u.side === 'atk')
  const foes = units.filter(u => u.side === 'def')

  const unitCard = (u: Snap) => (
    <div key={u.uid} className={'dm-unit ' + u.side + (alive(u) ? '' : ' dead') + (cur && cur.uid === u.uid ? ' active' : '')}>
      <div className="dm-uname">{u.name}</div>
      <div className="dm-hpbar"><i style={{ width: Math.max(0, (u.hp / u.maxHp) * 100) + '%' }} /></div>
      <div className="dm-hpnum">{u.hp}</div>
      <div className="dm-buffs">{u.buffs.slice(-3).map((b, i) => <span key={i} className="dm-buff">{cn(b.type)}</span>)}</div>
    </div>
  )

  const grid = (list: Snap[], side: Side) =>
    [0, 1, 2].map(row => (
      <div className="dm-srow" key={side + row}>
        {list.map(u => {
          const sk = skillDefs.current[u.uid]?.[row] ?? null
          const auto = !!sk && (sk.type === 'passive' || sk.type === 'command')
          const myTurn = cur?.uid === u.uid
          const clickable = !!sk && !auto && alive(u) && myTurn
          return (
            <button
              key={u.uid + '-' + row}
              className={'dm-skill ' + side + (sk ? '' : ' empty') + (auto ? ' auto' : '') + (!clickable && sk && !auto ? ' off' : '')}
              disabled={!clickable}
              onClick={() => clickable && perform(row)}
            >
              {sk ? (<><span className="dm-sname">{sk.name}</span><span className="dm-stype">{KIND[sk.type]}</span></>) : (<span className="dm-sempty">—</span>)}
            </button>
          )
        })}
      </div>
    ))

  return (
    <div className="dm">
      <header className="dm-hd">
        <span className="dm-title">战法推演</span>
        <span className="dm-round">第 {battle.round} 回合</span>
        <button className="dm-reset" onClick={() => setCover(true)}>战报</button>
        <button className="dm-reset" onClick={() => setExporting(true)}>日志</button>
        <button className="dm-reset" onClick={back}>重开</button>
      </header>

      <div className="dm-bar" ref={barRef} onPointerMove={onPointerMove} onPointerUp={() => setDragUid(null)} onPointerLeave={() => setDragUid(null)}>
        {battle.order.map(uid => {
          const u = units.find(x => x.uid === uid)
          if (!u) return null
          const state = uid === battle.current ? ' now' : battle.acted.includes(uid) ? ' done' : ''
          return (
            <div
              key={uid}
              className={'dm-chip ' + u.side + state + (dragUid === uid ? ' drag' : '')}
              onPointerDown={e => {
                dragStart.current = e.clientX
                setDragUid(uid)
                ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
              }}
              onPointerUp={e => {
                if (Math.abs(e.clientX - dragStart.current) < 8) selectUnit(uid)
                setDragUid(null)
              }}
            >
              {u.name}
            </div>
          )
        })}
      </div>

      <div className="dm-board">
        <div className="dm-units">{ours.map(unitCard)}</div>
        <div className="dm-skills">{grid(ours, 'atk')}</div>
        <div className="dm-mid"><div className="dm-line" /><span>敌方战法</span><div className="dm-line" /></div>
        <div className="dm-skills">{grid(foes, 'def')}</div>
        <div className="dm-units">{foes.map(unitCard)}</div>
      </div>

      <div className="dm-actions">
        <button className="dm-atk" disabled={!cur} onClick={() => perform(null)}>普通攻击</button>
        <button className="dm-skip" disabled={!cur} onClick={skip}>不发动战法（下一位）</button>
      </div>

      <div className="dm-log" ref={logRef}>
        {log.map(l => (
          <div key={l.id} className={'dm-ln ' + (l.head ? 'sys head' : l.side)} style={{ paddingLeft: 8 + l.indent * 14 }}>{l.text}</div>
        ))}
      </div>

      {cover && (() => {
        const team = (side: Side, reverse: boolean): TeamVM => {
          const list = units.filter(u => u.side === side).sort((a, b) => reverse ? b.pos - a.pos : a.pos - b.pos)
          const hp = list.reduce((a, u) => a + Math.max(0, u.hp), 0)
          const maxHp = list.reduce((a, u) => a + u.maxHp, 0)
          return {
            hp, maxHp, morale: 100,
            cards: list.map(u => {
              const h = HEROES.find(x => x.name === u.name)
              return {
                name: u.name,
                faction: h?.faction ?? '群',
                troop: h?.troop ?? 'archer',
                cost: Math.round(h?.cost ?? 3),
                range: h?.range ?? 3,
                stars: 5, awake: 0,
                bp: Math.max(0, Math.round(u.hp)),
                loss: Math.max(0, Math.round(u.maxHp - u.hp)),
                lv: 50, plus: 0,
                heroId: h?.id ?? 'guard',
              }
            }),
          }
        }
        const foes = units.filter(u => u.side === 'def')
        const allies = units.filter(u => u.side === 'atk')
        const seal = foes.every(u => !u.alive) ? 'win' : allies.every(u => !u.alive) ? 'lose' : null
        return <ReportCover enemy={team('def', true)} ally={team('atk', false)} seal={seal}
          onLog={() => { setCover(false); setReport(true) }} onClose={() => setCover(false)} />
      })()}

      {report && <ReportScroll bodyRef={reportBody} deps={log.length} />}
      {report && (
        <div className="dm-report">
          <header className="dm-rhd">
            <BackButton onClick={() => setReport(false)} />
            <span className="dm-rtitle">战报</span>
            <span className="dm-rround">{battle.round} 回合</span>
          </header>
          <div className="dm-rbody" ref={reportBody}>
            {(() => {
              const cards: { key: number; title: string; side: Side | 'sys'; lines: Line[] }[] = []
              for (const l of log) {
                if (l.head) cards.push({ key: l.id, title: l.text, side: l.side, lines: [] })
                else if (cards.length) cards[cards.length - 1].lines.push(l)
                else cards.push({ key: l.id, title: '', side: l.side, lines: [l] })
              }
              return cards.map(c => {
                const m = c.title.match(/【([^】]+)】/)
                const hero = m ? m[1] : ''
                return (
                  <section key={c.key} className={'dm-card ' + c.side}>
                    {c.title && (
                      <div className="dm-chead" onClick={() => setCollapsed(o => ({ ...o, [c.key]: !o[c.key] }))}>
                        <span className="dm-caret">{collapsed[c.key] ? '▸' : '▾'}</span>
                        {hero && <span className={'dm-ava ' + c.side}>{hero.slice(0, 1)}</span>}
                        <span className="dm-ctitle">{hero ? hero + ' 行动阶段' : c.title}</span>
                      </div>
                    )}
                    <div className="dm-clines" style={collapsed[c.key] ? { display: 'none' } : undefined}>
                      {c.lines.map(l => (
                        <div key={l.id} className={'dm-rl ' + l.side} style={{ paddingLeft: 10 + l.indent * 15 }}>
                          <span className="dm-rtext">{renderText(l.text)}</span>
                          {l.detail && (l.detail.up?.length || l.detail.down?.length) ? (
                            <button className="dm-dbtn" onClick={() => setOpenDetail(o => ({ ...o, [l.id]: !o[l.id] }))}>
                              {openDetail[l.id] ? '−' : '+'}
                            </button>
                          ) : null}
                          {l.detail && openDetail[l.id] && (
                            <div className="dm-detail">
                              {!!l.detail.down?.length && (
                                <>
                                  <div className="dm-drow dm-dhead"><span>伤害降低合计</span><b className="down">{(l.detail.down.reduce((a, b) => a + b.value, 0) * 100).toFixed(0)}%</b></div>
                                  {l.detail.down.map((d, i) => (
                                    <div key={i} className="dm-drow"><span>【{d.who}】【{d.skill}】</span><b className="down">{(d.value * 100).toFixed(0)}%</b></div>
                                  ))}
                                </>
                              )}
                              {!!l.detail.up?.length && (
                                <>
                                  <div className="dm-drow dm-dhead"><span>伤害提升合计</span><b className="up">{(l.detail.up.reduce((a, b) => a + b.value, 0) * 100).toFixed(0)}%</b></div>
                                  {l.detail.up.map((d, i) => (
                                    <div key={i} className="dm-drow"><span>【{d.who}】【{d.skill}】</span><b className="up">{(d.value * 100).toFixed(0)}%</b></div>
                                  ))}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )
              })
            })()}
          </div>
        </div>
      )}

      {exporting && (
        <div className="dm-mask" onClick={() => setExporting(false)}>
          <div className="dm-modal" onClick={e => e.stopPropagation()}>
            <div className="dm-mtitle">战斗日志（可复制给我）</div>
            <textarea className="dm-ta" readOnly value={buildExport()} />
            <div className="dm-mrow">
              <button className="dm-reset" onClick={copyExport}>复制</button>
              <button className="dm-reset" onClick={() => setExporting(false)}>关闭</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
