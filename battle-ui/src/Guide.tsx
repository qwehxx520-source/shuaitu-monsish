import { useState } from 'react'
import BackButton from './BackButton'
import './guide.css'

interface Row { name: string; desc: string }
interface Chapter {
  id: string
  title: string
  intro?: string
  rows?: Row[]
  bullets?: string[]
  blocks?: { head: string; rows: Row[] }[]
}

const GUIDE: Chapter[] = [
  {
    id: 'overview',
    title: '软件概览',
    intro: '战斗推演工具，可配置武将、跑批量模拟统计胜率、查看逐行战报，并附各类图鉴。',
    bullets: [
      '主界面：阵容、模拟参数、开始模拟',
      '配将页：调等级、红度、属性点、战法、兵种、宝物、特性',
      '图鉴：武将 / 战法 / 兵种 / 特性 / 宝物',
      '队伍：保存、切换、迭代历史阵容',
      '战报：逐行查看模拟过程，含统计与阵容核对',
      '手动推演：逐步手动推进，排查单个战法',
    ],
  },
  {
    id: 'home',
    title: '主界面',
    intro: '上方是阵容与页签，中间是双方三人，下方是模拟参数与开始按钮。',
    rows: [
      { name: '进攻 / 防守', desc: '切换视角，决定胜率看的是哪一方' },
      { name: '士气', desc: '左右两栏分别设置我方、敌方士气' },
      { name: '地形', desc: '在野地与建筑之间切换' },
      { name: '场次', desc: '1000 / 5000 / 1万，决定模拟场数' },
      { name: '开始模拟', desc: '跑完显示胜率、置信区间与耗时' },
      { name: '同种子重跑', desc: '用同一颗种子再跑一次，结果一致' },
      { name: '队伍', desc: '打开队伍页' },
      { name: '战报', desc: '打开战报页（需先模拟过）' },
    ],
    blocks: [{
      head: '模拟结果区',
      rows: [
        { name: '查看战报 ›', desc: '进入战报页' },
        { name: '统计', desc: '各武将输出汇总' },
        { name: '种子值', desc: '可复制，用于复现同一次结果' },
      ],
    }],
  },
  {
    id: 'config',
    title: '配将',
    intro: '点主界面任一武将卡片进入配置页。',
    rows: [
      { name: '换人', desc: '从武将图鉴里重新选一名武将' },
      { name: '红度', desc: '0～5 星' },
      { name: '等级', desc: '1～50 级，滑杆调节' },
      { name: '属性点', desc: '攻击 / 防御 / 谋略 / 速度 加点，每项有「全」按钮一键加满' },
      { name: '战法', desc: '1 号位为主战法（锁定），2、3 号位可从战法图鉴选' },
      { name: '兵种', desc: '基础兵种与可进阶兵种' },
      { name: '宝物', desc: '从宝物图鉴装配，可查看词条' },
      { name: '特性', desc: '点击名字下方的特性位，从特性图鉴选；已选的可卸下' },
      { name: '保存', desc: '写回该武将' },
    ],
  },
  {
    id: 'herobook',
    title: '图鉴 · 武将',
    bullets: [
      '3 列卡面，支持阵营筛选与搜索',
      '点卡片进详情：立绘、阵营、统率、等级与红度调节、四维属性、兵种、宝物、特性、战法槽',
      '从配将页「换人」进入时，详情底部出现「选择此武将」',
    ],
  },
  {
    id: 'skillbook',
    title: '图鉴 · 战法',
    bullets: [
      '按品质排序展示，类型筛选：全部 / 主动 / 指挥 / 被动 / 追击',
      '搜索框按名称查找',
      '点卡片看详情：品质、类型、有效距离、发动几率、目标类型、战法描述',
      '从配将页选战法进入时，详情底部有「选择此战法」',
    ],
  },
  {
    id: 'troopbook',
    title: '图鉴 · 兵种',
    bullets: [
      '按兵系筛选：步兵系 / 骑兵系 / 弓兵系',
      '顶部显示克制关系',
      '搜索框按名称查找',
      '点卡片看详情：所属兵系、克制关系、兵种特性',
    ],
  },
  {
    id: 'traitbook',
    title: '图鉴 · 特性',
    bullets: [
      '14 种特性，3 列卡面 + 竖排名称',
      '点卡片看详情：卡面、分类、效果说明',
      '从武将详情进入时，可「应用到当前武将」或「卸下」',
    ],
  },
  {
    id: 'gearbook',
    title: '图鉴 · 宝物',
    bullets: ['按品级查看宝物，可在配将页装配'],
  },
  {
    id: 'team',
    title: '队伍',
    intro: '右上角「存入」→ 选「我方」或「敌方」，把当前阵容存为预设。',
    rows: [
      { name: '点卡片', desc: '设为当前出战（金框高亮，标记「当前出战」）' },
      { name: '长按卡片', desc: '弹出菜单：修改 / 迭代 / 删除队伍' },
      { name: '改名', desc: '修改队伍名称' },
      { name: '应用', desc: '应用到我方或敌方' },
      { name: '查看', desc: '查看该队伍的武将、战法、宝物' },
    ],
  },
  {
    id: 'iterate',
    title: '迭代',
    intro: '长按队伍卡片 → 迭代，查看这支队伍的历代阵容。',
    rows: [
      { name: '修改', desc: '用这一代阵容进入配将页' },
      { name: '应用', desc: '把这一代设为家族代表（只改队伍界面的展示）' },
      { name: '查看', desc: '查看这一代的武将、战法、宝物' },
      { name: '长按某一代', desc: '菜单中可删除该代' },
      { name: '拖动 / 缩放', desc: '单指拖动、双指缩放调整查看范围' },
    ],
  },
  {
    id: 'report',
    title: '战报',
    intro: '模拟完成后从主界面进入。',
    rows: [
      { name: '回合导航', desc: '顶部数字，点击跳转到对应回合' },
      { name: '统计', desc: '各武将普攻、战法、伤害、治疗汇总' },
      { name: '阵容', desc: '查看本次模拟实际使用的阵容与战法' },
      { name: '行尾「×」', desc: '展开该次伤害的增减伤明细' },
      { name: '返回', desc: '左上角返回主界面' },
    ],
    blocks: [{
      head: '阅读方式',
      rows: [
        { name: '时间顺序', desc: '战报按时间逐行记录' },
        { name: '层级', desc: '越深一层表示越细的结算过程' },
        { name: '颜色', desc: '左侧竖条颜色区分我方与敌方' },
      ],
    }],
  },
  {
    id: 'notice',
    title: '声明与使用条款',
    intro: '本项目是手机应用类的《率土之滨》配将模拟器，为个人自制的非官方作品，与网易公司及其关联方无任何关系。',
    bullets: [
      '公式与数值均由推演得出，不代表游戏真实数据与内容，可能与游戏内实际表现存在偏差，请勿作为游戏决策依据',
      '战法描述、兵种说明等文本为整理与转述，最终以游戏内实际内容为准',
      '游戏素材（立绘、标识、兵种图标、战法文案与数值）版权归网易，字体版权归方正',
      '素材不随本项目授权，仅为本项目演示目的附带',
      '允许个人学习、研究与教学；禁止任何商业用途、禁止再分发素材、禁止用于训练模型',
      '本项目按现状提供，不提供任何担保；因使用产生的损失由使用者自行承担',
      '若权利方认为内容侵权，核实后将立即移除',
    ],
  },
  {
    id: 'demo',
    title: '手动推演',
    intro: '独立页面，用于逐步手工推进战斗、排查单个战法的触发。',
    bullets: [
      '配置双方阵容，武将与战法同样从图鉴选择',
      '开始测试后按回合、按武将逐步推进',
      '每一步可查看当时状态、触发的战法、伤害与治疗结果',
      '可随时返回重新配置',
    ],
  },
]

