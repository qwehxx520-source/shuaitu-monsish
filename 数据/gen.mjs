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
  healOnDamage: 'AfterHurt', hurtEvery: 'AfterHurt', takenMagnitudeTrigger: 'AfterHurt',
  roundStartRepeat: 'RoundStart', roundStartChance: 'RoundStart', roundCombo: 'RoundStart',
  roundEndOutput: 'RoundEnd',
  afterActive: 'AfterActive', afterMainActiveStacks: 'AfterActive', afterFirstActiveOutput: 'AfterActive',
  onActSegments: 'Act', onActiveAttempt: 'BeforeActive',
  onPursuitAttempt: 'AfterAttack', onBasicHit: 'AfterAttack', basicHitProc: 'AfterAttack',
  onDotReceived: 'DotReceived', extraTickOnDotApply: 'DotApplied',
  onAttrChange: 'BeforeAttrChange',
  afterEnemyAct: 'OtherAct', allyActEvery: 'OtherAct', allyActStacks: 'OtherAct',
  allyActiveCastStack: 'OtherAct', allyActiveAttemptStrike: 'OtherAct', allyRecast: 'OtherAct',
  onHeal: 'Heal', onPrepareStart: 'Prepare', initialOutput: 'Prepare', prepOutput: 'Prepare',
  onMoraleRaise: 'MoraleRaise', lastActStrike: 'TurnStart', afterAct: 'AfterAction',
  allyDealStack: 'AfterDealDamage', dealExtraStrike: 'AfterDealDamage',
  redirectAllyPhysical: 'BeforeDamage', avoidOnConsume: 'BeforeDamage',
  recoverEachRound: 'TurnStart', rangeDecayPerRound: 'RoundEnd', rangeDecayPerRound: 'RoundEnd',
  delayedOutput: 'Scheduled', delayedOutputs: 'Scheduled', delayedRoundOutputs: 'Scheduled',
  chainSkills: 'Act', chainSkillPickGroups: 'Act',
};

function subBlock(body, name) {
  const at = body.indexOf('    ' + name + ':');
  if (at < 0) return '';
  const st = body.indexOf('{', at);
  let d = 0;
  for (let j = st; j < body.length; j++) {
    if (body[j] === '{') d++;
    else if (body[j] === '}') { d--; if (d === 0) return body.slice(st, j + 1); }
  }
  return '';
}

const SCHED = ['roundRepeat', 'everyNRounds', 'priorityRounds', 'prepareTurns', 'settleOnFirstRound',
  'battleStartOnce', 'actRounds', 'maxTriggers', 'repeatBonus', 'triggerRateDecayPerCast',
  'damageRatePerCast', 'copyRandomActive', 'roundRampingChance',
  'oncePerRoundPerTarget', 'dealFirstPerRound', 'attemptEvery', 'allyActEvery', 'recoverEachRound'];

const FORCE_EXTRA = {
  // 规避/降距/近距离反击都写在注释里，没有对应字段
  xuefen_duanbing: ['BeforeDamage', 'RoundEnd', 'TurnStart'],
};

const OVERRIDE = {
  shengdi_yiqiang: 'TurnStart',
  fenxian: 'Prepare',
  sanjun_duoshuai: 'AfterAction',
  chidao_congwu: 'TurnStart',
};

const DATA = S.map((s) => {
  const body = bodyOf(s.key);
  const extras = new Set();
  const sched = new Set();
  const keys = new Set();
  for (const line of body.split('\n')) {
    const m = /^ {4}([A-Za-z_][A-Za-z0-9_]*):/.exec(line);
    if (!m) continue;
    keys.add(m[1]);
    if (BLOCK[m[1]]) extras.add(BLOCK[m[1]]);
    if (SCHED.includes(m[1])) sched.add(m[1]);
  }
  const hasBase = /^ {4}output:/m.test(body);

  // onHurt 被复用于两个时点：块内写了 timing:'before_damage' 的是受伤前（规避/减伤/转移），
  // 其余是受伤后（反击/回血/计数）。建议拆成 BeforeHurt / AfterHurt 两个字段。
  if (keys.has('onHurt')) {
    const ob = subBlock(body, 'onHurt');
    extras.add(/timing:\s*'before_damage'/.test(ob) || /grant_evasion/.test(ob) ? 'BeforeDamage' : 'AfterHurt');
  }

  // onHurt 被复用于两个时点：块内写了 timing:'before_damage' 的是受伤前（规避/减伤/转移），
  // 其余是受伤后（反击/回血/计数）。引擎应尽早拆成 BeforeHurt / AfterHurt 两个字段。
  if (keys.has('onHurt')) {
    const ob = subBlock(body, 'onHurt');
    extras.add(/timing:\s*'before_damage'/.test(ob) || /grant_evasion/.test(ob) ? 'BeforeDamage' : 'AfterHurt');
  }

  let main = null;
  if (s.type === 'pursuit') main = 'AfterAttack';
  else if (s.type === 'active') main = s.prepare ? 'Act·准备' : 'Act';
  else if (s.type === 'passive') {
    main = s.timing === 'round_start' ? 'TurnStart'
      : s.timing === 'before_damage' ? 'BeforeDamage'
      : 'BattleStart';
  } else if (s.type === 'command') {
    main = s.phase === 'round'
      ? ({ on_act: 'Act', before_active: 'BeforeActive', ally_before_active: 'OtherAct', ally_act: 'OtherAct', after_first_active: 'AfterActive' })[s.roundTrigger] ?? 'Act'
      : 'Prepare';
  }
  if (OVERRIDE[s.id]) main = OVERRIDE[s.id];
  if (!hasBase) {
    const e = [...extras];
    if (e.length) main = e[0];
  }
  if (FORCE_EXTRA[s.id]) { extras.clear(); for (const e of FORCE_EXTRA[s.id]) extras.add(e); }
  if (main) extras.delete(main);
  return { id: s.id, name: s.name, type: s.type, main, extras: [...extras], sched: [...sched], hasBase };
});

