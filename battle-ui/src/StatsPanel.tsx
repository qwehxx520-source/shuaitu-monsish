import { useState } from 'react'
import Seal from './Seal'
import type { SimResult } from './engine'
import { HEROES, type UnitCfg } from './data'
import { ENGINE_SKILLS } from './engine/skilldata'
import { SKILL_GRADE } from './skillgrade'
import { SKILL_GRADE_OVERRIDE } from './skillgrade-override'

type Tab = 'unit' | 'skill'

const TYPE_LETTER: Record<string, string> = { active: '主', command: '指', passive: '被', pursuit: '追' }

function heroOf(name: string) {
  return HEROES.find(h => h.name === name)
}

export default function StatsPanel({
  res, ours, foes, onClose,
}: {
  res: SimResult
  ours: UnitCfg[]
  foes: UnitCfg[]
  onClose: () => void
}) {
  const [tab, setTab] = useState<Tab>('unit')

  const sideUnits = (side: 'atk' | 'def') => {
    const list = res.final.filter(u => u.side === side)
    return side === 'atk'
      ? list.sort((a, b) => a.pos - b.pos)
      : list.sort((a, b) => b.pos - a.pos)
  }
  const statOf = (u: { name: string; side: 'atk' | 'def' }) =>
    res.stats.units.find(s => s.name === u.name && s.side === u.side)
  const cfgOf = (u: { name: string; side: 'atk' | 'def' }) => {
    const list = u.side === 'atk' ? ours : foes
    const idx = u.side === 'atk' ? res.final.filter(x => x.side === 'atk').sort((a, b) => a.pos - b.pos).findIndex(x => x.name === u.name)
      : res.final.filter(x => x.side === 'def').sort((a, b) => b.pos - a.pos).findIndex(x => x.name === u.name)
    return list[idx]
  }

  const win = res.result === 'win' ? '胜' : res.result === 'lose' ? '败' : '平'

  const TeamBlock = ({ side }: { side: 'atk' | 'def' }) => {
    const units = sideUnits(side)
    return (
      <div className={'stt-team ' + side}>
        <div className="stt-head">
          {['大营', '中军', '前锋'].map(t => <span key={t}>{t}</span>)}
        </div>
        <div className="stt-heroes">
          {units.map(u => {
            const h = heroOf(u.name)
            const cfg = cfgOf(u)
            return (
              <div key={u.name + u.pos} className="stt-hero">
                <div className="stt-portrait">
                  <img className={u.hp <= 0 ? 'dead' : undefined} src={`/ui/portraits/${h?.id ?? 'guard'}.jpg`} alt=""
                    onError={e => { (e.currentTarget as HTMLImageElement).src = '/ui/portraits/guard.jpg' }} />
                  <span className="stt-lv">Lv.{cfg?.level ?? 50}</span>
                  <span className="stt-stars">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <i key={i} className={i < (cfg?.red ?? 0) ? 'red' : ''}>★</i>
                    ))}
                  </span>
                </div>
                <div className="stt-name">{u.name}</div>
              </div>
            )
          })}
        </div>

        {tab === 'unit' ? (
          <table className="stt-table">
            <tbody>
              {([
                ['普通杀伤', (s: any) => s?.basicDamage ?? 0],
                ['战法杀伤', (s: any) => (s?.skills ?? []).reduce((a: number, x: any) => a + x.damage, 0)],
                ['宝物杀伤', (s: any) => s?.treasureDamage ?? 0],
                ['战法释放', (s: any) => (s?.skills ?? []).reduce((a: number, x: any) => a + x.casts, 0)],
                ['救援', (s: any) => (s?.skills ?? []).reduce((a: number, x: any) => a + x.heal, 0)],
                ['宝物治疗', (s: any) => s?.treasureHeal ?? 0],
                ['损失', (_s: any, u: any) => Math.max(0, u.maxHp - u.hp)],
                ['本场伤兵', (_s: any, u: any) => u.wounded ?? 0],
                ['总伤兵', (_s: any, u: any) => u.wounded ?? 0],
              ] as const).map(([label, fn], i) => (
                <tr key={label} className={i >= 6 ? 'red' : ''}>
                  <th>{label}</th>
                  {units.map(u => <td key={u.name + u.pos}>{fn(statOf(u), u)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="stt-skills">
            {[0, 1, 2, 3].map(slot => (
              <div key={slot} className="stt-skillrow">
                {units.map(u => {
                  const cfg = cfgOf(u)
                  const st = statOf(u)
                  const skillId = slot === 0 ? null : cfg?.skills?.[slot - 1] ?? null
                  const name = slot === 0 ? '普通攻击' : (skillId ? ENGINE_SKILLS.find(k => k.id === skillId)?.name ?? '未配置' : '未配置')
                  const rec = slot === 0
                    ? { casts: st?.basicCount ?? 0, damage: st?.basicDamage ?? 0, heal: 0 }
                    : (st?.skills.find(x => x.name === name) ?? { casts: 0, damage: 0, heal: 0 })
                  const type = slot === 0 ? 'active' : (ENGINE_SKILLS.find(k => k.id === skillId)?.type ?? 'passive')
                  const grade = slot === 0 ? '普' : (skillId ? SKILL_GRADE[skillId] ?? SKILL_GRADE_OVERRIDE[skillId] ?? TYPE_LETTER[type] : TYPE_LETTER[type])
                  return (
                    <div key={u.name + slot} className="stt-skill">
                      <div className="stt-skillname">
                        <i className={'stt-type g' + grade + ' ' + type}>{grade}</i>
                        <span>{name}</span>
                        <b>{rec.casts}次</b>
                      </div>
                      {rec.damage > 0 && (
                        <div className="stt-skilldmg"><span>伤害</span><b>{rec.damage}</b></div>
                      )}
                      {rec.heal > 0 && (
                        <div className="stt-skilldmg"><span>治疗</span><b className="heal">{rec.heal}</b></div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
            <div className="stt-skillrow">
              {units.map(u => {
                const st = statOf(u)
                const damage = st?.treasureDamage ?? 0
                const heal = st?.treasureHeal ?? 0
                return (
                  <div key={u.name + 'treasure'} className="stt-skill">
                    <div className="stt-skillname">
                      <i className="stt-type g宝">宝</i>
                      <span>宝物</span>
                    </div>
                    {damage > 0 && <div className="stt-skilldmg"><span>伤害</span><b>{damage}</b></div>}
                    {heal > 0 && <div className="stt-skilldmg"><span>治疗</span><b className="heal">{heal}</b></div>}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="st">
      <header className="st-hd">
        <button className="rp-back" onClick={onClose} aria-label="返回">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M15 5 L8 12 L15 19" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <nav className="st-tabs">
          <button className={tab === 'unit' ? 'on' : ''} onClick={() => setTab('unit')}>武将统计</button>
          <button className={tab === 'skill' ? 'on' : ''} onClick={() => setTab('skill')}>战法统计</button>
        </nav>
      </header>
      <div className="st-body">
        {TeamBlock({ side: 'atk' })}
        <div className={'st-seal ' + (win === '胜' ? 'win' : win === '败' ? 'lose' : 'draw')}>
          <Seal result={win === '胜' ? 'win' : win === '败' ? 'lose' : 'draw'} />
        </div>
        {TeamBlock({ side: 'def' })}
      </div>
    </div>
  )
}
