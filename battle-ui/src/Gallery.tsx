import { useMemo, useRef, useState } from 'react'
import { HEROES, calcTroops, totalPoints, trimPoints, LEVEL_MIN, LEVEL_MAX, RED_MAX, SKILLS, type Hero, type UnitCfg } from './data'
import './gallery.css'
import { portraitSources } from './portrait'
import { SKILL_META, TYPE_ICON, ringOf, badgeOf } from './engine/skillmeta'
import { ENGINE_SKILLS } from './engine/skilldata'
import BackButton from './BackButton'
import SkillBook from './SkillBook'
import SkillDetailSheet from './SkillDetailSheet'
import { chizhongBonus } from './traitGrowth'
import Traits, { TRAITS } from './Traits'
import { TROOPS, FAMILY_LABEL, FAMILY_LEARNABLE, TROOP_RANGE_DELTA, troopByName } from './troops'
import { GEAR_INFO, FORGE_GROUPS } from './engine/gearextra'
import type { TreasureLoadout } from './engine/types'
import { TROOP_LEARN } from './trooplearn'
import { TROOP_ICON_ALIAS } from './troopicons'

const LEARNABLE = SKILLS.filter(s => !HEROES.some(h => h.mainId === s.id))

const TROOP_ICON: Record<string, string> = {
  cavalry: 'sowar_01_s',
  infantry: 'infantry_01_s',
  archer: 'archer_01_s',
}
const TROOP_CN: Record<string, string> = { cavalry: '骑', infantry: '步', archer: '弓' }
const FACTION_FILE: Record<string, string> = { 魏: 'wei', 蜀: 'shu', 吴: 'wu', 群: 'qun', 晋: 'jin', 汉: 'han' }

function Card({ h, onClick }: { h: Hero; onClick: () => void }) {
  const [idx, setIdx] = useState(0)
  const sources = portraitSources(h.id)
  const faction = h.faction ?? '群'
  return (
    <button className="gl-card" onClick={onClick}>
      <div className="gl-inner">
        <img
          className="gl-art" src={sources[idx]} alt=""
          onError={() => setIdx(i => Math.min(i + 1, sources.length - 1))}
        />
        <img className="gl-frame" src="/ui/gal/frame_clean.png" alt="" />
        <img className="gl-namebar" src={`/ui/gal/namebar_${faction}.png`} alt="" />
        <img className="gl-faction" src={`/ui/gal/dia_${faction}.png`} alt="" />
        <span
          className="gl-name"
          style={(() => {
            const n = Array.from(h.name).length
            const fs = n <= 4 ? 12.4 : Math.max(7.4, (12.4 * 4) / n)
            return { fontSize: `${fs}cqw`, lineHeight: n > 6 ? 1.28 : 1.86 }
          })()}
        >{Array.from(h.name).map((ch, i) => <i key={i}>{ch}</i>)}</span>
        <div className="gl-stars">
          {Array.from({ length: 5 }).map((_, i) => (
            <img key={i} src={i === 0 ? '/ui/gal/star_r.png' : '/ui/gal/star_g.png'} alt="" />
          ))}
        </div>
        <div className="gl-foot">
          <span className="gl-lv">Lv.1</span>
          <span className="gl-cost">
            <img className="gl-costicon" src="/ui/gal/cost_icon.png" alt="" />
            <b>{h.cost}</b>
          </span>
          <span className="gl-troop">
            <img className="gl-dia" src="/ui/troop_diamond.png" alt="" />
            <img className="gl-sym" src={`/ui/troops/${TROOP_ICON[h.troop ?? 'archer'] ?? 'archer_01_s'}.png`} alt="" />
            <b className="gl-tlv">{h.range}</b>
          </span>
        </div>
      </div>
    </button>
  )
}

function DetailPortrait({ id }: { id: string }) {
  const sources = portraitSources(id)
  const [idx, setIdx] = useState(0)
  return (
    <img
      src={sources[idx]} alt=""
      onError={() => setIdx(i => Math.min(i + 1, sources.length - 1))}
    />
  )
}


const ALIAS_ICON: Record<string, string> = Object.fromEntries(
  Object.entries(TROOP_ICON_ALIAS).map(([file, name]) => [name, `/ui/troops/${file}_s.png`]),
)