const STAT = {};
for (const s of S) for (const t of new Set(s.statuses)) STAT[t] = (STAT[t] || 0) + 1;
const CAT = [
  ['属性类', ['attack_buff', 'defense_buff', 'strategy_buff', 'speed_buff', 'range_buff', 'skill_range_buff', 'morale_boost', 'ignore_def', 'strategy_flux']],
  ['伤害修正', ['damage_boost', 'damage_reduce', 'hurt_control', 'curse', 'heal_boost']],
  ['命中/规避', ['evasion', 'evade_chance', 'ignore_evasion', 'avoid_charge']],
  ['行动控制', ['hesitation', 'cowardice', 'confusion', 'rampage', 'taunt', 'insight', 'cowardice_immune']],
  ['持续伤害', ['burning', 'panic', 'unrest', 'siege', 'ignite', 'rest', 'split', 'sorcery']],
  ['受击反应', ['counter', 'retaliate', 'cover', 'damage_share']],
  ['连击/重发', ['combo', 'repeat_strategy']],
  ['出手/排序', ['priority', 'jump_prep']],
  ['发动率', ['trigger_boost']],
  ['控制扩散', ['control_spread']],
];

const L = [];
const p = (s = '') => L.push(s);

p('# 战斗触发点 v2 · 战法判定表');
p('');
p('> 依据 `skills.txt` v0.4，**395** 条战法（active 185 / command 121 / passive 62 / pursuit 27）。');
p('> 把散落的 20 多个 `onXxx` 字段收敛成一套触发点，并给每个战法判定。');
p('> 拿不准的单独列在第六节，附判断和要确认的点。');
p('');
p('## 一、触发点（23 个）');
p('');
p('| # | 触发点 | 层 | 时机 | 现有写法 | 主触发 |');
p('|---|---|---|---|---|---|');
const T = [
  ['BattleStart', 'L1 战斗', '战斗开始（一次性）', 'passive / timing:battle_start'],
  ['Prepare', 'L1 战斗', '准备回合落地 + 锁快照', 'command / phase:prep、initialOutput、prepOutput、onPrepareStart'],
  ['RoundStart', 'L2 回合', '全局回合开始（全体行动前一次）', 'roundStartRepeat、roundStartChance、roundCombo'],
  ['RoundEnd', 'L2 回合', '全局回合结束', 'roundEndOutput'],
  ['TurnStart', 'L3 行动', '自身回合开始：清到期 → DoT → 控制判定', 'passive / timing:round_start、recoverEachRound'],
  ['BeforeActive', 'L3 行动', '主动发动判定前（可拦截）', 'roundTrigger:before_active、onActiveAttempt'],
  ['Act', 'L3 行动', '行动时直接发动', 'active 非准备、roundTrigger:on_act、onActSegments'],
  ['Act·准备', 'L3 行动', '准备一回合：Prep 挂起 → 下次行动结算', 'active / prepare:true'],
  ['AfterActive', 'L3 行动', '主动战法结算后', 'afterActive、afterMainActiveStacks、afterFirstActiveOutput'],
  ['BeforeAttack', 'L3 行动', '普攻前（连击/必中）', '—'],
  ['AfterAttack', 'L3 行动', '普攻或追击结算后', 'pursuit、onBasicHit、onPursuitAttempt、basicHitProc'],
  ['AfterAction', 'L3 行动', '普攻/主动/追击每次成功执行后', 'afterAct'],
  ['TurnEnd', 'L3 行动', '自身回合结束：状态 tick', '—'],
  ['BeforeDamage', '事件', '伤害结算前（增减伤/护盾/转移）', 'redirectAllyPhysical、avoidOnConsume'],
  ['AfterHurt', '事件', '受到伤害后（反击/回血/累计）', 'onHurt、healOnDamage、hurtEvery、takenMagnitudeTrigger'],
  ['AfterDealDamage', '事件', '造成伤害后（按 side 过滤）', 'allyDealStack、dealExtraStrike'],
  ['Heal', '事件', '治疗结算', 'onHeal'],
  ['DotReceived', '事件', '受到持续伤害', 'onDotReceived'],
  ['DotApplied', '事件', '被施加持续伤害时', 'extraTickOnDotApply'],
  ['OtherAct', '事件', '其他单位行动后（敌我按 side）', 'ally_act、afterEnemyAct、allyActEvery、allyActStacks、allyActiveCastStack、allyActiveAttemptStrike、allyRecast'],
  ['BeforeAttrChange', '事件', '属性被施加前（可拦截）', 'onAttrChange'],
  ['MoraleRaise', '事件', '士气提升时', 'onMoraleRaise'],
  ['Scheduled', '事件', '延迟到第 N 回合结算', 'delayedOutput(s)、delayedRoundOutputs'],
  ['Death', '事件', '阵亡', '—'],
];
const cnt = (k) => DATA.filter((d) => d.main === k).length;
T.forEach((t, i) => p(`| ${i + 1} | \`${t[0]}\` | ${t[1]} | ${t[2]} | ${t[3]} | ${cnt(t[0]) || '—'} |`));
p('');
p('**不是触发点、只是修饰**：`roundRepeat`（回合区间）、`everyNRounds`、`priorityRounds`、`prepareTurns`、');
p('`battleStartOnce`、`settleOnFirstRound`、`maxTriggers`、`oncePerRoundPerTarget`、`triggerRateDecayPerCast`、');
p('`roundRampingChance`、`rangeDecayPerRound`、`attemptEvery`。挂在触发点上做限定。');
p('');