export default function Guide({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState<Chapter | null>(null)

  if (open) {
    return (
      <div className="gg">
        <header className="gg-hd">
          <BackButton onClick={() => setOpen(null)} />
          <span className="gg-title">{open.title}</span>
          <span className="gg-sp" />
        </header>
        <div className="gg-body">
          {open.intro && <p className="gg-intro">{open.intro}</p>}
          {open.bullets && (
            <ul className="gg-list">
              {open.bullets.map((b, i) => <li key={i}>{b}</li>)}
            </ul>
          )}
          {open.rows && (
            <div className="gg-rows">
              {open.rows.map(r => (
                <div className="gg-row" key={r.name}>
                  <b>{r.name}</b>
                  <span>{r.desc}</span>
                </div>
              ))}
            </div>
          )}
          {open.blocks?.map(b => (
            <div className="gg-block" key={b.head}>
              <div className="gg-block-h">{b.head}</div>
              <div className="gg-rows">
                {b.rows.map(r => (
                  <div className="gg-row" key={r.name}>
                    <b>{r.name}</b>
                    <span>{r.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="gg">
      <header className="gg-hd">
        <BackButton onClick={onClose} />
        <span className="gg-title">使用指南</span>
        <span className="gg-sp" />
      </header>
      <div className="gg-body">
        <div className="gg-chapters">
          {GUIDE.map((c, i) => (
            <button className="gg-chapter" key={c.id} onClick={() => setOpen(c)}>
              <span className="gg-idx">{i + 1}</span>
              <span className="gg-ctitle">{c.title}</span>
              <span className="gg-go">›</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
