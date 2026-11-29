import fs from 'node:fs';

const S = JSON.parse(fs.readFileSync('/root/workspace/battle-sim/skills.json', 'utf8'));
const src = fs.readFileSync('/root/workspace/battle-sim/skills.ts', 'utf8');

function bodyOf(key) {
  const at = src.search(new RegExp('\\n  ' + key + ': \\{'));
  if (at < 0) return '';
  let d = 0, j = src.indexOf('{', at), i = j;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === '"' || c === "'" || c === '`') {
      j++;
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++; }
      continue;
    }
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) { j++; break; } }
  }
  return src.slice(i, j);
}

const BLOCK = {
  onHurt: 'AfterHurt',
  healOnDamage: 'AfterHurt',
  hurtEvery: 'AfterHurt',
  roundStartRepeat: 'RoundStart',
  roundStartChance: 'RoundStart',
  roundEndOutput: 'RoundEnd',
  afterActive: 'AfterActive',
  onActSegments: 'Act',
  onActiveAttempt: 'BeforeActive',
  onPursuitAttempt: 'AfterAttack',
  onBasicHit: 'AfterAttack',
  onDotReceived: 'DotReceived',
  onAttrChange: 'BeforeAttrChange',
  afterEnemyAct: 'OtherAct',
  onHeal: 'Heal',
  onPrepareStart: 'Prepare',
  onMoraleRaise: 'MoraleRaise',
  lastActStrike: 'TurnEnd',
  initialOutput: 'Prepare',
};
const SCHED = ['roundRepeat', 'delayedOutput', 'delayedOutputs', 'everyNRounds', 'priorityRounds',
  'prepareTurns', 'settleOnFirstRound', 'battleStartOnce', 'actRounds', 'maxTriggers',
  'repeatBonus', 'repeatStrategy', 'triggerRateDecayPerCast', 'damageRatePerCast', 'copyRandomActive'];

const DATA = S.map((s) => {
  const body = bodyOf(s.key);
  const keys = new Set();
  for (const line of body.split('\n')) {
    const m = /^ {4}([A-Za-z_][A-Za-z0-9_]*):/.exec(line);
    if (m) keys.add(m[1]);
  }
  const hasBase = /^ {4}output:/m.test(body);
  const extras = new Set();
  const sched = new Set();
  for (const k of keys) {
    if (BLOCK[k]) extras.add(BLOCK[k]);
    if (SCHED.includes(k)) sched.add(k);
  }

  let main = null;
  if (s.type === 'pursuit') main = 'AfterAttack';
  else if (s.type === 'active') main = s.prepare ? 'Act·准备' : 'Act';
  else if (s.type === 'passive') {
    main = s.timing === 'round_start' ? 'TurnStart'
      : s.timing === 'before_damage' ? 'BeforeDamage'
      : 'BattleStart';
  } else if (s.type === 'command') {
    if (s.phase === 'round') {
      main = ({ on_act: 'Act', before_active: 'BeforeActive', ally_before_active: 'OtherAct', ally_act: 'OtherAct', after_first_active: 'AfterActive' })[s.roundTrigger] ?? 'Act';
    } else main = 'Prepare';
  }
  // 纯触发型：没有基础 output，主触发点就是它唯一的块
  if (!hasBase) {
    if (extras.size === 1) main = [...extras][0];
    else if (extras.size > 1) main = [...extras][0];
  }
  if (main) extras.delete(main);

  return {
    id: s.id, name: s.name, type: s.type, main,
    prep: s.type === 'active' && s.prepare,
    hasBase, extras: [...extras], sched: [...sched],
    statuses: s.statuses, kinds: s.shapes,
  };
});

