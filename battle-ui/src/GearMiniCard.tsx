import { GEAR_INFO } from './engine/gearextra'
import { AFFIX_LABEL, affixTier } from './gearLabels'

/** 小号宝物卡：图 + 词条色标 + 名字条，用于武将详情/队伍配置槽 */
export default function GearMiniCard({ tierId, forge, size = 'md' }: {
  tierId: number
  forge?: { name: string; value: number }
  size?: 'sm' | 'md'
}) {
  const info = GEAR_INFO[String(tierId)]
  return (
    <span className={'gear-mini ' + size}>
      <img
        src={`/ui/gear/${tierId}.webp`}
        alt=""
        loading="lazy"
        onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden' }}
      />
      {forge && (
        <b
          className="gear-mini-tag"
          style={{ backgroundImage: `url(${AFFIX_LABEL[affixTier(forge.name, forge.value)]})` }}
        >{forge.name}</b>
      )}
      <span className="gear-mini-name">{info?.n ?? '宝物'}</span>
    </span>
  )
}
