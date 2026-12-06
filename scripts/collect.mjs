#!/usr/bin/env node
/**
 * 把「别人家的市场索引」聚合进来 —— 联邦式市场（market of markets）。
 *
 * 为什么是聚合索引而不是爬 GitHub：插件没有统一入口文件，靠猜仓库结构必然猜错；
 * 但**每个市场自己有一份 index.json**。所以最稳的联邦单位就是索引本身：
 * 谁想进这个市场，就把自己的 index.json 地址交上来（PR 改 sources.json），
 * 或者把仓库挂在 manju-plugin 这个 topic 上，collector 去它的 /index.json 找。
 *
 * 做三件事：
 *   1. 读 sources.json（indexes 直链 + repos 仓库 + topics 自动发现）
 *   2. 逐个拉索引，校验结构，条目补 source
 *   3. 写 external.json（build-index.mjs 会把本地 plugins/ 和这份合并）
 *
 * 没依赖，Node 18+ 直接跑：
 *   node scripts/collect.mjs
 *   node scripts/collect.mjs --offline      # 不联网，只把现有 external.json 规范化
 * 环境变量 GITHUB_TOKEN 可选：不带也能跑（60 次/小时），Actions 里会自动带上。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(path.join(HERE, '..'))
const SOURCES = path.join(ROOT, 'sources.json')
const OUT = path.join(ROOT, 'external.json')
const OFFLINE = process.argv.includes('--offline')
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
const UA = 'manju-market-collector/1.0'

const HOUR = 3600_000

function readSources() {
  try {
    // 记事本存的 JSON 常带 BOM，JSON.parse 不认
    return JSON.parse(fs.readFileSync(SOURCES, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { indexes: [], repos: [], topics: [] }
  }
}

async function getJson(url, { timeoutMs = 20000 } = {}) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      headers: {
        'user-agent': UA,
        accept: 'application/json',
        ...(TOKEN && /api\.github\.com/.test(url) ? { authorization: `Bearer ${TOKEN}` } : {}),
      },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } finally {
    clearTimeout(t)
  }
}

/** 只认这五种类型；别的类型一律丢掉（客户端也不认）。 */
const TYPES = new Set(['node', 'tool', 'ext', 'skill', 'agent'])

function normalizeItems(raw, sourceUrl) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : []
  const out = []
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const id = String(it.id || '').trim()
    const type = String(it.type || '').trim()
    if (!id || !TYPES.has(type)) continue
    if (!it.url && !it.file) continue
    out.push({
      ...it,
      id,
      type,
      version: String(it.version || '0.0.0'),
      source: sourceUrl,
    })
  }
  return out
}

async function fromIndex(url) {
  const raw = await getJson(url)
  const name = String(raw?.name || '')
  return { url, name, items: normalizeItems(raw, url) }
}

async function fromRepo(repo) {
  const owner = String(repo.owner || '')
  const name = String(repo.name || '')
  if (!owner || !name) return null
  const branch = String(repo.branch || 'main')
  const indexPath = String(repo.indexPath || 'index.json').replace(/^\/+/, '')
  const candidates = [
    `https://raw.githubusercontent.com/${owner}/${name}/${branch}/${indexPath}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${name}@${branch}/${indexPath}`,
  ]
  let lastErr = null
  for (const url of candidates) {
    try {
      return await fromIndex(url)
    } catch (e) {
      lastErr = e
    }
  }
  throw new Error(`${owner}/${name}：${String(lastErr?.message || lastErr || '拉不到')}`)
}

/** topic 自动发现：仓库根上要有一份 index.json 才算数。 */
async function discoverByTopic(topic) {
  const url = `https://api.github.com/search/repositories?q=topic:${encodeURIComponent(topic)}&sort=stars&per_page=30`
  const raw = await getJson(url)
  const repos = Array.isArray(raw?.items) ? raw.items : []
  return repos.map((r) => ({ owner: r?.owner?.login || '', name: r?.name || '', stars: r?.stargazers_count || 0 }))
}

/**
 * awesome 清单：别人维护的「插件推荐列表」（一份 markdown）。
 * 这里只做一件事：从里面抠出 GitHub 仓库链接，再按仓库去找它的 index.json。
 * 抠不到 index.json 的仓库会进 errors（不是致命错误），所以清单里混着非插件仓库也不会炸。
 */
