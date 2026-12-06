# 许愿台插件仓库（模板）

这是一个**只放插件文件和索引**的仓库模板。把它推到 GitHub，开启 Pages，
你就有了自己的插件市场地址：`https://<你的用户名>.github.io/<仓库名>/index.json`。

许愿台里：设置 → 插件市场 → 把上面这个地址粘进输入框 → 「拉取索引」。

## 目录

```
index.json                 # 市场索引（由 scripts/build-index.mjs 生成，别手改）
plugins/                   # 插件文件本体
  hello.tool.js
  imageNode.umd.js
  my-skill.zip
scripts/build-index.mjs    # 扫 plugins/，读元数据头，算 sha256，重写 index.json
.github/workflows/publish.yml  # push 后自动重建索引并发布到 Pages
```

## 本地发一版

```bash
# 1. 把插件放进 plugins/
# 2. 重建索引（会算 sha256、填 size、按 id 排序）
node scripts/build-index.mjs
# 3. 提交
git add -A && git commit -m "publish: hello 1.0.1" && git push
```

推到 GitHub 之后 Actions 会再跑一遍 `build-index.mjs`（防止有人忘了本地跑），
然后把整个仓库作为 Pages 发布。索引里每条都带 `sha256`，许愿台装的时候会核对，
对不上直接拒绝安装。

## 插件文件要求

| 类型 | 文件名 | 首行元数据 | 其它要求 |
|---|---|---|---|
| tool | `<name>.tool.js` | `/*! manjuTool:{"name":"<name>","version":"1.0.0","label":"…"} */` | `export default { … }` |
| node | `<name>.umd.js` | `/*! manjuNode:{"name":"<name>","version":"1.0.0"} */` | 里有 `manjuNodes = {…}` |
| ext | `<name>.ext.js` | `/*! manjuExt:{"name":"<name>","version":"1.0.0"} */` | 里有 `manjuExts.<name> = …` |
| skill | `<name>.zip` 或散文件 | 无 | zip 里是 SKILL.md / 若干 .md |
| agent | `<name>.agent.zip` | 无 | Agent 包 |

`name` 必须和文件名主干一致（`hello.tool.js` → `hello`）。版本号严格 `x.y.z`。

## 索引字段

```json
{
  "schema": 1,
  "name": "我的插件仓库",
  "updated": "2026-12-06",
  "items": [
    {
      "id": "hello-tool",            // 唯一键
      "type": "tool",                // node / tool / ext / skill / agent
      "name": "hello",               // 文件名主干
      "displayName": "Hello 工具",
      "version": "1.0.0",
      "description": "一句话说明",
      "author": "你",
      "homepage": "https://github.com/你/仓库",
      "tags": ["工具"],
      "url": "https://raw.githubusercontent.com/你/仓库/main/plugins/hello.tool.js",
      "sha256": "…64 位十六进制…",     // build-index.mjs 自动填
      "size": 1925,                   // 字节
      "minApp": "0.1.0"               // 可选：低于这个版本不显示「安装」
    }
  ]
}
```

`url` 必须是**直链**（GitHub 用 `raw.githubusercontent.com`，别用网页地址）。
单文件上限按类型限制；下载会跟 5 次重定向、30 秒超时。

## 发布清单（第一次做，30 分钟）

1. 新建 GitHub 仓库（public），把本模板推上去；
2. Settings → Pages → Source 选 `GitHub Actions`；
3. push 一次，等 Actions 绿；
4. 打开 `https://<你>.github.io/<仓库>/index.json` 确认能拿到 JSON；
5. 许愿台里粘这个地址 → 拉取索引 → 安装。

## 注意

- 索引里给了 `sha256` 就**必须**对上；对不上拒绝安装（这是防「索引被改/下载半截」的硬保证）。
- 别把 `node_modules`、构建中间产物塞进 `plugins/`，`build-index.mjs` 只认五种后缀。
- 想回滚一个版本：把旧文件放回 `plugins/`、跑一次 `build-index.mjs`、push。

## 联邦：把别人的市场并进来（sources.json）

这个市场不只卖自己 `plugins/` 里的东西，也能**把别家市场的索引并进来**——
市场对市场，最稳的对接单位是索引本身（插件没有统一入口文件，猜仓库结构一定猜错）。

`sources.json`：

```json
{
  "indexes": ["https://someone.github.io/their-market/index.json"],
  "repos":   [{ "owner": "someone", "name": "their-market", "branch": "main", "indexPath": "index.json" }],
  "topics":  ["manju-plugin"]
}
```

- `indexes`：直链，顺序就是优先级（同一个 id 先到的赢）。
- `repos`：先试 `raw.githubusercontent.com`，失败退 `cdn.jsdelivr.net`（国内更快）。
- `topics`：GitHub 上打了这个 topic 的仓库会自动被发现（**需要 GITHUB_TOKEN**，Actions 里有；本地跑会被跳过并提示）。

采集与合并是两步：

```bash
node scripts/collect.mjs     # 拉别家索引 → external.json
node scripts/build-index.mjs # 本地 plugins/ + external.json → index.json + plugins-lite.json
```

同名 id 一律**以本仓库为准**，别家的版本号/地址不覆盖自己的。

## 两个产物

| 文件 | 给谁用 | 差别 |
|---|---|---|
| `index.json` | 安装、详情页 | 全量字段（含说明全文、截图、homepage…） |
| `plugins-lite.json` | 列表首屏 | 只留列表要用的字段，说明截到 180 字；条目多时拉得快 |

客户端先拉 lite 出列表、点详情再拉全量，是可选优化；现在的许愿台直接读 `index.json` 也完全够用。

## Actions 每天做什么

`publish.yml`：push 到 main / 手动 / **每天 06:00 UTC** 各跑一次 ——
`collect.mjs`（聚合）→ `build-index.mjs`（重建 + sha256）→ 有变化就提交 `index.json`、`plugins-lite.json`、`external.json` → 发 Pages。