const FAMILY_FALLBACK: Record<string, 'infantry' | 'cavalry' | 'archer'> = {
  白衣死士: 'infantry',
}

const BASIC_TROOPS = ['步兵', '骑兵', '弓兵']

function loadLearned(key: string): (string | null)[] {
  try {
    const arr = JSON.parse(localStorage.getItem(key) ?? '[]')
    return [arr[0] ?? null, arr[1] ?? null]
  } catch { return [null, null] }
}

/** 高级兵种的两个可学习特性（本兵系 5 选 2，存本地） */
function TraitSlots({ heroId, troop, family }: {
  heroId: string; troop: string; family: 'infantry' | 'cavalry' | 'archer'
}) {
  const key = `stzb.learn.${heroId}.${troop}`
  const [picked, setPicked] = useState<(string | null)[]>(() => loadLearned(key))
  const [open, setOpen] = useState<number | null>(null)
  const pool = FAMILY_LEARNABLE[family]
  const save = (next: (string | null)[]) => {
    setPicked(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* 忽略 */ }
  }
  const choose = (n: string) => {
    if (open === null) return
    const next = [...picked]
    next[open] = n
    save(next)
    setOpen(null)
  }
  return (
    <div className="gd-learn">
      <div className="gd-learnh">可学习特性（{FAMILY_LABEL[family]}通用，选 2）</div>
      <div className="gd-learnslots">
        {[0, 1].map(i => (
          <button
            key={i}
            className={'gd-learnslot' + (picked[i] ? ' on' : '')}
            onClick={() => setOpen(open === i ? null : i)}
          >{picked[i] ?? '＋ 可学习'}</button>
        ))}
      </div>
      {open !== null && (
        <div className="gd-learnpick">
          {pool.map(n => {
            const used = picked.some((x, j) => j !== open && x === n)
            return (
              <button key={n} disabled={used} className={picked[open] === n ? 'on' : ''} onClick={() => choose(n)}>{n}</button>
            )
          })}
          {picked[open] && <button className="clr" onClick={() => { const next = [...picked]; next[open] = null; save(next); setOpen(null) }}>清除</button>}
        </div>
      )}
    </div>
  )
}

function TroopPane({ hero, sel, onSelect }: { hero: Hero; sel: string; onSelect: (name: string) => void }) {
  const learn = TROOP_LEARN[hero.id]
  const baseName = learn ? `${learn.base}兵` : `${TROOP_CN[hero.troop ?? 'archer']}兵`
  const names = learn ? [baseName, ...learn.learn] : [baseName]
  const byName = new Map(TROOPS.map(t => [t.name, t]))

  return (
    <div className="gd-trooplist">
      {names.map((name, i) => {
        const t = byName.get(name)
        const icon = t?.icon ?? ALIAS_ICON[name]
        return (
          <div key={name} className={'gd-tcard' + (name === sel ? ' cur' : '')} onClick={() => onSelect(name)}>
            <div className="gd-tcard-h">
              <span className="gd-tcardicon">
                <img src="/ui/troop_diamond.png" alt="" />
                {icon && <img className="gd-tsym" src={icon} alt="" />}
              </span>
              <b>{name}</b>
              <em className={'gd-tag ' + (name === sel ? 'cur' : 'adv')}>{name === sel ? '当前' : '可转换'}</em>
            </div>
            <div className="gd-tmeta">
              {t ? FAMILY_LABEL[t.family] : (FAMILY_FALLBACK[name] ? FAMILY_LABEL[FAMILY_FALLBACK[name]] : '兵系待补')}
              {t && t.counters.length > 0 && ` · 克制 ${t.counters.map(c => FAMILY_LABEL[c]).join('、')}`}
            </div>
            {t && t.traits.length > 0 ? t.traits.map(tr => (
              <div className="gd-tline" key={tr.name}><b>{tr.name}</b><span>{tr.desc}</span></div>
            )) : (
              <div className="gd-tline gd-tnone">{t ? '无固有特性' : '特性待补'}</div>
            )}
            {i > 0 && !BASIC_TROOPS.includes(name) && (() => {
              const fam = t?.family ?? FAMILY_FALLBACK[name]
              return fam ? <TraitSlots heroId={hero.id} troop={name} family={fam} /> : null
            })()}
          </div>
        )
      })}
    </div>
  )
}

