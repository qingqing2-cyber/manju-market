import fs from 'node:fs'
import path from 'node:path'

const SKIP = {
  node: ['本地comfyui视频生成','batchConnect','batchDownload','batchRun','characterStylingNode','depthCaptureNode','director3dNode','faceShieldNode','jinmingAudioNode','jinmingImageNode','jinmingVideoNode','mediaHistoryNode','shanmaoBatchGenerate','shanmaoMergeExport','stickyNote','textSplit','videoSequenceRunner','webEpisodeEditorProNode','wlqshipin'],
  tool: ['videoComposer','shotReview','shotCostLedger','composeCinematicPrompt'],
  ext: ['extscriptEpisodes'],
  skill: ['v118workflow','shotReviewWorkflow','video-analysis-frames'],
}

const tfPath = 'toonflow.json'
const tf = JSON.parse(fs.readFileSync(tfPath, 'utf8').replace(/^\uFEFF/, ''))
const before = tf.items.length
const keep = []
const removed = []
for (const it of tf.items) {
  const list = SKIP[it.type] || []
  if (list.includes(it.name) || list.includes(it.displayName)) removed.push(it)
  else keep.push(it)
}

const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
const trash = path.join('_removed', stamp)
for (const it of removed) {
  const src = path.join('market', 'toonflow', it.type, path.basename(it.path || ''))
  // path 字段在 toonflow.json 里被剥掉了 url 前缀，形如 market/toonflow/<type>/<file>
  const p1 = it.path ? path.join('.', it.path) : src
  for (const cand of [p1, src]) {
    try {
      if (fs.existsSync(cand)) {
        const dst = path.join(trash, it.type, path.basename(cand))
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        fs.renameSync(cand, dst)
        break
      }
    } catch (e) { console.log('move fail', cand, e.message) }
  }
}

tf.items = keep
tf.counts = keep.reduce((a, x) => (a[x.type] = (a[x.type] || 0) + 1, a), {})
tf.prunedAt = new Date().toISOString()
fs.writeFileSync(tfPath, JSON.stringify(tf, null, 2), 'utf8')
console.log('before', before, 'kept', keep.length, 'removed', removed.length)
console.log('by type', JSON.stringify(tf.counts))
fs.writeFileSync('.removed-list.json', JSON.stringify(removed.map(r => ({ type: r.type, name: r.name, displayName: r.displayName })), null, 2))