const TRIGGERS = [
  ['BattleStart', 'L1 战斗', '战斗开始（一次性）', 'passive / timing:battle_start', '45'],
  ['Prepare', 'L1 战斗', '准备回合：阵法→被动→指挥 落地并锁快照', 'command / phase:prep、initialOutput、onPrepareStart', '100'],
  ['RoundStart', 'L2 回合', '全局回合开始（所有单位行动前一次）', 'roundStartRepeat、roundStartChance', '0（27 个作为附加）'],
  ['RoundEnd', 'L2 回合', '全局回合结束', 'roundEndOutput', '0（1 个作为附加）'],
  ['TurnStart', 'L3 行动', '自身回合开始：移除到期状态 → DoT → 控制判定', 'passive / timing:round_start', '17'],
  ['BeforeActive', 'L3 行动', '主动战法发动判定前（可拦截发动）', 'roundTrigger:before_active、onActiveAttempt', '2'],
  ['Act', 'L3 行动', '行动时发动（直接结算）', 'active 非准备、roundTrigger:on_act、onActSegments', '154'],
  ['Act·准备', 'L3 行动', '准备一回合：Prep 挂起 → 下次行动结算', 'active / prepare:true', '47'],
  ['AfterActive', 'L3 行动', '主动战法结算后', 'afterActive、roundTrigger:after_first_active', '1'],
  ['BeforeAttack', 'L3 行动', '普攻前（连击/必中判定）', '—', '0'],
  ['AfterAttack', 'L3 行动', '普攻/追击结算后', 'pursuit、onPursuitAttempt、onBasicHit', '27'],
  ['TurnEnd', 'L3 行动', '自身回合结束：状态 tick', 'lastActStrike', '0（1 个作为附加）'],
  ['BeforeDamage', '事件', '伤害结算前（增伤/减伤/护盾）', 'passive / timing:before_damage', '0'],
  ['AfterHurt', '事件', '受到伤害后（反击/回血/计数）', 'onHurt、healOnDamage、hurtEvery', '0（33 个作为附加）'],
  ['Heal', '事件', '治疗结算', 'onHeal', '0（2 个作为附加）'],
  ['DotReceived', '事件', '受到持续伤害', 'onDotReceived', '0（1 个作为附加）'],
  ['OtherAct', '事件', '其他单位行动后（敌我均可，按 side 过滤）', 'roundTrigger:ally_act / ally_before_active、afterEnemyAct', '2'],
  ['BeforeAttrChange', '事件', '属性被施加前（可拦截）', 'onAttrChange', '0（1 个作为附加）'],
  ['MoraleRaise', '事件', '士气提升时', 'onMoraleRaise', '0（1 个作为附加）'],
  ['Death', '事件', '阵亡', '—', '0'],
];

/* ------------------------------- 渲染 ------------------------------- */

const L = [];
const p = (s = '') => L.push(s);

p('# 战斗触发点 v2 与战法判定表');
p('');
p('> 依据 `skills.txt` v0.4，共 **395** 条战法（active 185 / command 121 / passive 62 / pursuit 27）。');
p('> 本文档做两件事：① 把散落在各战法里的 20 多个 `onXxx` 字段收敛成一套触发点；');
p('> ② 给出每个战法的触发点判定，含「一个战法拆成多个效果」。');
p('');
p('## 一、调整后的触发点（20 个）');
p('');
p('| # | 触发点 | 层 | 时机 | 现有写法 | 主触发战法数 |');
p('|---|---|---|---|---|---|');
TRIGGERS.forEach((t, i) => p(`| ${i + 1} | \`${t[0]}\` | ${t[1]} | ${t[2]} | ${t[3]} | ${t[4]} |`));
p('');
p('「层」列：L1 战斗 → L2 回合 → L3 行动，与骨架一致；事件级挂在这三层内部任意时刻。');
p('');