async function reposFromAwesome(url) {
  const text = await (async () => {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), 20000)
    try {
      const res = await fetch(url, { signal: ac.signal, headers: { 'user-agent': UA } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } finally {
      clearTimeout(t)
    }
  })()
  const out = []
  const seen = new Set()
  const re = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/g
  let m
  while ((m = re.exec(text))) {
    const owner = m[1]
    const name = m[2].replace(/\.git$/, '')
    if (/^(topics|sponsors|features|about|pricing|marketplace)$/.test(owner)) continue
    const key = `${owner}/${name}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ owner, name })
    if (out.length >= 20) break
  }
  return out
}

async function main() {
  const cfg = readSources()
  const indexes = Array.isArray(cfg.indexes) ? cfg.indexes.map(String).filter(Boolean) : []
  const repos = Array.isArray(cfg.repos) ? cfg.repos : []
  const topics = Array.isArray(cfg.topics) ? cfg.topics.map(String).filter(Boolean) : []

  if (OFFLINE) {
    const prev = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')) } catch { return null } })()
    if (!prev) {
      console.log('离线模式：没有 external.json，什么都不写')
      return
    }
    console.log(`离线模式：external.json 里现有 ${(prev.items || []).length} 条，原样保留`)
    return
  }

  const errors = []
  const parts = []

  for (const url of indexes) {
    try {
      const got = await fromIndex(url)
      parts.push(got)
      console.log(`✓ ${url} → ${got.items.length} 条${got.name ? `（${got.name}）` : ''}`)
    } catch (e) {
      errors.push(`${url}：${String(e?.message || e).slice(0, 120)}`)
    }
  }

  let repoList = repos.slice()
  for (const topic of topics) {
    if (!TOKEN) {
      errors.push(`topic:${topic} 需要 GITHUB_TOKEN（Actions 里会自动有），本地跳过`)
      continue
    }
    try {
      const found = await discoverByTopic(topic)
      const known = new Set(repoList.map((r) => `${r.owner}/${r.name}`))
      const added = found.filter((r) => r.owner && r.name && !known.has(`${r.owner}/${r.name}`))
      repoList = repoList.concat(added)
      console.log(`· topic:${topic} 发现 ${found.length} 个仓库，新加 ${added.length} 个`)
    } catch (e) {
      errors.push(`topic:${topic}：${String(e?.message || e).slice(0, 120)}`)
    }
  }

  // awesome 清单（markdown）→ 抠仓库 → 照样找 index.json
  for (const url of (Array.isArray(cfg.awesome) ? cfg.awesome.map(String).filter(Boolean) : [])) {
    try {
      const found = await reposFromAwesome(url)
      const known = new Set(repoList.map((r) => `${r.owner}/${r.name}`))
      const added = found.filter((r) => !known.has(`${r.owner}/${r.name}`))
      repoList = repoList.concat(added)
      console.log(`· awesome ${url} → 抠出 ${found.length} 个仓库，新加 ${added.length} 个`)
    } catch (e) {
      errors.push(`awesome ${url}：${String(e?.message || e).slice(0, 120)}`)
    }
  }

  for (const repo of repoList) {
    try {
      const got = await fromRepo(repo)
      if (!got) continue
      parts.push(got)
      console.log(`✓ ${repo.owner}/${repo.name} → ${got.items.length} 条`)
    } catch (e) {
      errors.push(String(e?.message || e).slice(0, 160))
    }
  }

  // 按 id 去重：先到的赢（indexes 顺序 = sources.json 里的顺序，人工可控）
  const byId = new Map()
  const dup = []
  for (const part of parts) {
    for (const it of part.items) {
      if (byId.has(it.id)) {
        dup.push(`${it.id}（${byId.get(it.id).source} ↔ ${part.url}）`)
        continue
      }
      byId.set(it.id, it)
    }
  }

  const items = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
  const out = {
    schema: 1,
    name: '联邦索引',
    updated: new Date().toISOString().slice(0, 10),
    sources: parts.map((p) => ({ url: p.url, name: p.name, count: p.items.length })),
    errors,
    items,
  }
  fs.writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`, 'utf8')
  console.log(`\n写好了 ${OUT}`)
  console.log(`  来源 ${parts.length} 份 · 条目 ${items.length} 个${dup.length ? ` · 重名 ${dup.length} 个（保留先到的那份）` : ''}`)
  if (errors.length) {
    console.log(`  ${errors.length} 个来源有问题：`)
    for (const e of errors) console.log(`  - ${e}`)
  }
}

main().catch((e) => {
  console.error(`采集失败：${e?.message || e}`)
  process.exit(1)
})
