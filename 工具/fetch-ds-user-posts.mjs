// 抓取网易大神某个用户的全部帖子
// 用法: node 工具/fetch-ds-user-posts.mjs 自由指挥官 [--max 2000]
// 接口: POST https://god.gameyw.netease.com/v1/app/user/userDetail   {uid}
//       POST https://god.gameyw.netease.com/v1/app/feed/page        {feedUid,count,maxTime}
//       POST https://inf.ds.163.com/v1/web/user/getUserInfoByNick   {nick}
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
const H = { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' }
const WEB = 'https://inf.ds.163.com'
const APP = 'https://god.gameyw.netease.com'

const nick = process.argv[2]
const maxIdx = process.argv.indexOf('--max')
const MAX = maxIdx > 0 ? Number(process.argv[maxIdx + 1]) : 5000
if (!nick) { console.log('用法: node 工具/fetch-ds-user-posts.mjs <昵称> [--max N]'); process.exit(1) }

const post = async (base, p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) })
  return r.json()
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const who = await post(WEB, '/v1/web/user/getUserInfoByNick', { nick })
const user = who?.result?.user
if (!user) { console.log('没找到用户:', JSON.stringify(who).slice(0, 200)); process.exit(1) }
console.log(`用户 ${user.nick} uid=${user.uid} 简介=${user.intro ?? ''}`)

const feeds = new Map()
let maxTime = null
let page = 0
for (;;) {
  const body = { feedUid: user.uid, count: 50 }
  if (maxTime != null) body.maxTime = maxTime
  const j = await post(APP, '/v1/app/feed/page', body)
  const list = j?.result?.feeds ?? []
  if (!list.length) break
  let added = 0
  for (const f of list) if (!feeds.has(f.id)) { feeds.set(f.id, f); added++ }
  page++
  const oldest = Math.min(...list.map((f) => f.createTime))
  console.log(`第 ${page} 页 ${list.length} 条，新增 ${added}，累计 ${feeds.size}，游标 ${new Date(oldest).toISOString().slice(0, 10)}`)
  if (!added || feeds.size >= MAX || oldest >= (maxTime ?? Infinity)) break
  maxTime = oldest
  await sleep(300)
}

const all = [...feeds.values()].sort((a, b) => b.createTime - a.createTime)
const outDir = path.join(ROOT, '文档/大神调研', nick)
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'posts.json'), JSON.stringify({ user, count: all.length, fetchedAt: new Date().toISOString(), feeds: all }, null, 1))

const md = [`# ${nick} 的大神帖子（${all.length} 条）`, '', `uid: ${user.uid} · 抓取: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '']
for (const f of all) {
  let text = ''
  try { const c = JSON.parse(f.content); text = c?.body?.text ?? '' } catch { text = String(f.content ?? '') }
  const rec = f.record ?? {}
  md.push(`## ${new Date(f.createTime).toISOString().slice(0, 10)} · ${f.id}`)
  md.push(`赞 ${rec.likeCount ?? 0} / 评 ${rec.commentCount ?? 0} / 转 ${rec.repostCount ?? 0}`)
  md.push('')
  md.push(text.replace(/\n{3,}/g, '\n\n').slice(0, 1500) || '_（无正文，可能是纯图片/视频）_')
  md.push('')
}
fs.writeFileSync(path.join(outDir, '索引.md'), md.join('\n'))
console.log(`完成：${all.length} 条 → ${outDir}/posts.json、索引.md`)
