import { useLayoutEffect, useRef, useState } from 'react'
import './report-cover.css'
import { portraitSources } from '../portrait'
import BackButton from '../BackButton'

export interface CardVM {
  name: string
  faction: string
  troop: string
  /** 具体兵种图标（已转换时），如 infantry_08_s；缺省按兵系取 */
  troopIcon?: string
  cost: number
  range: number
  variant?: string
  stars: number
  awake: number
  bp: number
  loss: number
  lv: number
  plus: number
  heroId: string
  /** 宝物：只展示名字与锻造词条 */
  treasure?: { name: string; affix?: string }
}

export interface TeamVM {
  hp: number
  maxHp: number
  morale: number
  cards: CardVM[]
}

const CW = 290
const CH = 618
const GAP = 35
const X0 = (1080 - 3 * CW - 2 * GAP) / 2

const TROOP_ICON: Record<string, string> = {
  cavalry: 'sowar_01_s',
  infantry: 'infantry_01_s',
  archer: 'archer_01_s',
}
const FACTION_ICON: Record<string, string> = {
  魏: '魏', 蜀: '蜀', 吴: '吴', 群: '群', 晋: '晋', 汉: '汉',
}



function Card({ c, side }: { c: CardVM; side: 'ally' | 'enemy' }) {
  const sources = portraitSources(c.heroId)
  const [idx, setIdx] = useState(0)
  const sideBg = side === 'ally' ? 'rgba(24,42,50,0.69)' : 'rgba(64,20,22,0.69)'
  const troopName = c.troopIcon ?? TROOP_ICON[c.troop] ?? 'archer_01_s'
  return (
    <div className="rc-card">
      {/* 立绘 */}
      <img
        className={'rc-art' + (c.bp <= 0 ? ' dead' : '')} src={sources[idx]} alt=""
        onError={() => setIdx(i => Math.min(i + 1, sources.length - 1))}
      />
      {c.variant && (
        <img className="rc-variant" src={`/ui/mark/badge_${c.variant.toLowerCase()}.png`} alt={c.variant} />
      )}
      {/* 名字条 */}
      <div className="rc-namebar">
        <img className="rc-badge" src={`/ui/badges/${FACTION_ICON[c.faction] ?? '群'}.png`} alt="" />
        <span className="rc-name">{c.name}</span>
        <span className="rc-troop">
          <img className="rc-diamond" src="/ui/troop_diamond.png" alt="" />
          <img className="rc-ticon" src={`/ui/troops/${troopName}.png`} alt="" />
          <b className="rc-cost">{c.range}</b>
        </span>
      </div>
      {/* 信息区 */}
      <div className="rc-info" style={{ background: sideBg }}>
        <div className="rc-row r1">
          <span>兵力{c.bp}</span>
          <span className="rc-loss">{c.loss}</span>
        </div>
        <i className="rc-div d1" />
        <div className="rc-row r2">
          <span>Lv.{c.lv}</span>
          <span>+{c.plus}</span>
        </div>
        <i className="rc-div d2" />
      </div>
      {/* 宝物条：只放名字 + 锻造词条 */}
      <div className="rc-treasure">
        {c.treasure?.name && (
          <>
            <b>{c.treasure.name}</b>
            {c.treasure.affix && <span>{c.treasure.affix}</span>}
          </>
        )}
      </div>
      {/* 卡框 */}
      <img className="rc-frame" src="/ui/frame_panlong.png" alt="" />
      {/* 星级 */}
      <div className="rc-stars">
        {Array.from({ length: c.stars }).map((_, i) => (
          <img key={i} src={i < c.awake ? '/ui/star_red.png' : '/ui/star_gold.png'} alt="" />
        ))}
      </div>
    </div>
  )
}

function HpBar({ hp, maxHp, side }: { hp: number; maxHp: number; side: 'ally' | 'enemy' }) {
  const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0
  return (
    <div className={'rc-hp ' + side}>
      <div className="rc-hptrack" />
      <div className="rc-hpfill" style={{ width: `${ratio * 100}%` }} />
      <span className="rc-hptext">{hp}/{maxHp}</span>
    </div>
  )
}

function Labels({ y }: { y: number }) {
  return (
    <div className="rc-labels" style={{ top: y }}>
      {['大营', '中军', '前锋'].map((t, i) => (
        <span key={t} className="rc-label"
          style={{ left: 70 + i * (290 + 35) + 145, top: 0, transform: 'translateX(-50%)' }}>{t}</span>
      ))}
    </div>
  )
}

function Morale({ y, value }: { y: number; value: number }) {
  return (
    <div className="rc-morale" style={{ top: y }}>
      <img src="/ui/morale.png" alt="" />
      <span>士气{value}</span>
    </div>
  )
}

export default function ReportCover({
  enemy, ally, seal, onLog, onStats, onLineup, onClose, onAgain,
}: {
  enemy: TeamVM
  ally: TeamVM
  seal: 'win' | 'lose' | 'draw' | null
  onLog: () => void
  onStats?: () => void
  onLineup?: () => void
  onClose: () => void
  onAgain?: () => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.4)

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const fit = () => setScale(Math.min(el.clientWidth / 1080, el.clientHeight / 2160))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <div className="rc-wrap" ref={wrapRef}>
      <BackButton onClick={onClose} className="rc-back" />
      <div className="rc-page" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <img className="rc-bg" src="/ui/bg.png" alt="" />

        <div className="rc-abs" style={{ left: 90, top: 96, width: 900 }}>
          <HpBar hp={ally.hp} maxHp={ally.maxHp} side="ally" />
        </div>
        <Labels y={176} />
        <div className="rc-cards" style={{ top: 206, left: 70 }}>
          {ally.cards.map((c, i) => <Card key={i} c={c} side="ally" />)}
        </div>
        <Morale y={850} value={ally.morale} />

        {seal && (
          <img
            className="rc-seal"
            src={seal === 'win' ? '/ui/seal_win.png' : seal === 'lose' ? '/ui/seal_lose.png' : '/ui/seal_draw.png'}
            alt=""
          />
        )}

        <div className="rc-abs" style={{ left: 90, top: 1168, width: 900 }}>
          <HpBar hp={enemy.hp} maxHp={enemy.maxHp} side="enemy" />
        </div>
        <Labels y={1246} />
        <div className="rc-cards" style={{ top: 1276, left: 70 }}>
          {enemy.cards.map((c, i) => <Card key={i} c={c} side="enemy" />)}
        </div>
        <Morale y={1922} value={enemy.morale} />

        <div className="rc-btns">
          <button className="rc-btn" onClick={onLog}>战报</button>
          <button className="rc-btn" onClick={() => onStats?.()}>统计</button>
          <button className="rc-btn" onClick={() => onLineup?.()}>阵容详情</button>
          {onAgain && <button className="rc-btn" onClick={onAgain}>再打一场</button>}
        </div>
      </div>
    </div>
  )
}
