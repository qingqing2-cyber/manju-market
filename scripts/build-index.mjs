#!/usr/bin/env node
/**
 * 扫 plugins/，生成 index.json。
 *
 * 只做四件事：
 *   1. 认文件名 → 类型（.tool.js / .umd.js / .ext.js / .agent.zip / .md / .zip）
 *   2. 读首行元数据注释（tool/node/ext 才有），拿 name / version / label / desc
 *   3. 算 sha256 与字节数 —— 客户端装的时候会核对哈希
 *   4. 按 id 排序、写 index.json（结构稳定，diff 才好看）
 *
 * 用法：
 *   node scripts/build-index.mjs                 # 用仓库根当根
 *   node scripts/build-index.mjs --root <目录>
 *   node scripts/build-index.mjs --base https://raw.githubusercontent.com/you/repo/main
 *        （给了 --base 就用它拼 url；不给则保留 index.json 里已有的 url）
 *
 * 没有依赖，Node 18+ 直接跑。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const argOf = (k, d = '') => {
  const i = args.indexOf(k)
  return i >= 0 ? String(args[i + 1] ?? d) : d
}
const ROOT = path.resolve(argOf('--root', path.join(HERE, '..')))
const BASE = argOf('--base', '').replace(/\/+$/, '')
const PLUGIN_DIR = path.join(ROOT, 'plugins')
const INDEX_FILE = path.join(ROOT, 'index.json')
const LITE_FILE = path.join(ROOT, 'plugins-lite.json')

const TYPES = [
  { type: 'agent', re: /\.agent\.zip$/i },
  { type: 'node', re: /^[a-z][a-zA-Z0-9]*\.umd\.js$/ },
  { type: 'tool', re: /^[a-z][a-zA-Z0-9]*\.tool\.js$/ },
  { type: 'ext', re: /^(?:[a-z][a-zA-Z0-9]*\.ext\.js|ext-[a-z][a-zA-Z0-9]*\.umd\.js)$/ },
  { type: 'skill', re: /\.(md|zip|tar|tar\.gz|tgz)$/i },
]

function guessType(name) {
  for (const t of TYPES) if (t.re.test(name)) return t.type
  return ''
}

function readMeta(source, tag) {
  const first = String(source).split(/\r?\n/, 1)[0] || ''
  const m = new RegExp(`^\\s*/\\*!\\s*${tag}\\s*:\\s*(\\{[\\s\\S]*\\})\\s*\\*/\\s*$`).exec(first)
  if (!m) throw new Error(`首行缺 /*! ${tag}:{...} */`)
  return JSON.parse(m[1])
}

function main() {
  if (!fs.existsSync(PLUGIN_DIR)) {
    console.error(`没有 plugins/ 目录：${PLUGIN_DIR}`)
    process.exit(1)
  }
  const old = (() => {
    try { return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) } catch { return { items: [] } }
  })()
  const oldById = new Map((old.items || []).map((it) => [it.id, it]))

  const items = []
  const skipped = []
  for (const name of fs.readdirSync(PLUGIN_DIR).sort()) {
    const abs = path.join(PLUGIN_DIR, name)
    if (!fs.statSync(abs).isFile()) continue
    const type = guessType(name)
    if (!type) { skipped.push(`${name}（看不出类型）`); continue }
    const buf = fs.readFileSync(abs)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    const stem = name.replace(/\..*$/, '')
    let meta = {}
    if (type === 'tool' || type === 'node' || type === 'ext') {
      const tag = type === 'tool' ? 'manjuTool' : type === 'node' ? 'manjuNode' : 'manjuExt'
      try { meta = readMeta(buf.toString('utf8'), tag) } catch (e) {
        skipped.push(`${name}（${e.message}）`)
        continue
      }
      if (meta.name !== stem) { skipped.push(`${name}（元数据 name=${meta.name}，应为 ${stem}）`); continue }
    }
    const id = `${type}-${stem}`
    const prev = oldById.get(id) || {}
    items.push({
      id,
      type,
      name: stem,
      displayName: meta.label || meta.displayName || prev.displayName || stem,
      version: meta.version || prev.version || '1.0.0',
      description: meta.desc || meta.description || prev.description || '',
      author: meta.author || prev.author || '',
      homepage: meta.homepage || prev.homepage || '',
      tags: meta.tags || prev.tags || [],
      url: BASE ? `${BASE}/plugins/${encodeURIComponent(name)}` : (prev.url || ''),
      sha256,
      size: buf.length,
      ...(meta.minApp || prev.minApp ? { minApp: meta.minApp || prev.minApp } : {}),
    })
  }

  // Toonflow 目录条目（toonflow.json 里的 path 是仓库内相对路径）：
  // 这里换成绝对 url + 现算的 sha256/size —— 索引里的哈希一律自己算，不信来源。
  let tfp = { items: [] }
  try {
    tfp = JSON.parse(fs.readFileSync(path.join(ROOT, 'toonflow.json'), 'utf8').replace(/^\uFEFF/, ''))
  } catch { /* 没导入过就算了 */ }
  for (const it of (Array.isArray(tfp.items) ? tfp.items : [])) {
    const rel = String(it.path || '').replace(/\\/g, '/')
    if (!rel || !it.id) continue
    const abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs)) { skipped.push(`${it.id}（产物不存在：${rel}）`); continue }
    const buf = fs.readFileSync(abs)
    const url = BASE ? `${BASE}/${rel.split('/').map(encodeURIComponent).join('/')}` : ''
    const { path: _drop, ...rest } = it
    items.push({
      ...rest,
      url,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    })
  }

  items.sort((a, b) => a.id.localeCompare(b.id))

  // 联邦索引：collect.mjs 从别家市场拉回来的条目（external.json）。
  // 同名 id 一律以**本仓库**为准 —— 自己的版本号/地址不交给别人决定。
  let external = { items: [], sources: [] }
  try {
    external = JSON.parse(fs.readFileSync(path.join(ROOT, 'external.json'), 'utf8'))
  } catch { /* 没有 external.json 就只发本仓库的 */ }
  const mine = new Set(items.map((it) => it.id))
  const fed = (Array.isArray(external.items) ? external.items : []).filter((it) => it && it.id && !mine.has(it.id))
  const all = items.concat(fed).sort((a, b) => a.id.localeCompare(b.id))

  const out = {
    schema: 1,
    name: old.name || '我的插件仓库',
    updated: new Date().toISOString().slice(0, 10),
    ...(fed.length ? { federation: { sources: external.sources || [], count: fed.length } } : {}),
    items: all,
  }
  fs.writeFileSync(INDEX_FILE, `${JSON.stringify(out, null, 2)}\n`, 'utf8')

  // lite：列表页要用的字段，说明截断到 180 字。首屏拉得快，详情再回全量。
  const lite = {
    schema: 1,
    name: out.name,
    updated: out.updated,
    items: all.map((it) => ({
      id: it.id,
      type: it.type,
      name: it.name,
      displayName: it.displayName || it.name,
      version: it.version,
      description: String(it.description || '').slice(0, 180),
      ...(it.descriptionZh ? { descriptionZh: String(it.descriptionZh).slice(0, 180) } : {}),
      author: it.author || '',
      tags: it.tags || [],
      url: it.url || '',
      ...(it.sha256 ? { sha256: it.sha256 } : {}),
      ...(it.size ? { size: it.size } : {}),
      ...(it.minApp ? { minApp: it.minApp } : {}),
      ...(it.stars ? { stars: it.stars } : {}),
      ...(it.curated ? { curated: true } : {}),
      ...(it.updatedAt ? { updatedAt: it.updatedAt } : {}),
      ...(it.source ? { source: it.source } : {}),
      ...(it.engine ? { engine: it.engine } : {}),
    })),
  }
  fs.writeFileSync(LITE_FILE, `${JSON.stringify(lite, null, 2)}\n`, 'utf8')
  console.log(`写好了 ${INDEX_FILE}`)
  console.log(`  条目 ${items.length} 个${fed.length ? ` + 联邦 ${fed.length} 个` : ''}${BASE ? `（url 前缀 ${BASE}）` : ''}`)
  for (const it of items) console.log(`  · ${it.type.padEnd(5)} ${it.id} ${it.version} ${it.size}B sha256=${it.sha256.slice(0, 12)}…`)
  if (skipped.length) {
    console.log(`跳过 ${skipped.length} 个：`)
    for (const s of skipped) console.log(`  - ${s}`)
  }
  const noUrl = items.filter((it) => !it.url)
  if (noUrl.length) {
    console.log(`\n⚠ 有 ${noUrl.length} 条没有 url：${noUrl.map((it) => it.id).join('、')}`)
    console.log('  传 --base https://raw.githubusercontent.com/you/repo/main 可以让脚本自动填。')
  }
}

main()
