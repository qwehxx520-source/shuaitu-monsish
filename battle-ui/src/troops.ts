/** 兵种图鉴数据（来源：相册「兵种」32 张截图，OCR 整理）
 *  - 招募/维持消耗不入库
 *  - 克制：步克弓、骑克步、弓克骑；被克方受到该系伤害降低30%
 *  - 图标编号：2026-11-28 用截图逐个比对确认，见 `文档/兵种图标与特性对照.md`；
 *    32 个兵种图标均已确认（后 9 个取自率土简报卡上的徽记）
 */
export type TroopFamily = 'infantry' | 'cavalry' | 'archer'

export interface TroopTrait { name: string; desc: string }
export interface Troop {
  id: string
  name: string
  family: TroopFamily
  icon: string
  desc: string
  counters: TroopFamily[]   // 克制的兵种系
  traits: TroopTrait[]
}

export const FAMILY_LABEL: Record<TroopFamily, string> = {
  infantry: '步兵系', cavalry: '骑兵系', archer: '弓兵系',
}

/** 每个兵种系可学习的特性完全相同 */
export const FAMILY_LEARNABLE: Record<TroopFamily, string[]> = {
  infantry: ['守备', '利刃', '列阵', '文韬', '勇毅'],
  cavalry: ['出奇', '疾行', '难测', '挫锐', '扰后'],
  archer: ['地利', '迂回', '齐射', '直射', '散射'],
}

/** 克制链：步兵 → 弓兵 → 骑兵 → 步兵 */
export const COUNTER_CHAIN: Record<TroopFamily, TroopFamily> = {
  infantry: 'archer',
  archer: 'cavalry',
  cavalry: 'infantry',
}

/** 被谁克制（克制链的反向） */
export const WEAK_TO: Record<TroopFamily, TroopFamily> = {
  infantry: 'cavalry',
  archer: 'infantry',
  cavalry: 'archer',
}

const I = (n: number) => `/ui/troops/infantry_${String(n).padStart(2, '0')}_s.png`
const S = (n: number) => `/ui/troops/sowar_${String(n).padStart(2, '0')}_s.png`
const A = (n: number) => `/ui/troops/archer_${String(n).padStart(2, '0')}_s.png`

export const TROOP_RANGE_DELTA: Record<string, number> = { 长弓兵: 1, 死士: -1 }

export function troopByName(name: string): Troop | undefined {
  return TROOPS.find(t => t.name === name)
}