p('## 二、与骨架 v1 的差异');
p('');
p('**新增（数据里真实存在、v1 没有的）**');
p('');
p('| 触发点 | 为什么必须要 |');
p('|---|---|');
p('| `AfterHurt` | 33 个战法挂在受伤后：反击、回血、受伤计数、减伤叠层。v1 只有一个 `OnAfterDamage`，粒度不够 |');
p('| `BeforeAttrChange` | 举贤决机要「被施加属性提升**前**」拦截，是 before 不是 after |');
p('| `MoraleRaise` | 佐命晋武挂士气提升，独立事件 |');
p('| `DotReceived` | 衔命建功挂「受到持续伤害时」，与普通受伤分开 |');
p('| `Heal` | 上顺伐逆等挂治疗事件 |');
p('| `OtherAct` | 俭仪蹈和挂「敌军发动主动/普攻后」，与友军行动分开 |');
p('| `Act·准备` | 47 个准备战法要占两个回合：Prep 挂起 + Act 结算 |');
p('| `TurnStart` / `RoundStart` 拆开 | 被动 `round_start` 是**自身**回合开始；指挥 `roundStartRepeat` 是**全局**回合开始，两个不同时刻 |');
p('');
p('**降级或删除**');
p('');
p('| v1 | 处理 |');
p('|---|---|');
p('| `OnTargetSelect` | 降级为参数：395 条里没有一条是「改变选目标」的触发，全部靠 `targetMode`/`targetPick` 声明 |');
p('| `OnBuffAdd` / `OnBuffRemove` | 降级：被 `BeforeAttrChange` + `remove_buffs` 覆盖 |');
p('| `OnDeath` | 保留但 0 命中；`retainAfterDeath` 是持续标记，不是触发 |');
p('| `BeforeDamage` | 保留但 0 个战法直接挂；伤害前修正全部以**状态**（`damage_reduce`/`damage_boost`）形式存在 |');
p('');

p('## 三、旧字段 → 触发点映射');
p('');
p('| 现有写法 | 出现 | 映射到 | 说明 |');
p('|---|---|---|---|');
const MAP = [
  ["type:'pursuit'", 27, 'AfterAttack', '普攻后结算'],
  ["type:'active', prepare:false", 138, 'Act', '行动时直接结算'],
  ["type:'active', prepare:true", 47, 'Act·准备', 'Prep 挂起，下回合结算'],
  ["type:'command', phase:'prep'", 100, 'Prepare', '准备回合落地'],
  ["type:'passive', timing:'battle_start'", 45, 'BattleStart', '开场一次性'],
  ["type:'passive', timing:'round_start'", 17, 'TurnStart', '携带者自身回合开始'],
  ['roundTrigger:on_act', 16, 'Act', '指挥·每回合行动时判定'],
  ['roundTrigger:before_active', 2, 'BeforeActive', '主动发动前'],
  ['roundTrigger:after_first_active', 1, 'AfterActive', '首个主动结算后'],
  ['roundTrigger:ally_act / ally_before_active', 2, 'OtherAct', '友军行动后'],
  ['roundTrigger:after_enemy_act → afterEnemyAct', 1, 'OtherAct', '敌军行动后'],
  ['onHurt', 30, 'AfterHurt', '受击后'],
  ['healOnDamage', 2, 'AfterHurt', '受伤后回血'],
  ['hurtEvery', 1, 'AfterHurt', '累计受伤 N 次'],
  ['roundStartRepeat', 25, 'RoundStart', '全局回合开始，可重复'],
  ['roundStartChance', 2, 'RoundStart', '回合开始判定'],
  ['roundEndOutput', 1, 'RoundEnd', '回合结束'],
  ['afterActive', 3, 'AfterActive', '主动结算后'],
  ['onActSegments', 5, 'Act', '行动时，按回合分段'],
  ['onActiveAttempt', 1, 'BeforeActive', '发动判定时'],
  ['onPursuitAttempt', 2, 'AfterAttack', '追击判定时'],
  ['onBasicHit', 1, 'AfterAttack', '普攻命中后'],
  ['onDotReceived', 1, 'DotReceived', '受到持续伤害'],
  ['onAttrChange', 1, 'BeforeAttrChange', '属性施加前'],
  ['onHeal', 2, 'Heal', '治疗时'],
  ['onPrepareStart', 1, 'Prepare', '准备阶段最开始（优先级最高）'],
  ['onMoraleRaise', 1, 'MoraleRaise', '士气提升'],
  ['initialOutput', 13, 'Prepare', '开场初始加成'],
  ['lastActStrike', 1, 'TurnEnd', '行动末尾追加（待确认）'],
];
for (const m of MAP) p(`| \`${m[0]}\` | ${m[1]} | \`${m[2]}\` | ${m[3]} |`);
p('');
p('**不是触发点、只是修饰**：`roundRepeat`（回合区间+概率）、`delayedOutput(s)`（延后到第 N 回合）、');
p('`everyNRounds`、`priorityRounds`（前 N 回合）、`prepareTurns`、`settleOnFirstRound`、`battleStartOnce`、');
p('`maxTriggers`、`startRound`/`endRound`、`triggerRateDecayPerCast`。这些挂在触发点上做限定，不要各立门户。');
p('');