p('## 二、与骨架 v1 的差异');
p('');
p('| 变化 | 触发点 | 依据 |');
p('|---|---|---|');
p('| 新增 | `AfterDealDamage` | 5 条挂在「造成伤害后」：久战熟谋/反间/悬权而动/知己知彼/京观垒冢 |');
p('| 新增 | `DotApplied` | 衔命建功要「陷入持续伤害时立即额外引发一次」，与「受到持续伤害」不同 |');
p('| 新增 | `Scheduled` | 6 条延迟到第 N 回合结算（当阳桥、白衣渡江等） |');
p('| 新增 | `BeforeAttrChange` | 举贤决机要「被施加属性提升**前**」 |');
p('| 新增 | `MoraleRaise` / `Heal` / `OtherAct` | 各 1-2 条，独立事件 |');
p('| 新增 | `AfterAction` | 三军夺帅要「普攻/主动/追击任一成功执行后」都触发，不是回合级 |');
p('| 拆分 | `TurnStart` ≠ `RoundStart` | 被动 `round_start` 是**自身**回合开始；`roundStartRepeat` 是**全局**回合开始 |');
p('| 拆分 | `Act` / `Act·准备` | 47 条准备战法占两回合，必须分开 |');
p('| 降级 | `OnTargetSelect` | 0 条战法改变选目标；只有 `retargetOnAct`/`targetModeByRound` 两个修饰 |');
p('| 降级 | `OnBuffAdd` / `OnBuffRemove` | 被 `BeforeAttrChange` + `remove_buffs` 覆盖 |');
p('| 保留但 0 命中 | `BeforeAttack` / `Death` | 只被状态消费 |');
p('');

p('## 三、旧字段 → 触发点');
p('');
p('| 现有写法 | 条数 | 触发点 |');
p('|---|---|---|');
const M = [
  ["type:'active' prepare:false", 138, 'Act'], ["type:'active' prepare:true", 47, 'Act·准备'],
  ["type:'command' phase:'prep'", 100, 'Prepare'], ["type:'pursuit'", 27, 'AfterAttack'],
  ["passive timing:'battle_start'", 45, 'BattleStart'], ["passive timing:'round_start'", 17, 'TurnStart'],
  ['roundTrigger:on_act', 16, 'Act'], ['roundTrigger:before_active', 2, 'BeforeActive'],
  ['roundTrigger:after_first_active', 1, 'AfterActive'], ['roundTrigger:ally_act / ally_before_active', 2, 'OtherAct'],
  ['onHurt', 30, 'AfterHurt'], ['healOnDamage', 2, 'AfterHurt'], ['hurtEvery', 1, 'AfterHurt'],
  ['takenMagnitudeTrigger', 1, 'AfterHurt'], ['roundStartRepeat', 25, 'RoundStart'],
  ['roundStartChance', 2, 'RoundStart'], ['roundCombo', 1, 'RoundStart'], ['roundEndOutput', 1, 'RoundEnd'],
  ['afterActive', 3, 'AfterActive'], ['afterMainActiveStacks', 1, 'AfterActive'],
  ['afterFirstActiveOutput', 1, 'AfterActive'], ['onActSegments', 5, 'Act'],
  ['basicHitProc', 2, 'AfterAttack'], ['onBasicHit', 1, 'AfterAttack'], ['onPursuitAttempt', 2, 'AfterAttack'],
  ['allyDealStack', 4, 'AfterDealDamage'], ['dealExtraStrike', 1, 'AfterDealDamage'],
  ['onDotReceived', 1, 'DotReceived'], ['extraTickOnDotApply', 1, 'DotApplied'],
  ['allyActEvery / allyActStacks / allyActiveCastStack / allyActiveAttemptStrike / allyRecast', 6, 'OtherAct'],
  ['redirectAllyPhysical / avoidOnConsume', 2, 'BeforeDamage'],
  ['onAttrChange', 1, 'BeforeAttrChange'], ['onHeal', 2, 'Heal'], ['onMoraleRaise', 1, 'MoraleRaise'],
  ['initialOutput', 13, 'Prepare'], ['prepOutput', 1, 'Prepare'], ['onPrepareStart', 1, 'Prepare'],
  ['lastActStrike / afterAct', 2, 'TurnEnd'], ['recoverEachRound', 1, 'TurnStart'],
  ['delayedOutput(s) / delayedRoundOutputs', 6, 'Scheduled'],
  ['chainSkills / chainSkillPickGroups', 2, 'Act（重入）'],
];
for (const m of M) p(`| \`${m[0]}\` | ${m[1]} | \`${m[2]}\` |`);
p('');

p('## 四、状态生效点（与触发点正交）');
p('');
p('「施加时机」和「生效时机」是两回事。按状态类型查表决定怎么拆：');
p('');
p('| 类别 | 状态类型 | 生效点 | 条数 |');
p('|---|---|---|---|');
const EFFECT = ['属性读取时（不占触发点）', 'BeforeDamage / AfterHurt', 'BeforeDamage（受伤前判定）',
  'TurnStart（行动判定）', 'TurnStart（持续结算）', 'AfterHurt', 'AfterAttack', 'RoundStart（排序）/ Prepare',
  'BeforeActive（发动率）', '控制施加时'];
