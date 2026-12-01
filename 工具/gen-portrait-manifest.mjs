#!/usr/bin/env node
/**
 * 扫描高清立绘目录，生成 battle-ui/src/portrait-hi.ts
 * 用途：没有高清图的武将直接走旧图，避免每次请求都打一个 404（部分静态服务器会返回 HTML，浏览器先闪破图）
 *   node 工具/gen-portrait-manifest.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const dir = path.join(root, 'battle-ui/public/ui/portraits_hi')
const out = path.join(root, 'battle-ui/src/portrait-hi.ts')

const ids = fs.existsSync(dir)
  ? fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).map(f => f.replace(/\.jpg$/, '')).sort()
  : []

const body = `/** 自动生成，勿手改：有高清立绘的武将 id（node 工具/gen-portrait-manifest.mjs） */
export const HI_RES_PORTRAITS: ReadonlySet<string> = new Set([
${ids.map(id => `  '${id}',`).join('\n')}
])
`
fs.writeFileSync(out, body)
console.log(`portraits_hi: ${ids.length} 张 → ${path.relative(root, out)}`)
