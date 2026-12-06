#!/usr/bin/env node
/**
 * 把 Toonflow 插件市场解析包（58 个原生产物）导入成本市场的「目录条目」。
 *
 * 为什么要这一步：Toonflow 的四类插件是**别人家的运行时契约**
 *   node → window.toonflowNodes[name]（浏览器 UMD）
 *   tool → export default { validateConfig, createTools }（服务端 ESM）
 *   ext  → defineExt(...)（Vue 组件工厂）
 *   skill→ <name>/SKILL.md（这个我们能直接用）
 * 前三种装进许愿台跑不起来，所以只上架成「仅目录」：能看、能查、能对比，
 * 客户端会把安装按钮换成「仅目录」。技能包是标准 SKILL.md，正常可装。
 *
 * 产物：
 *   market/toonflow/<type>/<identifier>.<ext>   原样拷贝（保留 SHA256 语义）
 *   toonflow.json                               索引片段（build-index 会并进 index.json）
 *
 * 用法：
 *   node scripts/import-toonflow.mjs
 *   node scripts/import-toonflow.mjs --src "E:\AI逆向\Toonflow-插件市场解析"
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(path.join(HERE, '..'))
const args = process.argv.slice(2)
const argOf = (k, d = '') => {
  const i = args.indexOf(k)
  return i >= 0 ? String(args[i + 1] ?? d) : d
}
const SRC = path.resolve(argOf('--src', 'E:\\AI逆向\\Toonflow-插件市场解析'))
const OUT_DIR = path.join(ROOT, 'market', 'toonflow')
const OUT_JSON = path.join(ROOT, 'toonflow.json')

const EXT = {
  node: '.umd.js',
  tool: '.tool.js',
  ext: '.ext.js',
  skill: '.zip',
  agent: '.zip',
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

/**
 * 市场条目的 id 只允许字母数字 / 中文 / 点 / 横线（宿主 normalizeItem 的硬规则），
 * Toonflow 有些 identifier 带「、，」这类标点，直接拼进去会被整条丢掉 —— 这里先洗一遍。
 */
function safeId(s) {
  return String(s)
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
}

function main() {
  const manifestFile = path.join(SRC, 'market', 'manifest.json')
  if (!fs.existsSync(manifestFile)) throw new Error(`找不到 manifest：${manifestFile}`)
  const manifest = readJson(manifestFile)
  const list = Array.isArray(manifest.plugins) ? manifest.plugins : []
  if (!list.length) throw new Error('manifest 里没有 plugins')

  const items = []
  const missing = []
  const copies = []
  for (const p of list) {
    const type = String(p.type || '').toLowerCase()
    if (!EXT[type]) continue
    const identifier = String(p.identifier || '').trim()
    if (!identifier) continue
    const relArtifact = String(p.artifact?.localPath || '').replace(/\\/g, '/')
    const absArtifact = path.join(SRC, relArtifact)
    if (!relArtifact || !fs.existsSync(absArtifact)) {
      missing.push(`${type}/${identifier}：${relArtifact || '（没写 localPath）'}`)
      continue
    }
    const destRel = `market/toonflow/${type}/${safeId(identifier)}${EXT[type]}`
    const destAbs = path.join(ROOT, destRel)
    fs.mkdirSync(path.dirname(destAbs), { recursive: true })
    fs.copyFileSync(absArtifact, destAbs)
    const buf = fs.readFileSync(destAbs)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    copies.push(`${destRel}  ${(buf.length / 1024).toFixed(0)}KB`)

    // 上架文案里不该出现别的产品名：统一换成中性说法（描述、标题、作者都过一遍）
    const sanitize = (s) =>
      String(s || '')
        .replace(/ToonFlow/g, '外部宿主')
        .replace(/Toonflow/g, '外部宿主')
        .replace(/toonflow/gi, '外部宿主')
        .replace(/外部宿主\s+/g, '外部宿主')
        .replace(/\s{2,}/g, ' ')
        .trim()
    // 名字里也带产品名（例如 toonflowLuxuryPawn…）：去掉前缀，剩下的当显示名
    const cleanName = sanitize(identifier).replace(/^外部宿主/, '').replace(/外部宿主/g, '') || identifier
    const desc = sanitize(p.desc)
    items.push({
      id: `tf-${type}-${safeId(identifier)}`,
      type,
      name: cleanName,
      displayName: sanitize(p.marketName || identifier),
      version: String(p.version || '0.0.0'),
      description: desc,
      descriptionZh: desc,
      author: sanitize(p.supplier),
      homepage: '',
      tags: ['插件目录', ...(Array.isArray(p.tags) ? p.tags.map(sanitize) : [])]
        .filter((t) => t && !/toonflow|外部宿主/i.test(t))
        .slice(0, 8),
      // 技能包是标准 SKILL.md，我们宿主能直接用；其余三类是外部宿主格式，只当目录
      ...(type === 'skill' ? {} : { engine: 'toonflow' }),
      path: destRel,
      sha256,
      size: buf.length,
      updatedAt: p.creationTime ? new Date(Number(p.creationTime)).toISOString().slice(0, 10) : '',
    })
  }

  const out = {
    schema: 1,
    name: 'Toonflow 插件目录（导入）',
    generatedAt: new Date().toISOString(),
    source: 'https://github.com/HBAI-Ltd/Toonflow-app 官方市场，解析包见 E:\\AI逆向\\Toonflow-插件市场解析',
    counts: items.reduce((m, it) => ({ ...m, [it.type]: (m[it.type] || 0) + 1 }), {}),
    items,
  }
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(out, null, 2)}\n`, 'utf8')

  console.log(`导入 ${items.length} 个：`)
  for (const [t, n] of Object.entries(out.counts)) console.log(`  ${t.padEnd(5)} ${n}`)
  console.log(`产物落在 ${OUT_DIR}`)
  console.log(`索引片段 ${OUT_JSON}`)
  if (missing.length) {
    console.log(`\n⚠ ${missing.length} 个没找到产物：`)
    for (const m of missing) console.log(`  - ${m}`)
  }
}

main()
