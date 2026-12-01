// 从大神 CDN 拉取率土之滨武将卡图
// 用法: node 工具/fetch-card-icons.mjs [--force]
// 来源: https://g0.gph.netease.com/ngsocial/community/stzb/cn/icon/card_icon_{id}.png?gameid=g10
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const CSV = path.join(ROOT, '数据/卡图标ID对照.csv')
const OUT = path.join(ROOT, '素材源/卡图标')
const REPORT = path.join(ROOT, '数据/卡图标下载报告.json')
const CDN = (id) => `https://g0.gph.netease.com/ngsocial/community/stzb/cn/icon/card_icon_${id}.png?gameid=g10`
const force = process.argv.includes('--force')
const CONCURRENCY = 6

const ids = [...new Set(
  fs.readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '').split('\n').slice(1)
    .map((l) => l.match(/card_icon_(\d{8})\.png/)?.[1])
    .filter(Boolean),
)]

const ok = [], skipped = [], failed = []

async function grab(id) {
  const file = path.join(OUT, `card_icon_${id}.png`)
  if (!force && fs.existsSync(file) && fs.statSync(file).size > 1024) { skipped.push(id); return }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(CDN(id))
      if (!r.ok) { if (r.status === 404) { failed.push([id, 404]); return } throw new Error('HTTP ' + r.status) }
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.subarray(1, 4).toString() !== 'PNG') throw new Error('not png')
      fs.writeFileSync(file, buf)
      ok.push(id)
      return
    } catch (e) {
      if (attempt === 2) { failed.push([id, String(e.message)]); return }
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
    }
  }
}

fs.mkdirSync(OUT, { recursive: true })
const queue = [...ids]
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  for (;;) { const id = queue.shift(); if (!id) return; await grab(id) }
}))

const total = fs.readdirSync(OUT).filter((f) => /^card_icon_\d{8}\.png$/.test(f)).length
const report = { 时间: new Date().toISOString(), 清单数: ids.length, 新下载: ok.length, 已存在跳过: skipped.length, 失败: failed.length, 目录现有总数: total, 失败明细: failed }
fs.writeFileSync(REPORT, JSON.stringify(report, null, 2))
console.log(`清单 ${ids.length} · 新下载 ${ok.length} · 跳过 ${skipped.length} · 失败 ${failed.length} · 目录现有 ${total}`)
if (failed.length) console.log('失败样例:', failed.slice(0, 5))