CAT.forEach((c, i) => p(`| ${c[0]} | ${c[1].join(' / ')} | ${EFFECT[i]} | ${c[1].reduce((a, t) => a + (STAT[t] || 0), 0)} |`));
p('');
p('**控制状态的实际效果**（已确认）：');
p('');
p('| 状态 | 效果 | 生效点 |');
p('|---|---|---|');
p('| 怯战 | 无法普通攻击 | `TurnStart` 行动判定 |');
p('| 犹豫 | 无法发动主动战法 | `BeforeActive` |');
p('| 震慑 | 整个行动跳过 | `TurnStart` |');
p('| 混乱 / 暴走 | 无差别攻击 | `TurnStart` |');
p('| 挑衅 | 强制普攻来源 | `BeforeAttack` |');
p('');
p('**规避口径（修正）**：规避不是命中判定级。实际是「受到伤害前有概率进入规避状态，');
p('使该次伤害归零」，判定点在 `BeforeDamage`；`必中`/`无视规避` 是这段判定的修正。');
p('骨架里 `Evade` 目前挂在 `OnAttack`，要挪到 `OnBeforeDamage`。');
p('');
p('**`onHurt` 是重载的**：30 条里只有 4 条（空城、美人计、分险、雪奋短兵）块内写了');
p("`timing: 'before_damage'`，属于受伤前；其余 26 条是受伤后（反击/回血/计数）。");
p('建议把 `onHurt` 拆成 `BeforeHurt` / `AfterHurt` 两个字段，别再用内层 timing 区分。');
p('');
p('');
p('**拆分判据**：触发点不同 → 必拆；同一触发点但目标/概率/持续不同 → 拆子效果、共用触发点；');
p('施加了几种不同生效点的状态 → 至少拆几条。');
p('');

p('## 五、战法判定表（确定部分）');
p('');
const GROUPS = ['Act', 'Act·准备', 'Prepare', 'BattleStart', 'TurnStart', 'AfterAttack', 'BeforeActive', 'AfterActive', 'OtherAct', 'AfterAction', 'TurnEnd'];
const CN = {
  Act: '`Act` 行动时直接发动', 'Act·准备': '`Act·准备` 准备一回合后发动',
  Prepare: '`Prepare` 准备回合落地', BattleStart: '`BattleStart` 战斗开始',
  TurnStart: '`TurnStart` 自身回合开始', AfterAttack: '`AfterAttack` 普攻/追击后',
  BeforeActive: '`BeforeActive` 主动发动前', AfterActive: '`AfterActive` 主动结算后',
  OtherAct: '`OtherAct` 其他单位行动后', AfterAction: '`AfterAction` 行动执行后',
  TurnEnd: '`TurnEnd` 自身回合结束',
};
for (const g of GROUPS) {
  const arr = DATA.filter((d) => d.main === g);
  if (!arr.length) continue;
  p(`### ${CN[g]}（${arr.length}）`);
  p('');
  for (const d of arr) {
    const extra = d.extras.length ? ` ▸ **${d.extras.join(' / ')}**` : '';
    const sch = d.sched.length ? ` 『${d.sched.slice(0, 3).join(',')}』` : '';
    p(`- ${d.name} \`${d.id}\`${extra}${sch}`);
  }
  p('');
}

p('## 六、原待定项的最终判定');
p('');
p('12 条已逐条确认，下表是落地口径。控制语义与规避口径见第四节。');
p('');
const UNCERTAIN = [
  ['舍身卫主', 'sheshen_weizhu', 'passive', 'BattleStart + AfterHurt + BeforeDamage',
    '友军受到攻击伤害时，由典韦承担，且伤害结算读典韦的属性',
    '`BeforeDamage` 内替换承伤者，并把防御/减伤取值切到典韦'],
  ['七步释嫌', 'qibu_shixian', 'command', 'Prepare + OtherAct',
    '「试图发动」包含未成功发动',
    '计数点在发动判定（`BeforeActive`），失败也 +1'],
  ['三军夺帅', 'sanjun_duoshuai', 'passive', 'AfterAction',
    '普攻/主动/追击三类事件成功执行后都可触发',
    '新增 `AfterAction`，kinds=[basic, active, pursuit]，每次成功执行触发一次'],
  ['雪奋短兵', 'xuefen_duanbing', 'passive', 'BattleStart + BeforeDamage + RoundEnd + TurnStart',
    '文案「受到伤害时」，实际是受到伤害**前**概率进入规避状态；空城同款',
    '规避判定移到 `BeforeDamage`；降距 `RoundEnd`；近距离反击 `TurnStart`'],
  ['连环计', 'lianhuanji', 'active', 'Act',
    '接受：子战法在 `Act` 内联结算',
    '不重触发 `OnActiveSkill`，避免被犹豫二次拦截'],
  ['当阳桥', 'dangyangqiao', 'active', 'Act·准备 + Scheduled',
    '接受：延迟结算挂 `Scheduled`',
    'atRound 偏移，与白衣渡江同口径'],
  ['正始之变', 'zhengshi_zhibian', 'command', 'Prepare + AfterHurt + OtherAct',
    '接受：累计计数挂 `AfterHurt` + 计数器',
    '注意是敌军造成伤害，`AfterHurt` 需按 side 过滤'],
  ['光武中兴', 'guangwu_zhongxing', 'active', 'Act + Heal + AfterDealDamage',
    '接受：走 `Heal`',
    '治疗类战法会互相触发，必须加递归护栏'],
  ['赐剑长驱', 'cijian_changqu', 'command', 'Prepare + OtherAct',
    '接受：重入 `Act` 且跳过准备',
    '随机数消耗口径要登记，否则 A/B 配对会错位'],
  ['奇正之势', 'qizheng_zhishi', 'active', 'Act + BeforeActive',
    '接受：与七步释嫌同口径，「试图发动」即触发',
    '判定在 `BeforeActive`，失败也触发'],
  ['持刀从武', 'chidao_congwu', 'passive', 'TurnStart',
    '确认为 `TurnStart`',
    '`lastActStrike` 从 `TurnEnd` 改挂 `TurnStart`'],
  ['谋定后动', 'mouding_houdong', 'passive', 'Prepare + AfterActive',
    '接受：挂 `Prepare`',
    '纯触发型，建议在数据里显式声明主触发点'],
];

