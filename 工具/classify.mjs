import fs from 'node:fs';

const S = JSON.parse(fs.readFileSync('/root/workspace/battle-sim/skills.json', 'utf8'));
const src = fs.readFileSync('/root/workspace/battle-sim/skills.ts', 'utf8');

// —— 每个条目出现了哪些“附加效果块”（4 空格缩进的顶层字段）——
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
  onAttrChange: 'AttrChange',
  afterEnemyAct: 'AllyAct',
  onHeal: 'Heal',
  onPrepareStart: 'Prepare',
  onMoraleRaise: 'MoraleRaise',
  lastActStrike: 'TurnEnd',
  initialOutput: 'Prepare',
};

// 调度修饰（不是触发点，是“什么时候/多少次”的限定）
const SCHED = ['roundRepeat', 'delayedOutput', 'delayedOutputs', 'everyNRounds', 'priorityRounds', 'prepareTurns', 'settleOnFirstRound', 'battleStartOnce', 'actRounds', 'startRound', 'endRound', 'maxTriggers', 'repeatBonus', 'repeatStrategy'];

function blocksOf(body) {
  const names = new Set();
  for (const line of body.split('\n')) {
    const m = /^ {4}([A-Za-z_][A-Za-z0-9_]*):/.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

function mainTrigger(s) {
  if (s.type === 'pursuit') return 'AfterAttack';
  if (s.type === 'active') return s.prepare ? 'Prepare→Act' : 'Act';
  if (s.type === 'passive') {
    if (s.timing === 'battle_start') return 'BattleStart';
    if (s.timing === 'round_start') return 'RoundStart';
    if (s.timing === 'before_damage') return 'BeforeDamage';
    return 'BattleStart';
  }
  if (s.type === 'command') {
    if (s.phase === 'round') {
      return ({
        on_act: 'Act',
        before_active: 'BeforeActive',
        ally_before_active: 'AllyAct',
        ally_act: 'AllyAct',
        after_first_active: 'AfterActive',
      })[s.roundTrigger] ?? 'Act';
    }
    return 'Prepare';
  }
  return '?';
}

const rows = S.map((s) => {
  const blocks = blocksOf(s.body ?? '');
  const extras = new Set();
  const sched = new Set();
  // body 没存进 json，重新从源码按 id 定位一段
  const re = new RegExp('\\n  ' + s.key + ': \\{');
  const at = src.search(re);
  let body = '';
  if (at >= 0) {
    let d = 0, i = src.indexOf('{', at), j = i;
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
    body = src.slice(i, j);
  }
  for (const n of blocksOf(body)) {
    if (BLOCK[n]) extras.add(BLOCK[n]);
    if (SCHED.includes(n)) sched.add(n);
  }
  const main = mainTrigger(s);
  extras.delete(main);
  return {
    id: s.id, name: s.name, type: s.type, main,
    extras: [...extras],
    sched: [...sched],
    statuses: s.statuses,
    kinds: s.shapes,
    rate: s.triggerRate,
  };
});

const ORDER = ['BattleStart', 'Prepare', 'Prepare→Act', 'RoundStart', 'RoundEnd',
  'TurnStart', 'BeforeActive', 'Act', 'AfterActive', 'BeforeAttack', 'AfterAttack', 'TurnEnd',
  'BeforeDamage', 'AfterHurt', 'Heal', 'DotReceived', 'AllyAct', 'AttrChange', 'MoraleRaise', 'Death'];

const g = new Map(ORDER.map((k) => [k, []]));
for (const r of rows) {
  if (!g.has(r.main)) g.set(r.main, []);
  g.get(r.main).push(r);
}

let multi = 0;
for (const r of rows) if (r.extras.length) multi++;

fs.writeFileSync('/root/workspace/battle-sim/rows.json', JSON.stringify(rows, null, 1));
console.log('总数', rows.length, '| 有附加效果块', multi);
for (const [k, arr] of g) if (arr.length) console.log(String(arr.length).padStart(4), k);
const unknown = rows.filter((r) => r.main === '?');
console.log('未判定', unknown.length);
