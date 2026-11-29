import { useMemo, useState } from 'react'
import { HEROES, SKILLS, type UnitCfg } from './data'
import { GEAR_INFO, FORGE_GROUPS } from './engine/gearextra'
import type { TreasureLoadout } from './engine/types'
import { cardIconOf, AVATAR_NO_ICON, AVATAR_EMPTY } from './cardicons'
import { TYPE_ICON, SKILL_META, ringOf, badgeOf } from './engine/skillmeta'
import { troopByName } from './troops'
import SkillDetailSheet from './SkillDetailSheet'
import { HeroDetail } from './Gallery'

const POS = ['大营', '中军', '前锋']

const GEAR_KEY = 'gear-presets:v1'
interface GearPreset { name: string; lv: number[]; forge: Record<number, number> }
type GearPresetMap = Record<string, GearPreset[]>

function loadGearPresets(): GearPresetMap {
  try { return JSON.parse(localStorage.getItem(GEAR_KEY) || '{}') } catch { return {} }
}

/** 宝物库预设 → 战斗载荷（锻造下标翻成词条名） */
function toLoadout(tierId: number, p: GearPreset): TreasureLoadout {
  const info = GEAR_INFO[String(tierId)]
  const idx = Object.keys(p.forge ?? {})[0]
  const affix = idx === undefined ? null : (FORGE_GROUPS.find(g => g.id === info?.fg)?.effects[Number(idx)] ?? null)
  return {
    tierId,
    lv: [p.lv?.[0] ?? 0, p.lv?.[1] ?? 0, p.lv?.[2] ?? 0],
    forge: affix && idx !== undefined ? { name: affix.name, value: p.forge[Number(idx)] } : undefined,
  }
}

/** 部队阵容（配置页）：三格空白，选将/选战法后存入 */

function CfgAvatar({ heroId }: { heroId?: string }) {
  const chain = heroId
    ? [cardIconOf(heroId), AVATAR_NO_ICON].filter(Boolean) as string[]
    : [AVATAR_EMPTY]
  const [i, setI] = useState(0)
  return (
    <img
      src={chain[Math.min(i, chain.length - 1)]}
      alt=""
      onError={() => setI(v => v + 1)}
      style={{ flex: 'none', width: 40, height: 40, borderRadius: 4, objectFit: 'contain', background: '#0d141c' }}
    />
  )
}