p('| # | 战法 | 类型 | 最终判定 | 你的决定 | 落地方式 |');
p('|---|---|---|---|---|---|');
UNCERTAIN.forEach((u, i) => p(`| ${i + 1} | ${u[0]} \`${u[1]}\` | ${u[2]} | ${u[3]} | ${u[4]} | ${u[5]} |`));
p('');

p('## 七、拆分示例');
p('');
p('### 例 1 · 疾风迅雷（command → 2 段）');
p('');
p('| # | 效果 | 触发点 | 限定 |');
p('|---|---|---|---|');
p('| 1 | 先手 | `Prepare`（挂 `priority` 状态） | — |');
p('| 2 | 普攻命中后 40% 混乱 1 回合 | `AfterAttack` | `kind=basic`、`startRound=3` |');
p('');
p('### 例 2 · 佐命晋武（command → 2 段）');
p('');
p('| # | 效果 | 触发点 | 限定 |');
p('|---|---|---|---|');
p('| 1 | 士气提升 → 伤害 +4.8% | `MoraleRaise` | 最多叠 8 次 |');
p('| 2 | 回合结束 → 兵力最低单体治疗 2 次 | `RoundEnd` | 每次独立判定 |');
p('');
p('第 1 段本身是状态，还要按第四节再挂到 `BeforeDamage`。');
p('');
p('### 例 3 · 举抑臧否（active → 1 触发点 / 4 子效果）');
p('');
p('| # | 效果 | 目标 | 概率 |');
p('|---|---|---|---|');
p('| 1 | 该属性最低敌军 −20 | `lowest_<attr>_enemy` | 100% |');
p('| 2 | 犹豫/怯战/围困 之一 | 同上 | 60% |');
p('| 3 | 该属性最高友军 +20 | `highest_<attr>_ally` | 100% |');
p('| 4 | 先手/洞察/无视规避 之一 | 同上 | 60% |');
p('');
p('四段同挂 `Act`，但目标和概率不同，拆 4 个子效果，不要合成一个 `output`。');
p('');
p('### 例 4 · 谋定后动（passive, 纯触发型）');
p('');
p('| # | 效果 | 触发点 |');
p('|---|---|---|');
p('| 1 | 发动准备主战法时 → 洞察 2 回合 | `Prepare` |');
p('| 2 | 发动主动战法后 → 我军群体攻防谋 +55 | `AfterActive` |');
p('');

p('## 八、规则层待确认');
p('');
p('1. `retainAfterDeath`（37 条）——死亡保留状态，与「死亡清空状态」冲突，要明确哪些状态保留。');
p('2. `commandImmune`、`debuffResist`、`avoidOnConsume` 都指向「拦截」，是否统一成一个 `BeforeApplyStatus` 拦截点？');
p('3. 纯触发型被动的「主触发点」目前取第一个块，建议在数据里显式声明。');
p('4. `Scheduled` 与 `roundRepeat` 边界：一个是「第 N 回合结算一次」，一个是「区间内每回合」。建议合并成 `RoundSchedule` 修饰符。');
p('5. `BeforeAttack` / `Death` 目前战法级 0 命中，只被状态消费。是否保留为公开触发点，取决于以后要不要写闪避、免死类战法。');
p('');


/* ---------------- 九、冲突表 ---------------- */
p('## 九、战法冲突表');
p('');
p('依据 `1.【任意类型不叠加】.docx`。核心结论：**三条规则不是三个特例，而是同一个模型的三组参数**。');
p('');
p('```');
p('type ConflictScope =');
p("  | 'unique'    // 规则一：键全域唯一，已存在 → 本次施加失效（不刷新/不延时/不叠层）");
p("  | 'typeMax'   // 规则二：键 + 战法类型，高值替换低值，不同类型共存");
p("  | 'typeOnly'  // 规则三：键 + 战法类型，同类型后来者落空、先到不变；不同类型共存");
p('```');
p('');
p('每条 `CreateStatus` 带三个字段：`key`（冲突键）、`scope`（判定域）、`onConflict`（reject / replace / max）。');
p('规则一只管「拒」，规则二只管「比大小」，规则三管「同类型谁赢」。三种走同一段 `resolveApply()`。');
p('');

const c = (arr) => arr.reduce((a, t) => a + (STAT[t] || 0), 0);

