import { DEFAULT_OURS, DEFAULT_FOES } from '../src/data'
import { simulate } from '../src/engine'

const N = Number(process.argv[2] ?? 500)
const r = await simulate(DEFAULT_OURS, DEFAULT_FOES, N)
console.log('场次', r.n, '胜率', (r.winRate * 100).toFixed(1) + '%', '±' + (r.ci * 100).toFixed(1), '耗时', r.ms.toFixed(0) + 'ms')
console.log('战报前 12 行:')
for (const l of r.log.slice(0, 12)) console.log('  ' + l)