export default function TeamConfig({ draft, onPickHero, onPickSkill, onSaveUnit, onSave, onClose }: {
  draft: (UnitCfg | null)[]
  onPickHero: (slot: number) => void
  onPickSkill: (slot: number, idx: number) => void
  onSaveUnit: (slot: number, unit: UnitCfg) => void
  onSave: () => void
  onClose: () => void
}) {
  const ready = draft.every(Boolean)
  const [heroEdit, setHeroEdit] = useState<number | null>(null)
  const [skillDetail, setSkillDetail] = useState<{ slot: number; idx: number } | null>(null)
  const [treasurePick, setTreasurePick] = useState<number | null>(null)
  const [gearPresets] = useState<GearPresetMap>(() => loadGearPresets())
  const gearRows = useMemo(() => Object.entries(gearPresets).flatMap(([tid, list]) => {
    const id = Number(tid)
    const info = GEAR_INFO[tid]
    return info ? list.map((p, pi) => ({ id, info, p, pi })) : []
  }), [gearPresets])

  return (
    <div className="tv-cfgmask">
      <div className="tv-cfgpanel">
        <div className="tv-cfghd">
          <span>部队阵容</span>
          <button className="tv-cfgsave" disabled={!ready} onClick={onSave}>存入</button>
          <button className="tv-cfghx" onClick={onClose}>×</button>
        </div>
        {draft.map((u, i) => {
          const h = u ? HEROES.find(x => x.id === u.heroId) : null
          return (
            <div key={i} className="tv-cfgrow">
              <div className="tv-cfgpos">{POS[i]}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  onClick={() => { if (u) setHeroEdit(i); else onPickHero(i) }}
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <CfgAvatar heroId={u?.heroId} />
                  <span style={{ fontSize: 14, color: u ? '#e2e9f2' : '#5f6e80' }}>
                    {u ? h?.name ?? u.heroId : '未配置'}
                  </span>
                  {u && <span style={{ marginLeft: 'auto', fontSize: 11, color: '#7f8fa2' }}>Lv.{u.level} · 红{u.red}</span>}
                </div>
                <div style={{ display: 'flex', gap: 4, marginTop: 10, paddingRight: 4 }}>
                  {[0, 1, 2].map(j => {
                    const id = u?.skills[j] ?? null
                    const sk = id ? SKILLS.find(x => x.id === id) : null
                    const type = sk?.type ?? '主动'
                    const q = (sk && SKILL_META[sk.name]?.q) || 'C'
                    return (
                      <button
                        key={j}
                        onClick={() => {
                          if (!u || j === 0) return
                          if (id) setSkillDetail({ slot: i, idx: j })
                          else onPickSkill(i, j)
                        }}
                        style={{
                          flex: '0 0 46px', display: 'flex', flexDirection: 'column',
                          alignItems: 'center', gap: 4, padding: 0, background: 'none', border: 0,
                        }}
                      >
                        {id ? (
                          <span className="tv-slotico">
                            <span className="tv-artwrap">
                              <img className="tv-art" src={TYPE_ICON[type] ?? TYPE_ICON['主动']} alt="" />
                              <img className="tv-ring" src={ringOf(q)} alt="" />
                            </span>
                            <img className="tv-badge" src={badgeOf(q)} alt="" />
                            <b className="tv-lv">Lv.10</b>
                          </span>
                        ) : (
                          <img
                            src="/ui/gal/slot_learn.png" alt=""
                            style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'contain' }}
                          />
                        )}
                        <i style={{
                          fontStyle: 'normal', fontSize: 10, lineHeight: 1.2, textAlign: 'center',
                          color: id ? '#9fb0c4' : '#5f6e80', maxWidth: '100%', wordBreak: 'break-all',
                        }}>{sk?.name ?? '可学习'}</i>
                      </button>
                    )
                  })}
                  <button
                    title={u?.treasure ? `宝物 ${GEAR_INFO[String(u.treasure.tierId)]?.n ?? ''}` : '选择宝物'}
                    onClick={() => { if (u) setTreasurePick(i) }}
                    style={{
                      flex: '0 0 34px', height: 42, padding: 0,
                      color: '#5f6e80', background: '#101822',
                      border: u?.treasure ? '1px solid #8f7440' : '1px dashed #2b3a4a',
                      borderRadius: 6, overflow: 'hidden',
                    }}
                  >
                    {u?.treasure
                      ? <img src={`/ui/gear/${u.treasure.tierId}.webp`} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span style={{ fontSize: 10 }}>宝物</span>}
                  </button>
                </div>
              </div>
              {(() => {
                const fam = troopByName(u?.troop ?? '')?.family
                  ?? HEROES.find(x => x.id === u?.heroId)?.troop ?? 'infantry'
                const tx = { infantry: '01', archer: '02', cavalry: '03' }[fam] ?? '01'
                const learned = (u?.learned ?? []).filter(Boolean) as string[]
                const rows = learned.length ? learned : ['']
                return (
                  <div style={{
                    flex: '0 0 74px', display: 'flex', flexDirection: 'column', justifyContent: 'center',
                    gap: 6, paddingLeft: 16, borderLeft: '1px dashed #2b3a4a',
                  }}>
                    {rows.map((t, k) => (
                      <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <img
                          src={`/ui/troops/texing_icon_${tx}.png`} alt=""
                          style={{ width: 16, height: 16, flex: 'none' }}
                        />
                        <span style={{ fontSize: 11, color: t ? '#e8c87a' : '#5f6e80', whiteSpace: 'nowrap' }}>
                          {t || '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>
          )
        })}
      </div>

      {treasurePick !== null && draft[treasurePick] && (() => {
        const u = draft[treasurePick]!
        return (
          <div className="tv-tpmask" onClick={() => setTreasurePick(null)}>
            <div className="tv-tppanel" onClick={e => e.stopPropagation()}>
              <div className="tv-tphd">
                <span>选择宝物</span>
                <button onClick={() => setTreasurePick(null)}>×</button>
              </div>
              {gearRows.length === 0 ? (
                <div className="tv-tpempty">还没有宝物预设。先到「宝物」图鉴里调好强化/锻造，点「保存」。</div>
              ) : (
                <div className="tv-tplist">
                  {gearRows.map(({ id, info, p, pi }) => {
                    const cur = u.treasure?.tierId === id
                    const idx = Object.keys(p.forge ?? {})[0]
                    const affix = idx === undefined ? null : (FORGE_GROUPS.find(g => g.id === info.fg)?.effects[Number(idx)] ?? null)
                    return (
                      <button
                        key={`${id}:${pi}`}
                        className={'tv-tprow' + (cur ? ' on' : '')}
                        onClick={() => {
                          onSaveUnit(treasurePick, { ...u, treasure: toLoadout(id, p) })
                          setTreasurePick(null)
                        }}
                      >
                        <img src={`/ui/gear/${id}.webp`} alt="" />
                        <span className="tv-tpmain">
                          <b>{info.n}</b>
                          <em>{info.q}</em>
                          <span>{p.name}</span>
                        </span>
                        <span className="tv-tpsum">
                          <span>强化 {p.lv?.slice(0, 2).join(' / ') || '0'}</span>
                          <span>{affix ? `${affix.name} ${p.forge[Number(idx)]}` : '无锻造'}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
              {u.treasure && (
                <button className="tv-tpclear" onClick={() => {
                  onSaveUnit(treasurePick, { ...u, treasure: undefined })
                  setTreasurePick(null)
                }}>卸下宝物</button>
              )}
            </div>
          </div>
        )
      })()}

      {heroEdit !== null && draft[heroEdit] && (() => {
        const u = draft[heroEdit]!
        const h = HEROES.find(x => x.id === u.heroId)
        if (!h) return null
        return (
          <div className="gl-mask" onClick={() => setHeroEdit(null)}>
            <HeroDetail
              key={h.id}
              hero={h}
              unit={u}
              posLabel={POS[heroEdit]}
              onClose={() => setHeroEdit(null)}
              onSave={next => { onSaveUnit(heroEdit, next); setHeroEdit(null) }}
              onChangeHero={() => { const s = heroEdit; setHeroEdit(null); onPickHero(s) }}
            />
          </div>
        )
      })()}

      {skillDetail && draft[skillDetail.slot] && (() => {
        const u = draft[skillDetail.slot]!
        const id = u.skills[skillDetail.idx]
        const sk = id ? SKILLS.find(x => x.id === id) : null
        return (
          <SkillDetailSheet
            item={{ id: id ?? '', name: sk?.name ?? id ?? '', type: sk?.type ?? '主动' }}
            onClose={() => setSkillDetail(null)}
            action={{
              label: '换战法',
              onClick: () => { const d = skillDetail; setSkillDetail(null); onPickSkill(d.slot, d.idx) },
            }}
          />
        )
      })()}
    </div>
  )
}