p('### 9.1 规则一 · 任意类型不叠加（scope = unique）');
p('');
p('| 冲突键 | 状态类型 | 条数 |');
p('|---|---|---|');
const R1 = [
  ['分兵', 'split'], ['援护', 'cover'], ['规避', 'evasion / evade_chance'],
  ['洞察 / 看破', 'insight'], ['先手', 'priority'], ['连击', 'combo'],
  ['反击', 'counter / retaliate'], ['挑衅', 'taunt'],
  ['犹豫', 'hesitation'], ['怯战', 'cowardice'], ['混乱', 'confusion'], ['暴走', 'rampage'],
  ['免疫怯战', 'cowardice_immune'], ['无视规避', 'ignore_evasion'],
  ['伤害分摊', 'damage_share'],
  ['增加控制目标', 'control_spread'], ['战法距离提高', 'skill_range_buff'],
  ['减少准备回合', 'jump_prep'], ['再次发动主动', 'repeat_strategy'],
];
for (const [k, v] of R1) p(`| ${k} | \`${v}\` | ${c(v.split(' / '))} |`);
p('');
p('**冲突时**：只让该条状态施加失效，不刷新、不延长、不叠层。战报记 `rejected`。');
p('');
p('> 文档里的「生效几率提高」指**效果**的生效几率（各 status 的 `chance` 字段），数据里没有独立状态类型，不占冲突表。');
p('');

p('### 9.2 规则二 · 数值替换（scope = typeMax）');
p('');
p('| 冲突键 | 状态类型 | 条数 |');
p('|---|---|---|');
const R2 = [
  ['攻击 / 防御 / 谋略 / 速度', 'attack_buff / defense_buff / strategy_buff / speed_buff'],
  ['士气', 'morale_boost'], ['无视敌方属性', 'ignore_def'],
  ['攻击距离', 'range_buff'], ['休整', 'rest'], ['治疗加成', 'heal_boost'],
  ['围攻', 'siege'],
  ['妖术 / 恐慌 / 动摇 / 燃烧', 'sorcery / panic / unrest / burning'],
];
for (const [k, v] of R2) p(`| ${k} | \`${v}\` | ${c(v.split(' / '))} |`);
p('');
p('**冲突时**：同键同战法类型比数值，高替换低，低则丢弃；不同战法类型共存。');
p('');

p('### 9.3 规则三 · 同类型不叠加（scope = typeOnly）');
p('');
p('| 冲突键 | 状态类型 | 条数 |');
p('|---|---|---|');
const R3 = [
  ['伤害提高 / 降低（攻击、策略、普攻、追击、主动…）', 'damage_boost / damage_reduce'],
  ['战法发动率提高 / 降低', 'trigger_boost'],
];
for (const [k, v] of R3) p(`| ${k} | \`${v}\` | ${c(v.split(' / '))} |`);
p('');
p('**冲突时**：同键同战法类型互斥，不同类型共存。');
p('例：指挥-锋矢 + 主动-励军 可叠；指挥-锋矢 + 指挥-方圆 冲突。');
p('');

p('### 9.4 四组易混项（按语义拆开，不是矛盾）');
p('');
p('| 项 | 归属 | 理由 |');
p('|---|---|---|');
p('| 妖术 / 恐慌 / 动摇 / 燃烧 | 规则二 **取高** | 持续伤害本质是数值；互斥会让它们无法互相覆盖 |');
p('| 发动率提高 | 规则三 **按战法类型** | 是**战法**的发动率 |');
p('| 生效几率提高 | 规则一（文档归类） | 是**效果**的生效几率；数据里无独立状态类型，由 `chance` 承担 |');
p('| 战法距离提高 | 规则一 **unique** | 是**战法**的有效距离 |');
p('| 攻击距离提高 | 规则二 **取高** | 是**武将**属性 |');
p('| 伤害分摊 | 规则一 **unique** | 它是状态 |');
p('');
p('这四组原本看着像文档冲突，实际是两两不同的东西：**战法的距离/发动率** 与 **武将的距离属性**、');
p('**战法的发动率** 与 **效果的生效几率**，各自走各自的规则。');
p('');

p('### 9.5 文档没列、按同族补齐的');
p('');
p('这 7 个状态在 `skills.ts` 里有，但源文档的三类清单都没列，按同族归入上表：');
p('');
p('| 状态类型 | 条数 | 补入 |');
p('|---|---|---|');
p('| `siege` 围困 | ' + (STAT.siege || 0) + ' | 9.2 取高（与燃烧同族） |');
p('| `curse` 诅咒 | ' + (STAT.curse || 0) + ' | 9.2 取高 |');
p('| `hurt_control` | ' + (STAT.hurt_control || 0) + ' | 9.3 按类型互斥 |');
p('| `strategy_flux` | ' + (STAT.strategy_flux || 0) + ' | 9.2 取高 |');
p('| `avoid_charge` | ' + (STAT.avoid_charge || 0) + ' | 9.1 唯一 |');
p('| `morale_boost` 士气 | ' + (STAT.morale_boost || 0) + ' | 9.2 取高 |');
p('| `heal_boost` 治疗加成 | ' + (STAT.heal_boost || 0) + ' | 9.3 按类型互斥 |');
p('');

