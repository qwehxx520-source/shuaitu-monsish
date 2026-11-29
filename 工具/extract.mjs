import fs from 'node:fs';

const src = fs.readFileSync('/root/workspace/battle-sim/skills.ts', 'utf8');

// 找到注册表起点
const anchor = src.indexOf('export const SKILL_REGISTRY');
const open = src.indexOf('{', anchor);

// 逐字符扫描，处理字符串与注释，切出顶层条目
const entries = [];
let i = open + 1;
let depth = 1;
let entryStart = -1;
let entryKey = null;
let lastComment = null;
let commentBuf = null;

function skipString(j) {
  const q = src[j];
  j++;
  while (j < src.length) {
    if (src[j] === '\\') { j += 2; continue; }
    if (src[j] === q) return j + 1;
    j++;
  }
  return j;
}

while (i < src.length) {
  const c = src[i];
  const c2 = src[i + 1];

  // 注释收集（只在 depth===1 且未在条目内时关心）
  if (c === '/' && c2 === '*') {
    const end = src.indexOf('*/', i + 2);
    commentBuf = src.slice(i + 2, end);
    i = end + 2;
    continue;
  }
  if (c === '/' && c2 === '/') {
    const end = src.indexOf('\n', i);
    commentBuf = src.slice(i + 2, end);
    i = end + 1;
    continue;
  }
  if (c === '"' || c === "'" || c === '`') { i = skipString(i); continue; }

  if (c === '{') {
    if (depth === 1 && entryStart === -1) {
      // 条目体开始：回看找 key
      const head = src.slice(Math.max(0, i - 200), i);
      const m = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*$/.exec(head);
      entryKey = m ? m[1] : null;
      entryStart = i;
      lastComment = commentBuf;
      commentBuf = null;
      depth++;
      i++;
      continue;
    }
    depth++; i++; continue;
  }
  if (c === '}') {
    depth--;
    if (depth === 1 && entryStart !== -1) {
      entries.push({ key: entryKey, body: src.slice(entryStart, i + 1), comment: lastComment || '' });
      entryStart = -1;
      i++;
      continue;
    }
    i++; continue;
  }
  i++;
}

function pick(body, re) {
  const m = re.exec(body);
  return m ? m[1] : null;
}

const out = entries.map(({ key, body, comment }) => {
  const shapes = [...body.matchAll(/kind:\s*'([a-z_]+)'/g)].map((m) => m[1]);
  const statuses = [...body.matchAll(/type:\s*'([a-z_]+)'/g)].map((m) => m[1]);
  const tags = pick(body, /tags:\s*\[([^\]]*)\]/);
  return {
    key,
    id: pick(body, /\bid:\s*'([^']*)'/),
    name: pick(body, /\bname:\s*'([^']*)'/),
    type: pick(body, /\btype:\s*'([^']*)'/),
    prepare: /\bprepare:\s*true/.test(body),
    phase: pick(body, /\bphase:\s*'([^']*)'/),
    timing: pick(body, /\btiming:\s*'([^']*)'/),
    roundTrigger: pick(body, /\broundTrigger:\s*'([^']*)'/),
    triggerRate: pick(body, /\btriggerRate:\s*([0-9.]+)/),
    targetMode: pick(body, /\btargetMode:\s*'([^']*)'/),
    targetSide: pick(body, /\btargetSide:\s*'([^']*)'/),
    tags: tags ? tags.replace(/['\s]/g, '').split(',').filter(Boolean) : [],
    shapes: [...new Set(shapes)],
    statuses: [...new Set(statuses)],
    flags: Object.fromEntries(
      [...body.matchAll(/^\s{4}(\w+):\s*(true|false|[0-9]+)\s*,?$/gm)].map((m) => [m[1], m[2]])
    ),
    comment: comment.trim().split('\n').map((s) => s.replace(/^\s*\*?\s?/, '')).join(' ').slice(0, 220),
  };
});

fs.writeFileSync('/root/workspace/battle-sim/skills.json', JSON.stringify(out, null, 1));
console.log('条目数', out.length);
const byType = {};
for (const s of out) byType[s.type] = (byType[s.type] || 0) + 1;
console.log('type 分布', byType);
const byPhase = {};
for (const s of out) { const k = s.phase || s.timing || '-'; byPhase[k] = (byPhase[k] || 0) + 1; }
console.log('phase/timing 分布', byPhase);
