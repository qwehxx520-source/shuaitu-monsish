import { useState } from 'react'
import { HEROES, SKILLS, type UnitCfg } from './data'
import { GEAR_INFO } from './engine/gearextra'
import GearMiniCard from './GearMiniCard'
import GearBook from './GearBook'
import { cardIconOf, AVATAR_NO_ICON, AVATAR_EMPTY } from './cardicons'
import { TYPE_ICON, SKILL_META, ringOf, badgeOf } from './engine/skillmeta'
import { troopByName } from './troops'
import SkillDetailSheet from './SkillDetailSheet'
import { HeroDetail } from './Gallery'

const POS = ['大营', '中军', '前锋']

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
                  {u?.treasure ? (
                    <button
                      className="tv-tslot"
                      title={`宝物 ${GEAR_INFO[String(u.treasure.tierId)]?.n ?? ''}`}
                      onClick={() => setTreasurePick(i)}
                    >
                      <GearMiniCard tierId={u.treasure.tierId} forge={u.treasure.forge} size="sm" />
                    </button>
                  ) : (
                    <button
                      title="选择宝物"
                      onClick={() => { if (u) setTreasurePick(i) }}
                      style={{
                        flex: '0 0 34px', height: 42, padding: 0,
                        color: '#5f6e80', background: '#101822',
                        border: '1px dashed #2b3a4a', borderRadius: 6,
                      }}
                    ><span style={{ fontSize: 10 }}>宝物</span></button>
                  )}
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
          <GearBook
            onClose={() => setTreasurePick(null)}
            selectedTierId={u.treasure?.tierId}
            onPick={lo => {
              onSaveUnit(treasurePick, { ...u, treasure: lo })
              setTreasurePick(null)
            }}
            onClear={u.treasure ? () => {
              onSaveUnit(treasurePick, { ...u, treasure: undefined })
              setTreasurePick(null)
            } : undefined}
          />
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