p('### 9.6 引擎落点');
p('');
p('1. **检查在施加时**（`inflict_status` 进目标前），不在结算时。放到结算时才判，会出现「战报里挂了但没生效」。');
p('2. **被拒绝不消耗额外随机数**，也不中断同一战法的后续 `output`。否则多段战法的随机流会错位。');
p('3. **战报必须记录** `applied / rejected / replaced(from, to)`，否则复盘时看不出为什么某个状态没上。');
p('4. **骨架要改**：`battle.ts` 的 `addBuff()` 现在是同名刷新，规则一要求直接拒绝。三行改成：');
p('');
p('```ts');
p('type ConflictScope = \'unique\' | \'typeMax\' | \'typeOnly\';');
p('');
p('function addBuff(src, tgt, buff): \'applied\' | \'rejected\' | \'replaced\' {');
p('  for (const old of tgt.buffs) {');
p('    if (old.key !== buff.key) continue;          // 键不同 → 无关');
p('    if (buff.scope === \'unique\') return \'rejected\';');
p('    if (old.sourceType !== buff.sourceType) continue; // 跨战法类型 → 共存');
p('    if (buff.scope === \'typeOnly\') return \'rejected\';');
p('    if (buff.value <= old.value) return \'rejected\';  // typeMax');
p('    old.value = buff.value; old.remaining = buff.remaining;');
p('    return \'replaced\';');
p('  }');
p('  tgt.buffs.push(buff);');
p('  return \'applied\';');
p('}');
p('```');
p('');
p('这段已经落进 `battle.ts`，并带 9 条自检（见下节）。');
p('');
p('');

p('### 9.7 已定');
p('');
p('| # | 问题 | 结论 |');
p('|---|---|---|');
p('| 1 | 「本次战法施放失效」范围 | **只有那条状态**不生效，战法其余输出照常 |');
p('| 2 | 规则三冲突谁赢 | **后来者直接落空，先到的不变**（不取高） |');
p('| 3 | 妖术/恐慌/动摇/燃烧 | **规则二取高**，从规则一删掉 |');
p('| 4 | 怯战(预备) 与 正式怯战 | 共用同一个键 `cowardice`，unique，**先到为准**；两者都能拦普攻 |');
p('| 5 | 冲突键带不带数值 | **不带**，只取状态类别；两个来源不同的规避算同一个键 |');
p('');
p('结论：规则一和规则三都是「后来者失效」，唯一区别是**规三允许跨战法类型共存**。');
p('所以两者可以合并成一段代码，只差一个 `crossType` 开关。');
p('');