p('## 四、状态生效点（与触发点正交）');
p('');
p('指挥/被动/主动施加的 **状态**，生效时机和施加时机是两回事。判定时按状态类型查表：');
p('');
p('| 状态类型 | 生效点 | 数量 |');
p('|---|---|---|');
const ST = [
  ['attack_buff / defense_buff / strategy_buff / speed_buff / range_buff / skill_range_buff / morale_boost / ignore_def / strategy_flux', '属性读取时（不占触发点）', 263],
  ['damage_boost / damage_reduce / hurt_control / curse / damage_share / heal_boost', 'BeforeDamage / AfterHurt', 187],
  ['evasion / evade_chance / ignore_evasion / avoid_charge', 'BeforeAttack（命中判定）', 12],
  ['hesitation / cowardice / confusion / rampage / taunt / insight / cowardice_immune', 'TurnStart（行动判定）', 77],
  ['burning / panic / unrest / siege / ignite / rest / split / sorcery', 'TurnStart（持续结算）', 81],
  ['counter / retaliate / cover / damage_share', 'AfterHurt', 15],
  ['combo / repeat_strategy', 'AfterAttack', 11],
  ['priority / jump_prep', 'RoundStart（排序）/ Prepare', 6],
  ['trigger_boost', 'BeforeActive（发动率）', 9],
  ['control_spread', '控制施加时', 1],
];
for (const r of ST) p(`| ${r[0]} | ${r[1]} | ${r[2]} |`);
p('');
p('这张表决定了「一个战法拆几个效果」：分几条，看它施加了几种不同生效点的状态。');
p('');

/* ---------- 五、判定表 ---------- */
p('## 五、战法判定表（395）');
p('');
const GROUPS = ['Act', 'Act·准备', 'Prepare', 'BattleStart', 'TurnStart', 'AfterAttack', 'BeforeActive', 'AfterActive', 'OtherAct'];
const CN = {
  Act: '`Act` 行动时直接发动',
  'Act·准备': '`Act·准备` 准备一回合后发动',
  Prepare: '`Prepare` 准备回合落地',
  BattleStart: '`BattleStart` 战斗开始',
  TurnStart: '`TurnStart` 自身回合开始',
  AfterAttack: '`AfterAttack` 普攻/追击后',
  BeforeActive: '`BeforeActive` 主动发动前',
  AfterActive: '`AfterActive` 主动结算后',
  OtherAct: '`OtherAct` 其他单位行动后',
};
const orphan = DATA.filter((d) => !GROUPS.includes(d.main));

for (const g of GROUPS) {
  const arr = DATA.filter((d) => d.main === g);
  p(`### ${CN[g]}（${arr.length}）`);
  p('');
  arr.forEach((d) => {
    const tags = [];
    if (d.prep && g === 'Act') tags.push('准备');
    if (!d.hasBase) tags.push('纯触发型');
    const extra = d.extras.length ? ` ▸ **${d.extras.join(' / ')}**` : '';
    const sch = d.sched.length ? ` 『${d.sched.join(',')}』` : '';
    p(`- ${d.name} \`${d.id}\`${tags.length ? ' ·' + tags.join('·') : ''}${extra}${sch}`);
  });
  p('');
}
if (orphan.length) {
  p('### 未归类（需人工确认）');
  p('');
  for (const d of orphan) p(`- ${d.name} \`${d.id}\` (${d.type})`);
  p('');
}