const GEAR_KEY = 'gear-presets:v1'
interface GearPreset { name: string; lv: number[]; forge: Record<number, number> }
type GearPresetMap = Record<string, GearPreset[]>
function loadGearPresets(): GearPresetMap {
  try { return JSON.parse(localStorage.getItem(GEAR_KEY) || '{}') } catch { return {} }
}
function toTreasureLoadout(tierId: number, p: GearPreset): TreasureLoadout {
  const info = GEAR_INFO[String(tierId)]
  const idx = Object.keys(p.forge ?? {})[0]
  const affix = idx === undefined ? null : (FORGE_GROUPS.find(g => g.id === info?.fg)?.effects[Number(idx)] ?? null)
  return {
    tierId,
    lv: [p.lv?.[0] ?? 0, p.lv?.[1] ?? 0, p.lv?.[2] ?? 0],
    forge: affix && idx !== undefined ? { name: affix.name, value: p.forge[Number(idx)] } : undefined,
  }
}

export function HeroDetail({ hero, onClose, onPickHero, unit, onSave, onChangeHero, posLabel }: {
  hero: Hero
  onClose: () => void
  /** 图鉴选择模式：底部出现「选择此武将」 */
  onPickHero?: (h: Hero) => void
  /** 队伍编辑模式：该位现有配置 */
  unit?: UnitCfg
  onSave?: (u: UnitCfg) => void
  onChangeHero?: () => void
  posLabel?: string
}) {
  const editing = !!onSave
  const init = unit && unit.heroId === hero.id ? unit : undefined
  const [level, setLevel] = useState(init?.level ?? 50)
  const [red, setRed] = useState(init?.red ?? 0)
  const [points, setPoints] = useState<[number, number, number, number]>(
    (init ? [...init.points] : [0, 0, 0, 0]) as [number, number, number, number],
  )
  const [skills, setSkills] = useState<(string | null)[]>(
    init ? [...init.skills] : [hero.mainId, null, null],
  )
  const [book, setBook] = useState<number | null>(null)
  const [skillView, setSkillView] = useState<{ idx: number | null; id: string; name: string; type: string } | null>(null)
  const showSkill = (idx: number | null, id: string) => {
    const sdef = ENGINE_SKILLS.find(k => k.id === id)
    const sm = sdef ? SKILL_META[sdef.name] : undefined
    setSkillView({ idx, id, name: sdef?.name ?? id, type: sm?.t ?? '主动' })
  }
  const [treasure, setTreasure] = useState<TreasureLoadout | undefined>(init?.treasure)
  const [treasurePick, setTreasurePick] = useState(false)
  const [gearPresets] = useState<GearPresetMap>(() => loadGearPresets())
  const gearRows = useMemo(() => Object.entries(gearPresets).flatMap(([tid, list]) => {
    const id = Number(tid)
    const info = GEAR_INFO[tid]
    return info ? list.map((p, pi) => ({ id, info, p, pi })) : []
  }), [gearPresets])
  const [traitPicking, setTraitPicking] = useState(false)
  const [chizhong, setChizhong] = useState(init?.traitId === 'chushi_chizhong')
  const [traitId, setTraitId] = useState<string | undefined>(init?.traitId)
  const [diliAlloc, setDiliAlloc] = useState<[number, number, number, number]>(
    (init?.traitAlloc ? [...init.traitAlloc] : [0, 0, 0, 0]) as [number, number, number, number],
  )
  const [diliOpen, setDiliOpen] = useState(false)
  const [traitOption, setTraitOption] = useState<string | undefined>(init?.traitOption)
  const [optOpen, setOptOpen] = useState<'zongheng' | 'jingjin' | null>(null)
  const [traitValue, setTraitValue] = useState<number | undefined>(init?.traitValue)
  const bonus = chizhongBonus(hero.name, hero.main)
  const useTrait = chizhong && !!bonus
  // 持重只影响 攻/防/谋 三项，速度不变
  const base = hero.base.map((v, i) => v + (useTrait && i < 3 ? (bonus!.base[i] ?? 0) : 0)) as [number, number, number, number]
  const growth = hero.growth.map((v, i) => v + (useTrait && i < 3 ? (bonus!.growth[i] ?? 0) : 0)) as [number, number, number, number]
  const cost = hero.cost + (useTrait ? bonus!.cost : 0)
  const dili = traitId === 'dili' ? diliAlloc : [0, 0, 0, 0]
  const JJ = ['atk', 'def', 'strategy', 'speed']
  const jjIdx = traitId === 'jingjin' ? JJ.indexOf(traitOption ?? '') : -1
  const basicAt = (i: number) => base[i] + growth[i] * (level - 1) + points[i]
  const stats = base.map((b, i) => {
    const basic = b + growth[i] * (level - 1) + points[i]
    let v = Math.round(basic) + dili[i]
    if (i === jjIdx) v += Math.round(basic * 0.05)
    return v
  }) as [number, number, number, number]
  const meta = SKILL_META[hero.main]
  const q = meta?.q ?? 'C'

  const [tab, setTab] = useState<'detail' | 'troop'>('detail')
  const learnInfo = TROOP_LEARN[hero.id]
  const baseTroopName = learnInfo ? `${learnInfo.base}兵` : `${TROOP_CN[hero.troop ?? 'archer']}兵`
  const [troopName, setTroopName] = useState(init?.troop ?? baseTroopName)
  const curTroop = troopByName(troopName)
  const troopIcon = curTroop ? curTroop.icon.replace('/ui/troops/', '').replace('.png', '') : (TROOP_ICON[hero.troop ?? 'archer'] ?? 'archer_01_s')
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const [lockH, setLockH] = useState<number | undefined>(undefined)
  const switchTab = (t: 'detail' | 'troop') => {
    if (t === 'troop') setLockH(sheetRef.current?.offsetHeight)
    else setLockH(undefined)
    setTab(t)
  }
  const totalPts = totalPoints(level, red)
  const remain = totalPts - points.reduce((a, b) => a + b, 0)
  const changeLevel = (v: number) => {
    setLevel(v)
    setPoints(p => trimPoints(p, totalPoints(v, red)))
  }
  const changeRed = (v: number) => {
    setRed(v)
    setPoints(p => trimPoints(p, totalPoints(level, v)))
  }
  const bump = (i: number, d: number) => {
    if (d > 0 && remain <= 0) return
    if (d < 0 && points[i] <= 0) return
    setPoints(p => {
      const n = [...p] as [number, number, number, number]
      n[i] += d
      return n
    })
  }
  const fillAll = (i: number) => {
    if (remain <= 0) return
    setPoints(p => {
      const n = [...p] as [number, number, number, number]
      n[i] += remain
      return n
    })
  }
  const others = (slot: number) => skills.filter((id, k): id is string => !!id && k !== slot + 1)
  const save = () => {
    let learned: (string | null)[] = [null, null]
    try {
      const arr = JSON.parse(localStorage.getItem(`stzb.learn.${hero.id}.${troopName}`) ?? '[]')
      learned = [arr[0] ?? null, arr[1] ?? null]
    } catch { /* 忽略 */ }
    onSave?.({
      heroId: hero.id, level, red, points, skills, traitId: chizhong ? 'chushi_chizhong' : traitId,
      traitAlloc: traitId === 'dili' ? diliAlloc : undefined,
      traitOption, traitValue,
      troop: troopName !== baseTroopName ? troopName : undefined,
      learned,
      treasure,
    })
  }

  const ATTRS: { key: string; label: string; icon: string }[] = [
    { key: 'atk', label: '攻击', icon: '⚔' },
    { key: 'def', label: '防御', icon: '🛡' },
    { key: 'str', label: '谋略', icon: '🔥' },
    { key: 'spd', label: '速度', icon: '💨' },
  ]

  return (
    <div className="gl-detail" ref={sheetRef} style={lockH ? { minHeight: lockH } : undefined} onClick={e => e.stopPropagation()}>
      {editing && (
        <div className="gd-editbar">
          <button className="gd-eb-back" onClick={onChangeHero}>‹ 换人</button>
          <span className="gd-eb-title">{posLabel ?? '武将配置'}</span>
          <button className="gd-eb-save" onClick={save}>保存</button>
        </div>
      )}

      <div className="gd-hd">
        <DetailPortrait id={hero.id} />
        <div>
          <div className="gl-dname">{hero.name}</div>
          <div className="gl-dmeta">{hero.faction} · {cost} 统率</div>
          <div className="gl-dmain" onClick={() => setTraitPicking(true)}>
            {(() => {
              const sel = TRAITS.find(t => t.id === (useTrait ? 'chushi_chizhong' : traitId))
              return sel
                ? <img className="gd-traitcard" src={`/ui/traits/${sel.img}.webp`} alt={sel.name}
                    onError={e => {
                      const el = e.currentTarget as HTMLImageElement
                      if (el.src.endsWith('.webp')) el.src = `/ui/traits/${sel.img}.png`
                      else el.src = '/ui/gal/kind_symbol.png'
                    }} />
                : <img className="gl-kindsym" src="/ui/gal/kind_symbol.png" alt="特性" />
            })()}
            <span className="gd-traitname">
              {useTrait
                ? '出师·持重'
                : traitId === 'zongheng'
                  ? `纵横·${traitOption ?? '魏'}`
                  : traitId === 'jingjin'
                    ? `精进·${{ atk: '攻', def: '防', strategy: '谋', speed: '速' }[traitOption ?? 'atk']}`
                    : (TRAITS.find(t => t.id === traitId)?.name ?? '未选择特性')}
            </span>
          </div>

          <div className="gd-tabs">
            <button className={tab === 'detail' ? 'on' : ''} onClick={() => switchTab('detail')}>详情</button>
            <i className="gd-tabsep" />
            <button className={tab === 'troop' ? 'on' : ''} onClick={() => switchTab('troop')}>兵种</button>
          </div>
        </div>
      </div>

      <div className="gd-pane">
      {tab === 'detail' && (<>
      {/* 兵种行 */}
      <div className="gd-troop">
        <span className="gd-troopicon">
          <img src="/ui/troop_diamond.png" alt="" />
          <img className="gd-tsym" src={`/ui/troops/${troopIcon}.png`} alt="" />
        </span>
        <b>{troopName}</b>
        <i />
        <span>攻击距离 {hero.range + (TROOP_RANGE_DELTA[troopName] ?? 0)}</span>
        <i />
        <span>统率 {hero.cost}</span>
      </div>

      {/* 等级 / 红度 */}
      <div className="gd-rows">
        <div className="gd-row">
          <span className="gd-lab">Lv.</span>
          <input type="range" min={LEVEL_MIN} max={LEVEL_MAX} value={level}
            onChange={e => changeLevel(Number(e.target.value))} />
          <b>{level}</b>
        </div>
        <div className="gd-row">
          <span className="gd-lab">红度</span>
          <span className="gd-reds">
            {[0, 1, 2, 3, 4].map(i => (
              <img key={i} src={i < red ? '/ui/gal/star_red.png' : '/ui/gal/star_gray.png'} alt=""
                onClick={() => changeRed(i + 1 === red ? i : i + 1)} />
            ))}
          </span>
          <b>{red}</b>
        </div>
        <div className="gd-row">
          <span className="gd-lab">兵力</span>
          <b className="gd-hp">{calcTroops(level, red)}</b>
        </div>
      </div>

      {/* 属性（编辑模式可分配属性点） */}
      {editing ? (
        <div className="gd-alloc">
          <div className="gd-alloc-h">
            <span>属性点</span>
            <span className={remain > 0 ? 'on' : ''}>剩余 {remain}</span>
          </div>
          {ATTRS.map((a, i) => (
            <div className="gd-alloc-row" key={a.key}>
              <span className="gd-alloc-lb">{a.label}</span>
              <b className="gd-alloc-v">{stats[i]}</b>
              <em className="gd-alloc-p">+{points[i]}</em>
              {i === jjIdx && (
                <em className="gd-alloc-trait" title="精进加成">精进+{Math.round(basicAt(i) * 0.05)}</em>
              )}
              <span className="gd-alloc-btns">
                <button onClick={() => bump(i, -1)} disabled={points[i] <= 0}>−</button>
                <button className="all" onClick={() => fillAll(i)} disabled={remain <= 0}>全</button>
                <button className="plus" onClick={() => bump(i, 1)} disabled={remain <= 0}>+</button>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="gd-attrs">
          {ATTRS.map((a, i) => (
            <div key={a.key} className="gd-attr">
              <span className="gd-ico">{a.icon}</span>
              <span>{a.label}</span>
              <b>{stats[i]}</b>
              <em>+{growth[i].toFixed(2)}</em>
            </div>
          ))}
        </div>
      )}

      {/* 战法 */}
      <div className="gd-skills">
        <div className="gd-main" onClick={() => showSkill(null, hero.mainId)}>
          <span className="gd-sicon">
            <img className="gd-sart" src={TYPE_ICON[meta?.t ?? '主动'] ?? TYPE_ICON['主动']} alt="" />
            <img className="gd-sring" src={ringOf(q)} alt="" />
            <img className="gd-sbadge" src={badgeOf(q)} alt="" />
            <b className="gd-slv">Lv.10</b>
          </span>
          <span className="gd-sname">{hero.main}</span>
        </div>
        {[0, 1].map(i => {
          const sid = skills[i + 1]
          const sdef = sid ? ENGINE_SKILLS.find(k => k.id === sid) : null
          const sname = sdef?.name ?? ''
          const sm = sname ? SKILL_META[sname] : undefined
          const st = sm?.t ?? '主动'
          return (
            <button key={i} className="gd-slot learn" title="可学习"
              onClick={() => {
                const sid = skills[i + 1]
                if (sid) showSkill(i, sid)
                else setBook(i)
              }}>
              {sid ? (
                <>
                  <span className="gd-slotico">
                    <img className="gd-icoart" src={TYPE_ICON[st] ?? TYPE_ICON['主动']} alt="" />
                    <img className="gd-icoring" src={ringOf(sm?.q ?? 'C')} alt="" />
                    <img className="gd-icobadge" src={badgeOf(sm?.q ?? 'C')} alt="" />
                    <b className="gd-slv">Lv.10</b>
                  </span>
                  <b className="gd-sname">{sname || sid}</b>
                </>
              ) : (
                <>
                  <img className="gd-slotplus" src="/ui/gal/slot_learn.png" alt="" />
                  <b className="gd-slotlab">可学习</b>
                </>
              )}
            </button>
          )
        })}
        <button
          className="gd-slot grant"
          title={treasure ? `宝物：${GEAR_INFO[String(treasure.tierId)]?.n ?? ''}` : '可授予'}
          onClick={() => { if (editing) setTreasurePick(true) }}
        >
          {treasure ? (
            <>
              <img className="gd-slotplus" src={`/ui/gear/${treasure.tierId}.webp`} alt="" style={{ objectFit: 'cover' }} />
              <b className="gd-slotlab">{GEAR_INFO[String(treasure.tierId)]?.n ?? '宝物'}</b>
            </>
          ) : (
            <>
              <img className="gd-slotplus" src="/ui/gal/slot_treasure.png" alt="" />
              <b className="gd-slotlab">可授予</b>
            </>
          )}
        </button>
      </div>
      </>)}

      {tab === 'troop' && <TroopPane hero={hero} sel={troopName} onSelect={setTroopName} />}
      </div>

      {traitPicking && (
        <div className="gd-traitmask" onClick={e => { e.stopPropagation(); setTraitPicking(false) }}>
          <div className="gd-traitpanel" onClick={e => e.stopPropagation()}>
            <Traits
              selectable
              appliedId={chizhong ? 'chushi_chizhong' : undefined}
              onClose={() => setTraitPicking(false)}
              onSelect={t => {
                if (t.id === 'chushi_chizhong' && bonus) { setChizhong(true); setTraitId(undefined) }
                else if (t.id === 'dili') { setChizhong(false); setTraitId('dili'); setTraitValue(undefined); setTraitOption(undefined); setDiliOpen(true) }
                else if (t.id === 'zongheng') { setChizhong(false); setTraitId('zongheng'); setTraitOption(s => s ?? '魏'); setTraitValue(undefined); setDiliAlloc([0,0,0,0]); setOptOpen('zongheng') }
                else if (t.id === 'jingjin') { setChizhong(false); setTraitId('jingjin'); setTraitOption(s => s ?? 'atk'); setOptOpen('jingjin') }
                else { setChizhong(false); setTraitId(t.id); setTraitValue(undefined); setDiliAlloc([0,0,0,0]); setTraitOption(undefined) }
                setTraitPicking(false)
              }}
              onRemove={() => { setChizhong(false); setTraitId(undefined); setTraitValue(undefined); setTraitOption(undefined); setDiliAlloc([0,0,0,0]); setTraitPicking(false) }}
            />
          </div>
        </div>
      )}

      {!editing && (onPickHero ? (
        <button className="gl-close gl-pickhero" onClick={() => onPickHero(hero)}>选择此武将</button>
      ) : (
        <button className="gl-close" onClick={onClose}>关闭</button>
      ))}



      {treasurePick && (
        <div className="gd-dilimask" onClick={e => { e.stopPropagation(); setTreasurePick(false) }}>
          <div className="gd-dilipanel" onClick={e => e.stopPropagation()}>
            <div className="gd-dilihd">
              <b>授予宝物</b>
              <span>来自宝物库预设</span>
            </div>
            {gearRows.length === 0 ? (
              <div style={{ padding: '26px 12px', textAlign: 'center', color: '#7f8d9d', fontSize: 13, lineHeight: 1.8 }}>
                还没有宝物预设。先到「宝物」图鉴里调好强化/锻造，点「保存」。
              </div>
            ) : (
              <div className="gd-tplist">
                {gearRows.map(({ id, info, p, pi }) => {
                  const idx = Object.keys(p.forge ?? {})[0]
                  const affix = idx === undefined ? null : (FORGE_GROUPS.find(g => g.id === info.fg)?.effects[Number(idx)] ?? null)
                  return (
                    <button key={`${id}:${pi}`} className="gd-tprow"
                      onClick={() => { setTreasure(toTreasureLoadout(id, p)); setTreasurePick(false) }}>
                      <img src={`/ui/gear/${id}.webp`} alt="" />
                      <span className="gd-tpmain">
                        <b>{info.n}</b><em>{info.q}</em>
                        <span>{p.name}</span>
                      </span>
                      <span className="gd-tpsum">
                        <span>强化 {p.lv?.slice(0, 2).join('/') || '0'}</span>
                        <span>{affix ? `${affix.name} ${p.forge[Number(idx)]}` : '无锻造'}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            {treasure && (
              <button className="gd-tpclear" onClick={() => { setTreasure(undefined); setTreasurePick(false) }}>卸下宝物</button>
            )}
          </div>
        </div>
      )}

      {optOpen && (() => {
        const isFaction = optOpen === 'zongheng'
        const opts = isFaction
          ? ['魏', '蜀', '吴', '群', '晋', '汉']
          : []
        const attrs = [
          { k: 'atk', n: '攻击' }, { k: 'def', n: '防御' },
          { k: 'strategy', n: '谋略' }, { k: 'speed', n: '速度' },
        ]
        const cur = traitOption
        return (
          <div className="gd-dilimask" onClick={e => { e.stopPropagation(); setOptOpen(null) }}>
            <div className="gd-dilipanel" onClick={e => e.stopPropagation()}>
              <div className="gd-dilihd">
                <b>{isFaction ? '纵横：选择阵营' : '精进：选择属性'}</b>
                <span>{isFaction ? '享受该阵营加成' : '基础值 ×5%'}</span>
              </div>
              <div className="gd-optgrid">
                {(isFaction ? opts : attrs.map(a => a.n)).map((label, i) => {
                  const val = isFaction ? label : attrs[i].k
                  return (
                    <button key={val} className={'gd-opt' + (cur === val ? ' on' : '')}
                      onClick={() => {
                        setTraitOption(val)
                        if (!isFaction) {
                          const idx = ['atk', 'def', 'strategy', 'speed'].indexOf(val)
                          setTraitValue(Math.round(basicAt(idx) * 0.05))
                        }
                        setOptOpen(null)
                      }}>{label}</button>
                  )
                })}
              </div>
            </div>
          </div>
        )
      })()}

      {diliOpen && (() => {
        const total = diliAlloc.reduce((a, b) => a + b, 0)
        const setAt = (i: number, v: number) => {
          const next = [...diliAlloc] as [number, number, number, number]
          const others = total - next[i]
          next[i] = Math.max(0, Math.min(12 - others, v))
          setDiliAlloc(next)
        }
        return (
          <div className="gd-dilimask" onClick={e => { e.stopPropagation(); setDiliOpen(false) }}>
            <div className="gd-dilipanel" onClick={e => e.stopPropagation()}>
              <div className="gd-dilihd">
                <b>砥砺</b>
                <span>已分配 {total}/12</span>
              </div>
              {ATTRS.map((a, i) => (
                <div className="gd-dilirow" key={a.key}>
                  <span>{a.label}</span>
                  <input type="range" min={0} max={12} value={diliAlloc[i]}
                    onChange={e => setAt(i, Number(e.target.value))} />
                  <b>{diliAlloc[i]}</b>
                </div>
              ))}
              <div className="gd-dilibtns">
                <button onClick={() => setDiliAlloc([0, 0, 0, 0])}>重置</button>
                <button className="ok" onClick={() => setDiliOpen(false)}>确定</button>
              </div>
            </div>
          </div>
        )
      })()}

      {skillView && (
        <SkillDetailSheet
          item={skillView}
          onClose={() => setSkillView(null)}
          action={skillView.idx === null ? undefined : {
            label: '更换',
            onClick: () => {
              const i = skillView.idx!
              setSkillView(null)
              setBook(i)
            },
          }}
        />
      )}

      {book !== null && (
        <SkillBook
          title={`选择战法 · ${book === 0 ? '第二' : '第三'}`}
          items={LEARNABLE}
          disabledIds={others(book)}
          onClose={() => setBook(null)}
          onPick={sk => {
            const idx = book
            setSkills(prev => prev.map((v, k) => (k === idx + 1 ? sk.id : v)))
            setBook(null)
          }}
        />
      )}
    </div>
  )
}

export default function Gallery({ onClose, onPick, unit, onSave, posLabel, bare, onChangeHero }: {
  onClose?: () => void
  onPick?: (h: Hero) => void
  /** 队伍编辑模式 */
  unit?: UnitCfg
  onSave?: (u: UnitCfg) => void
  posLabel?: string
  /** 只显示编辑面板，不显示图鉴列表（保留主界面在背后） */
  bare?: boolean
  /** 覆盖详情页「换人」的行为（默认关闭详情） */
  onChangeHero?: () => void
}) {
  const [faction, setFaction] = useState<string>('全部')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Hero | null>(
    () => (unit ? HEROES.find(h => h.id === unit.heroId) ?? null : null),
  )

  const list = useMemo(() => {
    const kw = q.trim()
    return HEROES.filter(h =>
      (faction === '全部' || h.faction === faction) && (!kw || h.name.includes(kw)),
    )
  }, [faction, q])

  if (bare && !sel) return null

  return (
    <div className={'gl' + (bare ? ' bare' : '')}>
      {!bare && (
      <>
      <header className="gl-hd">
        {onClose && <BackButton onClick={onClose} />}
        <span className="gl-title">武将图鉴</span>
        <span className="gl-count">{list.length} / {HEROES.length}</span>
      </header>

      <div className="gl-filter">
        {['全部', '魏', '蜀', '吴', '群', '晋', '汉'].map(f => (
          <button key={f} className={faction === f ? 'on' : ''} onClick={() => setFaction(f)}>{f}</button>
        ))}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索武将" />
      </div>

      <div className="gl-grid">
        {list.map(h => <Card key={h.id} h={h} onClick={() => { if (onPick) onPick(h); else setSel(h) }} />)}
      </div>
      </>
      )}

      {sel && (
        <div className="gl-mask" onClick={() => setSel(null)}>
          <HeroDetail
            key={sel.id}
            hero={sel}
            onClose={() => { setSel(null); if (bare) onClose?.() }}
            onPickHero={onPick ? (h) => { onPick(h); setSel(null) } : undefined}
            unit={unit}
            onSave={onSave}
            onChangeHero={onChangeHero ?? (() => { setSel(null); if (bare) onClose?.() })}
            posLabel={posLabel}
          />
        </div>
      )}
    </div>
  )
}