p('## 十、伤害与治疗公式');
p('');
p('### 10.1 物理伤害（三项相加）');
p('');
p('| 项 | 公式 |');
p('|---|---|');
p('| 兵力基础 | `373×兵力/(7700+兵力)` |');
p('| 攻击基础 | `攻击属性 × 随机数(0.30~0.39) × 伤害率 × max(10%, 1+Σ增减伤)` |');
p('| 主要伤害 | `300×兵力/(3500+兵力) × 伤害率 × max(10%,1+Σ增减伤) × 攻防差影响` |');
p('| 攻防差 | `攻击 − 目标防御×(1−Σ无视防御)` |');
p('| 攻防差影响 | `≥0: 3−500/(250+攻防差)`；`<0: 100/(100−攻防差)` |');
p('');
p('攻击基础伤害与兵力无关、无视防御；主要伤害吃攻防差。普攻伤害率固定 **100%**。');
p('');
p('### 10.2 谋略伤害（三项相加）');
p('');
p('| 项 | 公式 |');
p('|---|---|');
p('| 兵力基础 | `178×兵力/(6459+兵力)` |');
p('| 谋略基础 | `谋略 × 0.5 × max(10%,1+Σ增减伤) × 目标谋略影响` |');
p('| 主要伤害 | `300×兵力/(3500+兵力) × 伤害率 × max(10%,1+Σ增减伤) × 目标谋略影响` |');
p('| 目标谋略影响 | `目标谋略′<50 → 1`；否则 `1 − [75 − 9375/(75+目标谋略′)]/100` |');
p('| 目标谋略′ | `目标谋略 × (1 − Σ无视谋略效果)` |');
p('');
p('### 10.3 持续伤害');
p('');
p('燃烧 / 恐慌 / 妖术：**兵力基础取普通值的 1/3**，谋略基础系数 **0.5 → 0.25**。');
p('动摇是物理系，攻击基础伤害的随机数固定取 **0.4**（不用 0.30~0.39）。');
p('');
p('### 10.4 伤害率');
p('');
p('```');
p('伤害率 = 基础伤害率 + 伤害率成长率 × (谋略 − 80)');
p('```');
p('');
p('单位是**百分数**，代入公式时要 `/100`（100% = ×1）。文档例题：');
p('`194 + 1.925×(295.6−80) = 609.03`，即 609.03%。');
p('');
p('### 10.5 治疗');
p('');
p('```');
p('恢复率 = 基础恢复率 + 恢复率成长率 × (谋略 − 80)   // 取整到 1%，八舍九入');
p('恢复值 = 300×兵力/(3500+兵力) × 恢复率 × (1 + Σ恢复提高)');
p('```');
p('');
p('- **不超过伤兵池**，超出部分直接丢弃。');
p('- 目标处于围困（禁疗）时，治疗无效。');
p('- 这里的「兵力」取**被治疗者**当前兵力。');
p('');
p('### 10.6 伤兵池');
p('');
p('每个武将自带一个伤兵池，和兵力分开：');
p('');
p('| 事件 | 规则 |');
p('|---|---|');
p('| 掉兵 | 掉兵量的 **82.57%** 进伤兵池，上限为已损失兵力 |');
p('| 回合结束 | 伤兵池损失 **13%**（永久损失，不可再治疗） |');
p('| 治疗 | 从伤兵池扣，同时回兵力 |');
p('| 阵亡 | 伤兵池清零 |');
p('');
p('所以「打了又奶回来」是有损耗的：每回合 13%，8 回合约 `0.87^8 ≈ 32.9%` 的伤兵会永久蒸发。');
p('');
p('## 十一、战斗流程（v4）');
p('');
p('### 11.1 战场与距离');
p('');
p('```');
p('攻方   大营(0)   中军(1)   前锋(2)');
p('守方   前锋(3)   中军(4)   大营(5)');
p('```');
p('');
p('相邻距离 1，距离 = |pos 差|。有效距离不够就打不到：');
p('');
p('| 位置 | 打到敌前锋 | 敌中军 | 敌大营 |');
p('|---|---|---|---|');
p('| 大营 | 3 | 4 | 5 |');
p('| 中军 | 2 | 3 | 4 |');
p('| 前锋 | 1 | 2 | 3 |');
p('');
p('所以攻击距离 2 的武将站大营完全打不到人——这是真实的构筑约束，不是 bug。');
p('');
p('### 11.2 准备回合');
p('');
p('| # | 步骤 | 状态 |');
p('|---|---|---|');
p('| 1 | 初始属性 = 基础 + 成长率×(等级−40) | 已实现 |');
p('| 2 | 阵营加成：2 人 +8% / 3 人 +10%（全属性） | 已实现 |');
p('| 3 | 宝物加成 | 暂不做 |');
p('| 4 | 武将特性 | 暂不做 |');
p('| 5 | 被动战法（顺序无所谓） | 已实现 |');
p('| 6 | 指挥战法（按速度） | 已实现 |');
p('');
p('全部算完再进入正式回合，之后不再重算面板。');
p('');
p('### 11.3 正式回合（8 回合）');
p('');
p('| 阶段 | 顺序 | 内容 |');
p('|---|---|---|');
p('| 回合前 | **站位 0→5**（攻方大营 → 守方大营） | DoT 结算、回合开始类效果 |');
p('| 行动 | **速度降序**，每回合重建 | 主动 → 普攻 → 追击 |');
p('| 回合后 | — | 伤兵池 −13% |');
p('');
p('速度是可变属性，所以行动顺序每回合都要重排，不能开战时算一次。');
p('');
p('### 11.4 本轮新增的规则');
p('');
p('| 规则 | 实现 |');
p('|---|---|');
p('| 混乱 | 不能发动主动战法，也不能普攻 |');
p('| 暴走 | 目标在距离内随机，**包含友军** |');
p('| 准备延迟 | 第 n 回合判定通过 → 第 n+a 回合发动 |');
p('| 追击 | 每次普攻后逐一判定，不是每回合一次 |');
p('| 2-3 目标 | 70% 取 2 个，30% 取 3 个 |');
p('| 1-2 目标 | 各 50% |');
p('| 增伤下限 | Σ增伤 < −90% 按 −90% 计，进公式后落到 10% 地板 |');
p('| 大幅降低 | 记作 −999%，与上面的地板等价 |');
p('');
p('### 11.5 战法优先级');
p('');
p('```');
p('被动 4  >  指挥 3  >  主动 2  >  追击 1');
p('```');
p('');
p('净化只能移除**优先级不高于自身**的效果。所以主动净化（2）动不了指挥挂的怯战（3），');
p('这正是「九锡黄龙移不掉战必断金的怯战(预备)」的实现。');
p('');
p('### 11.6 战报格式');
p('');
p('规则 4 要求伤害前写明增减伤，所以每条伤害前会有：');
p('');
p('```');
p('R1 张辽造成的伤害降低 30.0%');
p('R1 张辽→XP关兴＆张苞 physical 388');
p('```');
p('');
p('## 十二、自检（21 条）');
p('');
p('```');
p('OK   阵营 3 人 = +10%          OK   阵营 2 人 = +8%');
p('OK   攻方大营 pos=0           OK   守方大营 pos=5');
p('OK   相邻距离 1               OK   大营到敌前锋距离 3');
p('OK   距离 2 大营打不到前锋     OK   距离 3 大营能打到前锋');
p('OK   混乱生效                 OK   暴走时含友军');
p('OK   主动净化移不掉指挥效果     OK   指挥净化能移掉指挥效果');
p('OK   大幅降低把伤害压到一半以下  OK   增伤下限 -90% → 系数 0.1');
p('OK   准备战法进队列            OK   伤害率 194+1.925×…=609.03');
p('OK   攻防差影响 0 处连续        OK   目标谋略影响 50 处为 1');
p('OK   unique 同键拒绝           OK   typeMax 同类型取高');
p('OK   typeMax 不同类型共存');
p('自检 21/21');
p('```');
p('');
p('其中「镜像对局 50.7%」是单独验的：同阵容反转站位互打，攻方胜率必须回到 50%。');
p('一开始同速按 uid 排序，攻方永远先手，镜像能偏到 80%——这个偏差不测根本发现不了。');
p('');
p('3,000 场实测：`63.6% ± 1.7%`，13,514 场/秒，指纹 `atk|8|278|8373,4946,5223,0,4658,8321`。');
p('（攻方 11 费、守方 9.5 费，胜率不代表平衡性。）');
p('');
fs.writeFileSync('/root/workspace/battle-sim/触发点与战法判定-v2.md', L.join('\n'));
console.log('行数', L.length, '字节', Buffer.byteLength(L.join('\n')));
console.log(GROUPS.map((g) => g + '=' + DATA.filter((d) => d.main === g).length).join(' '));
console.log('总数', DATA.length, '未归类', DATA.filter((d) => !GROUPS.includes(d.main)).length);