/* ---------- 六、拆分示例 ---------- */
p('## 六、拆分示例');
p('');
p('### 例 1 · 疾风迅雷（command, Prepare + AfterAttack）');
p('');
p('原文：「战斗中能够优先行动；第 3 回合起，当自身普通攻击命中目标后有 40% 几率使其混乱 1 回合。」');
p('');
p('| # | 效果 | 触发点 | 限定 |');
p('|---|---|---|---|');
p('| 1 | 先手 | `Prepare`（写 `priority` 状态） | — |');
p('| 2 | 普攻命中 → 40% 混乱 1 回合 | `AfterAttack` | `kind=basic`、`startRound=3`、`rate=0.4` |');
p('');
p('拆成 2 条。触发点不同，不能塞进同一个 `output`。');
p('');
p('### 例 2 · 佐命晋武（command, Prepare + MoraleRaise + RoundEnd）');
p('');
p('| # | 效果 | 触发点 | 限定 |');
p('|---|---|---|---|');
p('| 1 | 士气提升 → 伤害 +4.8% | `MoraleRaise` | 最多叠 8 次 |');
p('| 2 | 回合结束 → 兵力最低单体治疗 2 次 | `RoundEnd` | 每次独立判定 |');
p('');
p('拆成 2 条，且第 1 条本身是「状态」，还要按第四节再挂到 `BeforeDamage`。');
p('');
p('### 例 3 · 谋定后动（passive, 纯触发型）');
p('');
p('没有基础 `output`，全部效果都在块里 —— 这类战法**主触发点就是它的块**：');
p('');
p('| # | 效果 | 触发点 |');
p('|---|---|---|');
p('| 1 | 发动需要准备的主战法时 → 洞察 2 回合 | `Prepare`（准备战法发动瞬间） |');
p('| 2 | 发动主动战法后 → 我军群体攻防谋 +55 | `AfterActive` |');
p('');
p('### 例 4 · 举抑臧否（active, 单触发点、4 段输出）');
p('');
p('四段全在 `Act` 一个点上，但每段目标与概率不同，应按 4 个子效果建模，不要合成一个 `output`：');
p('');
p('| # | 效果 | 目标 | 概率 |');
p('|---|---|---|---|');
p('| 1 | 该属性最低敌军 −20 | `lowest_<attr>_enemy` | 100% |');
p('| 2 | 犹豫/怯战/围困 之一 | 同上 | 60% |');
p('| 3 | 该属性最高友军 +20 | `highest_<attr>_ally` | 100% |');
p('| 4 | 先手/洞察/无视规避 之一 | 同上 | 60% |');
p('');
p('**拆分判据**：触发点不同 → 必拆；同一触发点但目标/概率/持续不同 → 按子效果拆，共用一个触发点。');
p('');

/* ---------- 七、待确认 ---------- */
p('## 七、待确认');
p('');
p('1. `lastActStrike`（持刀从武）——注释写「自身每回合行动时……重复三次」，是 `TurnStart` 还是 `TurnEnd`？暂归 `TurnEnd`。');
p('2. `initialOutput`（13 条）——归到 `Prepare`，但部分可能实际是 `BattleStart`，需逐条对官方文案。');
p("3. `timing:'round_start'` 的被动，注释里既有「每回合开始」也有「自身每回合行动时」，引擎当前按 `TurnStart` 处理，需统一文案。");
p('4. `before_damage` 在条目级 0 命中，只在嵌套块里出现；确认是否要保留为触发点，还是彻底交给状态。');
p('5. `Death` 触发点 0 命中，但 `retainAfterDeath`（37 条）说明有「死后状态保留」需求，是否需要 `OnDeath` 前置点？');
p('');

fs.writeFileSync('/root/workspace/battle-sim/触发点与战法判定-v2.md', L.join('\n'));
console.log('行数', L.length, '字节', Buffer.byteLength(L.join('\n')));
console.log('分组:', GROUPS.map((g) => g + '=' + DATA.filter((d) => d.main === g).length).join(' '));
console.log('未归类', orphan.length);