export const TROOPS: Troop[] = [
  { id: 'feixiong', name: '飞熊军', family: 'infantry', icon: I(7), desc: '由西凉军中的精英和能人异士组成的精锐步兵部队',
    counters: ['archer'], traits: [
      { name: '异士', desc: '当兵力少于战斗初始兵力50%时，每回合行动前恢复一定兵力' },
      { name: '肉搏', desc: '每回合对距离1的敌军发动一次攻击（伤害率25%）' },
    ] },
  { id: 'baimao', name: '白毦兵', family: 'infantry', icon: I(11), desc: '由丹阳兵组成的精锐步兵，头上有白旄牛尾装饰',
    counters: ['archer'], traits: [
      { name: '巧变', desc: '正式回合后，自身兵力高于初始兵力50%时，造成的攻击与策略伤害提升10%，自身兵力低于初始兵力50%时，受到的攻击与策略伤害降低10%' },
    ] },
  { id: 'dajishi', name: '大戟士', family: 'infantry', icon: I(12), desc: '配备着大戟和重甲的精锐步兵部队',
    counters: ['cavalry', 'archer'], traits: [
      { name: '巨盾', desc: '克制骑兵及弓兵系，且被步兵系克制' },
      { name: '铁戟', desc: '作为攻击方时，攻击属性提升8%，作为防守方时，防御属性提升8%' },
    ] },
  { id: 'zhongbu', name: '重步兵', family: 'infantry', icon: I(8), desc: '身披铁甲，重视防御的重装步兵',
    counters: ['archer'], traits: [
      { name: '负重', desc: '战斗中，速度属性降低15' },
      { name: '披甲', desc: '受到的主动战法伤害降低12%，每回合武将行动前额外降低8%' },
    ] },
  { id: 'jinwei', name: '禁卫', family: 'infantry', icon: I(3), desc: '单兵素质高、装备精良的近身护卫',
    counters: ['archer'], traits: [
      { name: '护主', desc: '受到追击战法伤害降低20%' },
      { name: '铁意', desc: '受到所有伤害降低6%' },
    ] },
  { id: 'bubing', name: '步兵', family: 'infantry', icon: I(1), desc: '经过训练、使用轻武器的普通士兵',
    counters: ['archer'], traits: [] },
  { id: 'qibing', name: '骑兵', family: 'cavalry', icon: S(1), desc: '掌握骑术，机动性强的骑兵',
    counters: ['infantry'], traits: [] },
  { id: 'qingqi', name: '轻骑兵', family: 'cavalry', icon: S(5), desc: '来去如风、擅长奔袭游击的轻装骑兵',
    counters: ['infantry'], traits: [
      { name: '轻装', desc: '速度属性提升15' },
      { name: '冲阵', desc: '前4次造成的所有伤害提升18%' },
    ] },
  { id: 'hubaogqi', name: '虎豹骑', family: 'cavalry', icon: S(9), desc: '由曹纯率领的骑兵部队，皆天下骁锐',
    counters: ['infantry'], traits: [
      { name: '冲锋', desc: '首次普通攻击后使攻击目标陷入混乱状态，持续1回合' },
    ] },
  { id: 'gongqi', name: '弓骑兵', family: 'cavalry', icon: S(4), desc: '擅长骑射，机动性极强的持弓骑兵',
    counters: ['infantry'], traits: [
      { name: '善弓', desc: '可学习弓兵战法' },
      { name: '骑射', desc: '自身所有战法距离+1' },
    ] },
  { id: 'baima', name: '白马义从', family: 'cavalry', icon: S(8), desc: '公孙瓒组建的一支轻骑部队，以擅长骑射闻名',
    counters: ['infantry'], traits: [
      { name: '疾射', desc: '首回合普通攻击后同时对附近的敌军造成伤害（伤害率50%）' },
      { name: '策马', desc: '自身攻击距离+1' },
    ] },
  { id: 'zhongqi', name: '重骑兵', family: 'cavalry', icon: S(6), desc: '人马皆披重甲、强调防御与冲阵的重装骑兵',
    counters: ['infantry'], traits: [
      { name: '迎击', desc: '前2回合，使自身受到普通攻击时能进行反击（伤害率75%）' },
    ] },
  { id: 'xiliang', name: '西凉铁骑', family: 'cavalry', icon: S(14), desc: '凉州地区，最精锐的骑兵队伍，适合沙漠戈壁的长距离持久奔袭作战',
    counters: ['infantry'], traits: [
      { name: '马铠', desc: '战斗开始后，前3回合攻击无视兵种相克，受普通攻击伤害和追击伤害降低20%' },
      { name: '横行', desc: '自身攻击时无视敌方10%防御属性' },
    ] },
  { id: 'manbing', name: '蛮兵', family: 'infantry', icon: I(4), desc: '挥舞长斧、强壮而野性的士兵',
    counters: ['archer'], traits: [
      { name: '野战', desc: '处于非建筑领地上战斗时造成的所有伤害提高18%，处于建筑领地上战斗时造成的所有伤害降低8%' },
    ] },
  { id: 'tengjia', name: '藤甲兵', family: 'infantry', icon: I(10), desc: '穿着藤甲的步兵，对常规攻击防护能力极佳',
    counters: ['archer'], traits: [
      { name: '惧火', desc: '受到火攻、燃烧时自身陷入暴走状态2回合' },
      { name: '藤甲', desc: '除火攻、燃烧外受到的所有伤害降低30%' },
    ] },
  { id: 'muniu', name: '木牛流马', family: 'cavalry', icon: S(16), desc: '骑兵兵种，木牛流马，为三国时期蜀汉丞相诸葛亮发明的运输工具',
    counters: ['infantry'], traits: [
      { name: '粮援', desc: '第2，4，6，8回合行动前，恢复自身一定兵力（恢复率60%）' },
      { name: '木械', desc: '受妖术、恐慌、动摇伤害降低30%，受火攻、燃烧的伤害提高15%' },
    ] },
  { id: 'xiangbing', name: '象兵', family: 'cavalry', icon: S(7), desc: '乘骑巨象进行作战的士兵，如果掌控力不够…',
    counters: ['infantry'], traits: [
      { name: '野性', desc: '不受指挥战法的影响，受到所有伤害降低10%' },
    ] },
  { id: 'gongbing', name: '弓兵', family: 'archer', icon: A(1), desc: '使用短弓进行远程攻击的普通士兵',
    counters: ['cavalry'], traits: [] },
  { id: 'sishi', name: '死士', family: 'archer', icon: A(2), desc: '使用短弩和匕首的突击兵种',
    counters: ['cavalry'], traits: [
      { name: '短兵', desc: '攻击距离-1' },
      { name: '无畏', desc: '攻击、防御、谋略属性提升18' },
    ] },
  { id: 'wudang', name: '无当飞军', family: 'archer', icon: A(7), desc: '身披铁甲、善于使用弓弩和毒箭的特种士兵',
    counters: ['cavalry'], traits: [
      { name: '毒矢', desc: '普通攻击后使攻击目标随机陷入动摇（伤害率80%）、恐慌（伤害率80%）、妖术（伤害率80%）状态中的一种，持续1回合' },
      { name: '隐蔽', desc: '处于非建筑领地上战斗时受到的所有伤害降低10%' },
    ] },
  { id: 'liannu', name: '连弩兵', family: 'archer', icon: A(4), desc: '使用精工制造、可连续射击的弩弓的士兵',
    counters: ['cavalry'], traits: [
      { name: '连射', desc: '使自身每回合有30%的几率可以进行两次普通攻击，该效果首回合必定生效' },
    ] },
  { id: 'huoshi', name: '火矢兵', family: 'archer', icon: A(6), desc: '佩戴弓弩、使用火矢攻击敌人的船上士兵',
    counters: ['cavalry'], traits: [
      { name: '点燃', desc: '普通攻击后将额外触发1次攻击目标已存在的所有燃烧效果' },
      { name: '火矢', desc: '火攻、燃烧造成的伤害提升20%' },
    ] },
  { id: 'changgong', name: '长弓兵', family: 'archer', icon: A(5), desc: '装备精良长弓的士兵',
    counters: ['cavalry'], traits: [
      { name: '远离', desc: '攻击距离+1' },
      { name: '先发', desc: '前2回合优先行动' },
    ] },
  { id: 'qingnang', name: '青囊兵', family: 'archer', icon: A(15), desc: '',
    counters: [], traits: [
      { name: '青囊', desc: '每受到2次伤害，恢复一定兵力（恢复率60%）' },
      { name: '兴仁', desc: '自身受到恢复效果后，使自身下回合受到伤害减少6%，可叠加3层' },
    ] },
  { id: 'danyang', name: '丹阳兵', family: 'archer', icon: A(10), desc: '',
    counters: [], traits: [
      { name: '观隙', desc: '自身造成的所有持续性伤害提高20%' },
      { name: '果劲', desc: '战斗开始后前2回合，受到的所有伤害降低20%' },
    ] },
  { id: 'xianzhen', name: '陷阵营', family: 'infantry', icon: I(15), desc: '',
    counters: [], traits: [
      { name: '金戈', desc: '作为进攻方时，前4回合每回合首次攻击伤害提升25%' },
      { name: '陷阵', desc: '兵力首次低于90%、70%后，造成的所有伤害分别提高10%，持续到战斗结束' },
    ] },
  { id: 'gengzhan', name: '耕战营', family: 'archer', icon: A(14), desc: '',
    counters: [], traits: [
      { name: '军屯', desc: '征兵资源消耗降低，维持资源消耗大幅降低' },
      { name: '繁盛', desc: '非建筑领地上作战时造成的所有伤害提升15%' },
    ] },
  { id: 'chongyuan', name: '重垣军', family: 'infantry', icon: I(17), desc: '',
    counters: [], traits: [
      { name: '固守', desc: '处于建筑领地上且为防守方时，受到的所有伤害减少15%' },
      { name: '止戈', desc: '前3回合受到伤害时，有15%概率进入规避状态' },
    ] },
  { id: 'fulong', name: '伏龙兵', family: 'cavalry', icon: S(15), desc: '',
    counters: [], traits: [
      { name: '勃发', desc: '每回合开始时自身谋略属性提升4%，可叠加4次' },
      { name: '奇正', desc: '发动主动或追击战法后，使敌军单体下次受到策略伤害提升15%' },
    ] },
  { id: 'huangjin', name: '黄巾兵', family: 'infantry', icon: I(9), desc: '',
    counters: [], traits: [
      { name: '涣散', desc: '自身全属性降低10%' },
    ] },
  { id: 'huangjin_qingbu', name: '黄巾轻步', family: 'infantry', icon: I(13), desc: '',
    counters: [], traits: [
      { name: '劫粮', desc: '与其他势力作战胜利时，获得队伍杀敌数量20%的征兵资源，可与其他黄巾兵种叠加' },
    ] },
  { id: 'jiefan', name: '解烦兵', family: 'archer', icon: A(11), desc: '',
    counters: [], traits: [
      { name: '绝援', desc: '普通攻击后，有20%概率使目标无法恢复兵力，持续1回合' },
    ] },
  { id: 'changqiang', name: '长枪兵', family: 'infantry', icon: I(2), desc: '专为对阵骑兵所备的长武器步兵',
    counters: ['cavalry'], traits: [
      { name: '弃盾', desc: '克制骑兵系，且被弓兵系克制' },
      { name: '长柄', desc: '造成所有伤害提高8%' },
    ] },
  { id: 'nubing', name: '弩兵', family: 'archer', icon: A(3), desc: '',
    counters: ['cavalry'], traits: [
      { name: '弩弓', desc: '自身造成所有伤害提高8%' },
    ] },
  { id: 'tieqi', name: '铁骑兵', family: 'cavalry', icon: S(3), desc: '',
    counters: ['infantry'], traits: [
      { name: '不屈', desc: '处于混乱、暴走、犹豫、怯战状态时，受到的所有伤害降低25%' },
    ] },
]
