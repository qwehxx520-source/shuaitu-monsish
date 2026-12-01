import { useState } from 'react'
import { FACTION_COLOR, HEROES, type UnitCfg } from './data'
import { TROOP_RANGE_DELTA } from './troops'
import { portraitSources } from './portrait'
import { troopVisual } from './troopvisual'
import './hero-card.css'

const FACTION_FILE: Record<string, string> = { 魏: 'wei', 蜀: 'shu', 吴: 'wu', 群: 'qun', 晋: 'jin', 汉: 'han' }

/** 270×160 小横卡：框 11_框小，竖名字条 + 星级（红=红度）+ Lv/统率/兵种距离 */
export default function HeroCard270({ cfg, pos, mine, onClick, onPick }: {
  cfg?: UnitCfg | null; pos: string; mine: boolean; onClick?: () => void; onPick?: () => void
}) {
  const h = cfg && cfg.heroId ? HEROES.find(x => x.id === cfg.heroId) : undefined
  const [pi, setPi] = useState(0)
  const sources = h ? portraitSources(h.id) : []

  if (!h || !cfg) {
    const body = (
      <>
        <span className="hx-pos">{pos}</span>
        <span className="hx-card">
          <img className="hx-art hx-art-none" src="/ui/card_none.png" alt="" />
          <img className="hx-frame" src="/ui/frame_small_270x160.png" alt="" />
        </span>
      </>
    )
    return onPick
      ? <button className="hx hx-none" onClick={onPick}>{body}</button>
      : <div className="hx hx-none">{body}</div>
  }

  const { name: troopName, icon: troopIcon } = troopVisual(h, cfg.troop)
  const range = h.range + (TROOP_RANGE_DELTA[troopName] ?? 0)
  const chars = Array.from(h.name.replace(/＆.*/, ''))
  const n = chars.length
  const fs = n <= 2 ? 8.9 : n === 3 ? 8.15 : 6.4
  const lh = n <= 2 ? 11.9 : n === 3 ? 9.65 : 7.6
  const red = Math.max(0, Math.min(5, cfg.red))

  return (
    <button className={'hx' + (mine ? ' mine' : '')} onClick={onClick}
      style={{ '--fc': FACTION_COLOR[h.faction] } as React.CSSProperties}>
      <span className="hx-pos">{pos}</span>
      <span className="hx-card">
        <img className="hx-art" src={sources[pi]} alt=""
          onError={() => setPi(i => Math.min(i + 1, sources.length - 1))} />
        <span className="hx-shade" />
        <span className="hx-strip">
          <img src={`/ui/gal/namebar150_${FACTION_FILE[h.faction]}.png`} alt=""
            onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden' }} />
        </span>
        <span className="hx-name" style={{ fontSize: `${fs}cqw`, lineHeight: `${lh}cqw` }}>
          {chars.map((c, i) => <i key={i}>{c}</i>)}
        </span>
        <span className="hx-stars">
          {Array.from({ length: 5 }).map((_, i) => (
            <img key={i} src={i < red ? '/ui/gal/star_r.png' : '/ui/gal/star_g.png'} alt="" />
          ))}
        </span>
        <span className="hx-lv">Lv.{cfg.level}</span>
        <span className="hx-cost"><img src="/ui/gal/cost_icon.png" alt="" /><b>{h.cost}</b></span>
        <span className="hx-troop">
          <img className="hx-dia" src="/ui/troop_diamond.png" alt="" />
          <img className="hx-sym" src={troopIcon} alt=""
            onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden' }} />
          <b>{range}</b>
        </span>
        <img className="hx-frame" src="/ui/frame_small_270x160.png" alt="" />
      </span>
    </button>
  )
}
