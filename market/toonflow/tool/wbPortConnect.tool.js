/*! toonflowTool:{"name":"wbPortConnect","version":"1.0.0","displayName":"WorkBuddy 连接（迁移版）","description":"从 dsh-connect-workbuddy 迁移：本机账号池 + 内置代理，提供对话/生图/生视频与积分管理。","prompt":"WorkBuddy 连接插件（本机 WorkBuddy 账号池，从 DSH 迁移）。用户通常不知道工具名，根据意图自己选，不要要求用户说工具名。\n涉及积分/额度/余额用 wbPortCredits；问「有哪些模型 / 能画什么图 / 能生什么视频」时先调 wbPortMediaModels 列出真实模型再回答。\n要画图/改图用 wbPortDrawImage（同步）；要生成视频/图生视频用 wbPortDrawVideo（异步，先告知等待时长）；状态/端口/连不上用 wbPortStatus。\n首次使用、没有可用账号、模型列表为空时用 wbPortSetup 自动配置；加账号用 wbPortAddAccount（扫码登录）；管理账号用 wbPortPool。\n花积分前先用 wbPortCredits 报额度。模型 id 必须取自 wbPortMediaModels 的真实结果，不要编。生成结果保存在工作区，回复里给相对路径。\n用户明确要求在画布节点里生成时才不用本插件。","readme":"# WorkBuddy 连接（DSH 插件迁移版）\n\n从 dsh-connect-workbuddy 迁移到 ToonFlow 的单文件工具插件。自动发现本机 WorkBuddy 登录态，启动内置 OpenAI 兼容代理，给 ToonFlow 提供对话模型、生图、生视频，并提供积分查询、账号池管理与扫码加号。\n\n## 安装\n把本文件放进 ToonFlow 的工具目录（data/tools/），重启或在插件管理里刷新。然后在插件配置里设好 outputDir（默认 assets/generated）。\n\n## 工具\n- wbPortSetup 一键配置（写供应商）\n- wbPortAddAccount 扫码加号\n- wbPortStatus 状态\n- wbPortCredits 积分\n- wbPortMediaModels 媒体模型清单\n- wbPortDrawImage 文生图 / 图生图\n- wbPortDrawVideo 文生视频 / 图生视频\n- wbPortPool 账号池管理\n\n## 凭据\n优先级：环境变量 CODEBUDDY_AUTH_TOKEN / WORKBUDDY_AUTH_TOKEN → 本插件凭据库 → DSH 凭据库 → WorkBuddy 桌面端认证文件。","author":"port from dingminhua/dsh-connect-workbuddy","github":"https://github.com/dingminhua/dsh-connect-workbuddy","configRules":[{"type":"input","field":"proxyUrl","title":"本地服务地址（端口冲突时可改）","value":"http://127.0.0.1:8297","props":{"placeholder":"http://127.0.0.1:8297"}},{"type":"input","field":"outputDir","title":"产物保存目录（工作区相对路径）","value":"assets/generated","props":{"placeholder":"assets/generated"}},{"type":"switch","field":"autoStart","title":"加载时自动启动内置本地服务","value":true}],"components":["wbPortSetup","wbPortStatus","wbPortDrawImage","wbPortDrawVideo","wbPortCredits","wbPortMediaModels","wbPortPool"]} */
/*! toonflowToolClient:{"code":"// WorkBuddy 连接 —— 工具结果卡片（客户端界面）。\n// 宿主通过 window.toonflowToolHost 复用同一份 vue 实例，\n// 导出 { 工具名: Vue 组件 } 挂到 window.toonflowToolViews.wbPortConnect 上。\n// 注意：本文件会被整段塞进注释行，源码里禁止出现块注释结束符（星号加斜杠）。\n(function (global, factory) {\n  if (typeof exports === \"object\" && typeof module !== \"undefined\") {\n    module.exports = factory(require(\"vue\"));\n  } else if (typeof define === \"function\" && define.amd) {\n    define([\"vue\"], factory);\n  } else {\n    global = typeof globalThis !== \"undefined\" ? globalThis : global || self;\n    global.toonflowToolViews = global.toonflowToolViews || {};\n    global.toonflowToolViews.wbPortConnect = factory(global.toonflowToolHost.vue);\n  }\n})(this, function (Vue) {\n  \"use strict\";\n  var h = Vue.h, defineComponent = Vue.defineComponent, computed = Vue.computed, ref = Vue.ref;\n  var STATUS_TEXT = { running: \"调用中…\", success: \"已完成\", error: \"调用失败\", interrupted: \"已中断\" };\n  var STATUS_CLASS = { running: \"wait\", success: \"ok\", error: \"err\", interrupted: \"muted\" };\n\n  function unwrap(raw) {\n    if (raw === undefined || raw === null || raw === \"\") return null;\n    if (typeof raw === \"object\") return raw.details && typeof raw.details === \"object\" ? raw.details : raw;\n    try { return JSON.parse(String(raw)); } catch (e) { return null; }\n  }\n  function resultOf(tool) { return unwrap(tool && tool.result) || {}; }\n  function fmtNum(v) {\n    var n = Number(v); if (!isFinite(n)) return \"—\";\n    var p = n.toFixed(2).split(\".\");\n    return p[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, \",\") + \".\" + p[1];\n  }\n  function baseName(p) { var s = String(p || \"\"); var i = Math.max(s.lastIndexOf(\"/\"), s.lastIndexOf(\"\\\\\")); return i >= 0 ? s.slice(i + 1) : s; }\n  function fileUrl(directory, path) {\n    if (!directory || !path) return \"\";\n    var dir = typeof directory === \"string\" ? directory : directory.path || \"\";\n    return dir ? \"/api/workspaces/files/read?directory=\" + encodeURIComponent(dir) + \"&path=\" + encodeURIComponent(path) : \"\";\n  }\n  function copyText(text) {\n    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text); return true; } } catch (e) {}\n    try {\n      var ta = document.createElement(\"textarea\"); ta.value = text; ta.style.position = \"fixed\"; ta.style.opacity = \"0\";\n      document.body.appendChild(ta); ta.select(); document.execCommand(\"copy\"); document.body.removeChild(ta); return true;\n    } catch (e2) { return false; }\n  }\n  function postJson(url, body) {\n    return fetch(url, { method: \"POST\", headers: { \"content-type\": \"application/json\", \"x-toonflow-workspace\": \"1\" }, body: JSON.stringify(body || {}) }).then(function (r) { return r.ok; });\n  }\n  function header(ctx) {\n    return h(\"div\", { class: \"wbp-header\" }, [\n      h(\"div\", { class: \"wbp-logo\" }, ctx.icon || \"W\"),\n      h(\"div\", { class: \"wbp-headBody\" }, [h(\"div\", { class: \"wbp-title\" }, ctx.title || \"\"), ctx.sub ? h(\"div\", { class: \"wbp-sub\" }, ctx.sub) : null]),\n      h(\"div\", { class: \"wbp-tags\" }, [ctx.badge ? h(\"span\", { class: \"wbp-tag wbp-tag--info\" }, ctx.badge) : null,\n        h(\"span\", { class: \"wbp-tag wbp-tag--\" + (STATUS_CLASS[ctx.status] || \"muted\") }, STATUS_TEXT[ctx.status] || ctx.status || \"\")]),\n    ]);\n  }\n  function note(t) { return t ? h(\"p\", { class: \"wbp-note\" }, t) : null; }\n  function kv(rows) { return h(\"div\", { class: \"wbp-kv\" }, rows.map(function (r) { return h(\"div\", { class: \"wbp-kvRow\" }, [h(\"span\", null, r[0]), h(\"span\", null, r[1] === undefined || r[1] === null || r[1] === \"\" ? \"—\" : String(r[1]))]); })); }\n  function skeleton(label) { return h(\"div\", { class: \"wbp-skeleton\" }, [h(\"i\", { class: \"wbp-dot\" }), h(\"span\", null, label || \"正在准备…\")]); }\n  function btn(text, opts) { opts = opts || {}; return h(\"button\", { class: \"wbp-btn\" + (opts.primary ? \" wbp-btn--primary\" : \"\"), type: \"button\", title: opts.title || text, disabled: !!opts.disabled, onClick: opts.onClick }, text); }\n  function cardClass(status) { return \"wbp-card wbp-card--\" + (STATUS_CLASS[status] || \"muted\"); }\n\n  var CreditsCard = defineComponent({\n    name: \"WorkbuddyCredits\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      return function () {\n        var d = res.value;\n        var ready = status.value === \"success\" && d && d.credits !== undefined;\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"W\", title: \"WorkBuddy 积分\", sub: ready ? [d.nickname || d.uid || \"未知账号\", d.region === \"global\" ? \"国际区\" : \"国内区\"].join(\" · \") : \"正在查询额度\", badge: d && d.accounts ? d.accounts + \" 个账号\" : \"\", status: status.value }),\n          ready ? h(\"div\", { class: \"wbp-bigNum\" }, [fmtNum(d.credits), h(\"small\", null, \"积分\")]) : skeleton(\"正在向账号池查询额度…\"),\n          ready ? kv([[\"最近到期\", d.cycleEnd], [\"账号池合计\", d.poolCredits !== undefined ? fmtNum(d.poolCredits) : \"\"], [\"账号数\", d.accounts]]) : null,\n          note(ready ? \"数据来自本机内置服务\" : \"\"),\n        ]);\n      };\n    },\n  });\n\n  function modelRow(m) {\n    var vg = m.videoGeneration || {};\n    var tags = Array.isArray(m.tags) ? m.tags : [];\n    var chips = tags.map(function (t) { return h(\"span\", { class: \"wbp-chip\" }, t === \"text-to-image\" ? \"文生图\" : t === \"image-to-image\" ? \"图生图\" : t === \"text-to-video\" ? \"文生视频\" : t === \"image-to-video\" ? \"图生视频\" : t); });\n    var multTxt = m.multiplier != null ? Number(m.multiplier).toFixed(2) + \"x\" : (m.credit != null ? String(m.credit) : \"\");\n    var meta = vg.maxSeconds ? vg.minSeconds + \"-\" + vg.maxSeconds + \" 秒 · \" + (vg.resolutions || []).join(\"/\") : multTxt;\n    return h(\"div\", { class: \"wbp-item\", title: \"点击复制模型 id：\" + m.id, onClick: function () { copyText(m.id); } }, [h(\"span\", { class: \"wbp-itemName\" }, m.id)].concat(chips).concat([h(\"span\", { class: \"wbp-itemMeta\" }, meta)]));\n  }\n  var ModelsCard = defineComponent({\n    name: \"WorkbuddyMediaModels\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      return function () {\n        var d = res.value || {};\n        var img = Array.isArray(d.image) ? d.image : [], vid = Array.isArray(d.video) ? d.video : [];\n        var ready = status.value === \"success\" && (img.length || vid.length);\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"⛁\", title: \"可用媒体模型\", sub: ready ? \"图片 \" + img.length + \" 个 · 视频 \" + vid.length + \" 个\" : \"正在拉取模型目录\", status: status.value }),\n          ready ? h(\"div\", { class: \"wbp-toolbar\" }, h(\"span\", null, \"共 \" + (img.length + vid.length) + \" 项\")) : null,\n          ready ? h(\"div\", { class: \"wbp-list\" }, [].concat(img.length ? [h(\"div\", { class: \"wbp-group\" }, \"图片\")] : [], img.map(modelRow), vid.length ? [h(\"div\", { class: \"wbp-group\" }, \"视频\")] : [], vid.map(modelRow))) : skeleton(\"正在读取 WorkBuddy 模型目录…\"),\n          note(ready ? \"点任意一行复制模型 id\" : \"\"),\n        ]);\n      };\n    },\n  });\n\n  var ImageCard = defineComponent({\n    name: \"WorkbuddyDrawImage\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      var hint = ref(\"\");\n      var files = computed(function () { var f = res.value && res.value.files; return Array.isArray(f) ? f : []; });\n      function reveal(path) { postJson(\"/api/workspaces/files/reveal\", { directory: typeof props.directory === \"string\" ? props.directory : \"\", path: path }).then(function (ok) { hint.value = ok ? \"\" : \"打开失败：可能不在工作区内\"; }); }\n      return function () {\n        var d = res.value || {}, fs = files.value;\n        var ready = status.value === \"success\" && fs.length > 0;\n        var sub = [d.model, d.size, d.credit != null ? d.credit + \" 积分\" : \"\"].filter(Boolean).join(\" · \");\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"▣\", title: ready ? \"出图完成\" : \"生成图片\", sub: sub || \"正在生成\", status: status.value }),\n          ready ? h(\"div\", { class: \"wbp-media\" }, fs.map(function (f) { var url = fileUrl(props.directory, f.path); return url ? h(\"img\", { class: \"wbp-img\", src: url, alt: baseName(f.path), loading: \"lazy\" }) : h(\"div\", { class: \"wbp-mediaFallback\" }, baseName(f.path)); })) : skeleton(\"正在出图，通常十几秒…\"),\n          ready ? h(\"div\", { class: \"wbp-dest\" }, fs.map(function (f) { return h(\"code\", { title: f.path }, f.path); })) : null,\n          ready ? h(\"div\", { class: \"wbp-actions\" }, [btn(\"复制路径\", { primary: true, onClick: function () { hint.value = copyText(fs.map(function (f) { return f.path; }).join(\"\\n\")) ? \"已复制\" : \"复制失败\"; } }), btn(\"在文件夹中显示\", { onClick: function () { reveal(fs[0].path); } }), fs[0] && fs[0].bytes ? h(\"span\", { class: \"wbp-foot\" }, (fs[0].bytes / 1024).toFixed(0) + \" KB\") : null]) : null,\n          hint.value ? note(hint.value) : null,\n        ]);\n      };\n    },\n  });\n\n  var VideoCard = defineComponent({\n    name: \"WorkbuddyDrawVideo\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var args = computed(function () { return unwrap(props.tool && props.tool.args) || {}; });\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      var hint = ref(\"\");\n      var files = computed(function () { var f = res.value && res.value.files; return Array.isArray(f) ? f : []; });\n      return function () {\n        var d = res.value || {}, a = args.value || {}, fs = files.value;\n        var running = status.value === \"running\";\n        var ready = status.value === \"success\" && fs.length > 0;\n        var sub = [d.model || a.model, d.seconds || a.seconds ? (d.seconds || a.seconds) + \" 秒\" : \"\", d.resolution || a.resolution].filter(Boolean).join(\" · \");\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"▶\", title: ready ? \"视频生成完成\" : running ? \"正在生成视频\" : \"生成视频\", sub: sub || \"异步任务\", status: status.value }),\n          running ? h(\"div\", { class: \"wbp-bar\" }, h(\"i\", null)) : null,\n          running ? h(\"p\", { class: \"wbp-note\" }, \"异步任务，通常 1-6 分钟，完成后这里会变成播放器。\") : null,\n          ready ? h(\"div\", { class: \"wbp-media\" }, fs.map(function (f) { var url = fileUrl(props.directory, f.path); return url ? h(\"video\", { class: \"wbp-video\", src: url, controls: true, preload: \"metadata\" }) : h(\"div\", { class: \"wbp-mediaFallback\" }, baseName(f.path)); })) : null,\n          ready ? h(\"div\", { class: \"wbp-dest\" }, fs.map(function (f) { return h(\"code\", { title: f.path }, f.path); })) : null,\n          ready ? h(\"div\", { class: \"wbp-actions\" }, [btn(\"复制路径\", { primary: true, onClick: function () { hint.value = copyText(fs.map(function (f) { return f.path; }).join(\"\\n\")) ? \"已复制\" : \"复制失败\"; } })]) : null,\n          d && d.taskId ? note(\"任务 \" + d.taskId) : hint.value ? note(hint.value) : null,\n        ]);\n      };\n    },\n  });\n\n  var StatusCard = defineComponent({\n    name: \"WorkbuddyStatus\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      return function () {\n        var d = res.value || {}, srv = d.server || {}, cur = d.current || {};\n        var ready = status.value === \"success\";\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"◎\", title: \"WorkBuddy 状态\", sub: srv.ok ? \"本地服务 127.0.0.1:\" + srv.port + (srv.own ? \"（内置）\" : \"（复用）\") : \"服务未启动\", status: status.value }),\n          ready ? kv([[\"本地服务\", srv.ok ? \"127.0.0.1:\" + srv.port : srv.error || \"未启动\"], [\"账号数\", (d.accounts || 0) + \"（启用 \" + (d.enabled || 0) + \"）\"], [\"当前账号\", cur.nickname || cur.uid || \"无\"], [\"剩余积分\", fmtNum(cur.credits || 0)], [\"账号池合计\", fmtNum(d.totalCredits || 0)], [\"凭据来源\", (d.sources || []).join(\"、\")]]) : skeleton(\"正在检查服务与账号…\"),\n        ]);\n      };\n    },\n  });\n\n  var SetupCard = defineComponent({\n    name: \"WorkbuddySetup\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      return function () {\n        var d = res.value || {}, srv = d.server || {};\n        var ready = status.value === \"success\";\n        var ok = ready && srv.ok && d.accounts;\n        return h(\"div\", { class: cardClass(ok || !ready ? status.value : \"error\") }, [\n          header({ icon: \"⚙\", title: \"WorkBuddy 配置\", sub: srv.ok ? \"服务已就绪 · 账号 \" + d.accounts + \" 个\" : \"正在初始化\", status: ok || !ready ? status.value : \"error\" }),\n          ready ? kv([[\"本地服务\", srv.ok ? \"127.0.0.1:\" + srv.port : srv.error || \"未启动\"], [\"可用账号\", d.accounts != null ? d.accounts + \" 个\" : \"—\"], [\"写入模型\", d.models != null ? d.models + \" 个\" : \"—\"], [\"Toonflow\", d.tfPort ? \"端口 \" + d.tfPort : \"未发现\"]]) : skeleton(\"正在发现凭据并启动服务…\"),\n          ready && ok ? note(\"已写入 model provider，去「设置 → 模型供应商 → WorkBuddy」挑模型即可。\") : null,\n          ready && !ok ? note(\"没自动完成：确认本机装了并登录 WorkBuddy 桌面端，或设置环境变量 CODEBUDDY_AUTH_TOKEN。\") : null,\n        ]);\n      };\n    },\n  });\n\n  var PoolCard = defineComponent({\n    name: \"WorkbuddyPool\", props: { tool: Object, directory: [String, Object], toolSessionId: String },\n    setup: function (props) {\n      var res = computed(function () { return resultOf(props.tool); });\n      var status = computed(function () { return (props.tool && props.tool.status) || \"\"; });\n      return function () {\n        var d = res.value || {}, rows = Array.isArray(d.rows) ? d.rows : [];\n        var ready = status.value === \"success\" && rows.length > 0;\n        return h(\"div\", { class: cardClass(status.value) }, [\n          header({ icon: \"▤\", title: \"WorkBuddy 账号池\", sub: ready ? rows.length + \" 个账号 · 合计 \" + fmtNum(d.totalCredits) + \" 积分\" : \"正在读取账号池\", status: status.value }),\n          ready ? h(\"div\", { class: \"wbp-list\" }, rows.map(function (a) { return h(\"div\", { class: \"wbp-item\" }, [h(\"span\", { class: \"wbp-itemName\" }, (a.nickname || a.uid || \"未命名\") + \"（\" + a.id + \"）\"), h(\"span\", { class: \"wbp-chip\" }, a.region), h(\"span\", { class: \"wbp-chip wbp-chip--\" + (a.enabled ? \"ok\" : \"off\") }, a.enabled ? \"启用\" : \"停用\"), h(\"span\", { class: \"wbp-itemMeta\" }, fmtNum(a.credits) + \" 积分\" + (a.id === d.activeId ? \" · 当前\" : \"\"))]); })) : skeleton(\"正在读取账号池…\"),\n        ]);\n      };\n    },\n  });\n\n  return {\n    wbPortSetup: SetupCard,\n    wbPortStatus: StatusCard,\n    wbPortDrawImage: ImageCard,\n    wbPortDrawVideo: VideoCard,\n    wbPortCredits: CreditsCard,\n    wbPortMediaModels: ModelsCard,\n    wbPortPool: PoolCard,\n  };\n});\n","css":".wbp-card {\n  box-sizing: border-box;\n  border: 1px solid var(--el-border-color-lighter, #e5e7eb);\n  background: var(--el-bg-color, #fff);\n  color: var(--el-text-color-primary, #1f2937);\n  border-radius: 14px;\n  padding: 15px 17px 13px;\n  font-size: 0.875rem;\n  line-height: 1.6;\n  max-width: 560px;\n  overflow: hidden;\n}\n.wbp-card--err { border-color: var(--el-color-danger-light-5, #f7bcbc); }\n.wbp-header { display: flex; align-items: center; gap: 10px; }\n.wbp-logo {\n  width: 30px; height: 30px; flex: none; border-radius: 9px;\n  display: flex; align-items: center; justify-content: center;\n  font-size: 15px; font-weight: 700; color: #fff;\n  background: linear-gradient(135deg, #2f6bff, #7a4bff); user-select: none;\n}\n.wbp-headBody { display: flex; flex-direction: column; min-width: 0; }\n.wbp-title { font-size: 0.9375rem; font-weight: 600; letter-spacing: 0.0125rem; }\n.wbp-sub { color: var(--el-text-color-secondary, #6b7280); font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.wbp-tags { margin-left: auto; flex: none; display: flex; align-items: center; gap: 6px; }\n.wbp-tag { border-radius: 5px; padding: 2px 8px; font-size: 0.6875rem; line-height: 1.1rem; white-space: nowrap; }\n.wbp-tag--ok { background: var(--el-color-success-light-9, #e8f8ef); color: var(--el-color-success, #16a34a); }\n.wbp-tag--wait { background: var(--el-color-warning-light-9, #fdf5e6); color: var(--el-color-warning, #b45309); }\n.wbp-tag--err { background: var(--el-color-danger-light-9, #fdeeee); color: var(--el-color-danger, #dc2626); }\n.wbp-tag--info, .wbp-tag--muted { background: var(--el-fill-color, #eef0f3); color: var(--el-text-color-secondary, #6b7280); }\n.wbp-bigNum { margin: 15px 0 2px; font-size: 29px; font-weight: 700; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }\n.wbp-bigNum small { font-size: 13px; font-weight: 500; color: var(--el-text-color-secondary, #6b7280); margin-left: 6px; }\n.wbp-kv { margin-top: 12px; background: var(--el-fill-color-light, #f6f7f9); border-radius: 10px; padding: 9px 12px; }\n.wbp-kvRow { display: flex; justify-content: space-between; gap: 12px; font-size: 0.8125rem; padding: 3px 0; }\n.wbp-kvRow > span:first-child { color: var(--el-text-color-secondary, #6b7280); flex: none; }\n.wbp-kvRow > span:last-child { font-variant-numeric: tabular-nums; text-align: right; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.wbp-toolbar { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 0 2px; font-size: 0.75rem; color: var(--el-text-color-secondary, #6b7280); }\n.wbp-list { background: var(--el-fill-color-light, #f6f7f9); border-radius: 10px; margin-top: 8px; padding: 6px; max-height: 46vh; overflow-y: auto; }\n.wbp-group { padding: 6px 8px 3px; font-size: 0.6875rem; color: var(--el-text-color-secondary, #6b7280); letter-spacing: 0.04em; }\n.wbp-item { display: flex; align-items: center; gap: 7px; padding: 6px 8px; border-radius: 8px; font-size: 0.8125rem; cursor: pointer; }\n.wbp-item:hover { background: var(--el-fill-color, #eef0f3); }\n.wbp-itemName { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.wbp-chip { flex: none; background: var(--el-fill-color, #eef0f3); color: var(--el-text-color-secondary, #6b7280); border-radius: 4px; padding: 1px 6px; font-size: 0.6875rem; line-height: 1rem; white-space: nowrap; }\n.wbp-chip--ok { background: var(--el-color-success-light-9, #e8f8ef); color: var(--el-color-success, #16a34a); }\n.wbp-chip--off { background: var(--el-fill-color, #eef0f3); color: var(--el-text-color-secondary, #6b7280); }\n.wbp-itemMeta { margin-left: auto; flex: none; font-size: 0.75rem; color: var(--el-text-color-secondary, #6b7280); font-variant-numeric: tabular-nums; opacity: 0.8; white-space: nowrap; }\n.wbp-media { margin-top: 13px; border-radius: 10px; overflow: hidden; background: var(--el-fill-color-light, #f6f7f9); }\n.wbp-img, .wbp-video { display: block; width: 100%; height: auto; max-height: 420px; object-fit: contain; background: var(--el-fill-color-light, #f6f7f9); }\n.wbp-mediaFallback { padding: 28px 12px; text-align: center; font-size: 0.75rem; color: var(--el-text-color-secondary, #6b7280); }\n.wbp-dest { display: flex; flex-direction: column; gap: 4px; margin-top: 11px; padding: 8px 12px; background: var(--el-fill-color-light, #f6f7f9); border-radius: 9px; font-size: 0.8125rem; }\n.wbp-dest code { font-family: ui-monospace, Consolas, Menlo, monospace; font-size: 0.75rem; color: var(--el-text-color-regular, #4b5563); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.wbp-actions { display: flex; align-items: center; gap: 10px; margin-top: 13px; }\n.wbp-btn { border: 1px solid var(--el-border-color-lighter, #e5e7eb); background: transparent; color: var(--el-text-color-primary, #1f2937); border-radius: 8px; padding: 5px 13px; font-size: 0.8125rem; line-height: 1.4; cursor: pointer; transition: background-color 0.15s; }\n.wbp-btn:hover { background: var(--el-fill-color-light, #f6f7f9); }\n.wbp-btn--primary { background: var(--el-color-primary, #2f6bff); border-color: var(--el-color-primary, #2f6bff); color: #fff; }\n.wbp-btn--primary:hover { background: var(--el-color-primary-light-3, #5b8bff); border-color: var(--el-color-primary-light-3, #5b8bff); }\n.wbp-foot { margin-left: auto; font-size: 0.75rem; color: var(--el-text-color-secondary, #6b7280); font-variant-numeric: tabular-nums; }\n.wbp-bar { margin-top: 14px; height: 6px; border-radius: 99px; background: var(--el-fill-color-light, #f6f7f9); overflow: hidden; }\n.wbp-bar > i { display: block; height: 100%; width: 40%; border-radius: 99px; background: linear-gradient(90deg, #2f6bff, #7a4bff); animation: wbp-slide 1.3s ease-in-out infinite; }\n@keyframes wbp-slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }\n.wbp-skeleton { display: flex; align-items: center; gap: 8px; margin-top: 14px; padding: 12px; border-radius: 10px; background: var(--el-fill-color-light, #f6f7f9); font-size: 0.8125rem; color: var(--el-text-color-secondary, #6b7280); }\n.wbp-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--el-color-primary, #2f6bff); animation: wbp-pulse 1s ease-in-out infinite; }\n@keyframes wbp-pulse { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }\n.wbp-note { margin: 9px 2px 0; font-size: 0.75rem; color: var(--el-text-color-secondary, #94a3b8); white-space: pre-wrap; overflow-wrap: anywhere; }\n"} */
// @bun
// ToonFlow 连接本地 WorkBuddy 账号池 —— 从 dsh-connect-workbuddy 迁移而来。
// 单文件工具：本地 OpenAI 兼容代理 + 对话/生图/生视频 + 积分与账号池管理。
// 构建产物见 ../dist/workbuddyConnectPort.tool.js（由 ../build.mjs 生成）。
import { z } from "toonflow:tool-zod";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash, createDecipheriv, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";

/* ============================ 常量 ============================ */
const PROVIDER_ID = "workbuddy";
const PLUGIN_DIR = ".toonflow-workbuddy-port";
const DEFAULT_PROXY = "http://127.0.0.1:8297";
const DEFAULT_OUT_DIR = "assets/generated";
const HOME = process.env.HOME || process.env.USERPROFILE || homedir();
const DATA_DIR = process.env.WB_PORT_DATA_DIR || join(HOME, PLUGIN_DIR);
const VAULT_DIR = join(DATA_DIR, "vault");
const POOL_FILE = join(DATA_DIR, "pool.json");
const PORT_FILE = join(DATA_DIR, "port.txt");
const CN_BILLING = "https://www.codebuddy.cn";
const GLOBAL_BILLING = "https://www.workbuddy.ai";
const CN_UPSTREAM = "https://copilot.tencent.com";
const GLOBAL_UPSTREAM = "https://www.workbuddy.ai";
const CREDIT_TTL_MS = 10 * 60 * 1000;
const CATALOG_TTL_MS = 3 * 60 * 1000;
const COOLDOWN_MS = 5 * 60 * 1000;
const IMAGE_TIMEOUT_MS = 4 * 60 * 1000;
const VIDEO_TIMEOUT_MS = 16 * 60 * 1000;
const UA = "WorkBuddy/5.8.3 WorkBuddy/5.8.3 CLI/2.161.0";
const NEUTRAL_HEAD = "You are a helpful assistant.";

const sha256Hex = (b) => createHash("sha256").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isBun = typeof Bun !== "undefined";
const uuid = () => { try { return randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; } };

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}
async function writeJson(path, data) {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch { return false; }
}

/* ============================ 凭据 ============================ */
// 与 DSH 参考插件一致：支持环境变量、本插件凭据库、桌面端认证文件。
function envCredential() {
  const t = process.env.CODEBUDDY_AUTH_TOKEN || process.env.WORKBUDDY_AUTH_TOKEN || "";
  return t.trim() ? { token: t.trim(), region: (process.env.WB_REGION || "cn").toLowerCase(), source: "环境变量" } : null;
}
function hasBun() { return isBun && typeof Bun?.spawnSync === "function"; }
function runQuiet(cmd, args) {
  if (!hasBun()) return "";
  try {
    const r = Bun.spawnSync([cmd, ...args], { stdout: "pipe", stderr: "pipe" });
    return r && r.stdout ? Buffer.from(r.stdout).toString("utf8") : "";
  } catch { return ""; }
}
const AAD_DOMAIN = Buffer.from("WB-AAD\x00", "latin1");
const lp = (v) => { const raw = Buffer.from(String(v), "utf8"); const len = Buffer.alloc(4); len.writeUInt32BE(raw.length, 0); return Buffer.concat([len, raw]); };
const deriveKey = (s) => createHash("sha256").update(Buffer.from(String(s), "utf8")).digest();
const keyIdOf = (k) => sha256Hex(k).slice(0, 16);
function fieldAad(keyId, suite, scheme = "sym-v1") {
  const n = Buffer.alloc(4); n.writeUInt32BE(suite >>> 0, 0);
  return Buffer.concat([AAD_DOMAIN, Buffer.from([1]), lp("WBEV1"), lp(scheme), n, lp(keyId), Buffer.from([2]), Buffer.from([0]), Buffer.from([0])]);
}
function openField(field, key) {
  if (!field || typeof field !== "object" || !field.envelope) return "";
  const meta = JSON.parse(Buffer.from(String(field.envelope), "base64").toString("utf8"));
  if (meta.keyId && meta.keyId !== keyIdOf(key)) throw new Error("envelope 属于另一个密钥");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(String(meta.nonce), "base64"));
  decipher.setAAD(fieldAad(meta.keyId || keyIdOf(key), Number(meta.suite || 1)));
  decipher.setAuthTag(Buffer.from(String(meta.authTag), "base64"));
  return Buffer.concat([decipher.update(Buffer.from(String(meta.ciphertext), "base64")), decipher.final()]).toString("utf8");
}
function readField(v, key) {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "object" && v.envelope) return openField(v, key);
  return "";
}
async function discoverDesktop() {
  const roots = ["HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall"];
  const exe = [];
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || join(HOME, "AppData", "Local");
    exe.push(join(base, "Programs", "WorkBuddy", "WorkBuddy.exe"));
    exe.push(join(base, "WorkBuddy", "WorkBuddy.exe"));
    for (const root of roots) {
      const text = runQuiet("reg", ["query", root, "/s", "/f", "WorkBuddy"]);
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/DisplayIcon\s+REG_SZ\s+(.+)/i);
        if (m && m[1]) exe.push(m[1].trim().replace(/^"|"$/g, ""));
      }
    }
  } else if (process.platform === "darwin") {
    exe.push("/Applications/WorkBuddy.app/Contents/MacOS/WorkBuddy");
  } else {
    exe.push("/usr/share/workbuddy/WorkBuddy");
  }
  const dirs = [join(HOME, ".workbuddy"), join(HOME, "AppData", "Roaming", "WorkBuddy")];
  const KEY_JS = "try{process.stdout.write(process._linkedBinding('electron_browser_workbuddy_storage').loggerGet())}catch(e){process.exitCode=3;process.stderr.write(String(e&&e.message||e))}";
  const creds = [];
  for (const e of exe) {
    if (!existsSync(e)) continue;
    const secret = runQuiet(e, ["--enable-logging=stderr", "--headless", "-e", KEY_JS]).trim();
    if (!secret) continue;
    for (const d of dirs) {
      const cred = join(d, "User", "Global Storage", "storage.json");
      if (!existsSync(cred)) continue;
      try {
        const j = JSON.parse(await readFile(cred, "utf8"));
        const key = deriveKey(secret);
        for (const [name, value] of Object.entries(j)) {
          const token = readField(value, key);
          if (token && token.length > 20) {
            creds.push({ token, region: /global|workbuddy\.ai/i.test(name + token) ? "global" : "cn", source: `桌面端(${name})`, uid: "", nickname: "" });
            break;
          }
        }
      } catch { /* 格式不匹配，跳过 */ }
    }
  }
  return { creds, notes: [] };
}

async function discoverCredentials() {
  const creds = [];
  const sources = [];
  const notes = [];
  const env = envCredential();
  if (env) { creds.push(env); sources.push("环境变量"); }
  const vault = await readJson(join(VAULT_DIR, "accounts.json"), []);
  if (Array.isArray(vault)) for (const item of vault) {
    if (item && typeof item.token === "string" && item.token.trim()) {
      creds.push({ ...item, token: item.token.trim(), region: item.region || "cn", source: "凭据库" });
      sources.push("凭据库");
    }
  }
  // 兼容 DSH / Toonflow 凭据库的标准布局：
  //   <vault>/{cn,global}/<uuid>.json  ->  { auth: { accessToken }, account: { uid, nickname } }
  // 也兼容扁平的 {token|accessToken} json。
  const vaults = [
    [join(HOME, ".dsh", "workbuddy-vault"), "DSH凭据库"],
    [join(HOME, ".toonflow-workbuddy", "vault"), "Toonflow凭据库"],
    [VAULT_DIR, "本插件凭据库"],
  ];
  for (const [base, label] of vaults) {
    if (!existsSync(base)) continue;
    let files = [];
    try {
      for (const entry of await readdir(base, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const region = /global/i.test(entry.name) ? "global" : "cn";
          for (const f of await readdir(join(base, entry.name))) {
            if (/\.json$/i.test(f)) files.push([join(base, entry.name, f), region]);
          }
        } else if (/\.json$/i.test(entry.name)) {
          files.push([join(base, entry.name), "cn"]);
        }
      }
    } catch { continue; }
    for (const [file, region] of files) {
      try {
        const j = await readJson(file, null);
        if (!j || typeof j !== "object") continue;
        const raw = j.auth?.accessToken || j.token || j.accessToken || j.authToken || "";
        if (typeof raw === "string" && raw.length > 20) {
          creds.push({
            token: raw,
            region: /global/i.test(region + file) ? "global" : "cn",
            source: label,
            uid: j.account?.uid || j.uid || "",
            nickname: j.account?.nickname || j.nickname || "",
          });
          sources.push(label);
        }
      } catch { /* 单个文件损坏不影响其它账号 */ }
    }
  }
  try {
    const desk = await discoverDesktop();
    creds.push(...desk.creds);
    sources.push(...desk.notes);
    if (desk.creds.length) sources.push("WorkBuddy桌面端");
  } catch (e) { notes.push(`桌面端凭据发现失败：${String(e?.message || e)}`); }
  return { creds, sources: [...new Set(sources)], notes };
}
async function persistCredentials(creds) {
  const known = await readJson(join(VAULT_DIR, "accounts.json"), []);
  const seen = new Set(Array.isArray(known) ? known.map((c) => c.token) : []);
  const add = (creds || []).filter((c) => c && c.token && !seen.has(c.token));
  if (!add.length) return 0;
  const list = (Array.isArray(known) ? known : []).concat(add.map((c) => ({ token: c.token, region: c.region || "cn", uid: c.uid || "", nickname: c.nickname || "", addedAt: Date.now() })));
  await writeJson(join(VAULT_DIR, "accounts.json"), list);
  return add.length;
}

/* ============================ 账号池 ============================ */
const POOL = {
  accounts: [],
  activeId: "",
  async scan(creds) {
    const prior = await readJson(POOL_FILE, { accounts: [], activeId: "" });
    const byToken = new Map();
    for (const a of (prior.accounts || [])) byToken.set(a.token, a);
    for (const c of creds || []) {
      if (!c || !c.token) continue;
      const id = sha256Hex(c.token).slice(0, 16);
      if (!byToken.has(c.token)) byToken.set(c.token, { id, token: c.token, region: c.region || "cn", enabled: true, credits: 0, creditsAt: 0, uid: c.uid || "", nickname: c.nickname || "", cooldownUntil: 0, source: c.source || "" });
    }
    this.accounts = [...byToken.values()];
    this.activeId = prior.activeId && this.accounts.some((a) => a.id === prior.activeId) ? prior.activeId : (this.active().id || "");
    await this.save();
    return this.accounts.length;
  },
  async save() { await writeJson(POOL_FILE, { accounts: this.accounts, activeId: this.activeId }); },
  active() {
    const now = Date.now();
    const ok = this.accounts.filter((a) => a.enabled && a.cooldownUntil < now);
    if (!ok.length) return this.accounts.find((a) => a.id === this.activeId) || this.accounts[0] || null;
    ok.sort((a, b) => {
      const fa = a.cooldownUntil > now ? 1 : 0, fb = b.cooldownUntil > now ? 1 : 0;
      if (fa !== fb) return fa - fb;
      const ca = Number(a.credits) || 0, cb = Number(b.credits) || 0;
      if (cb !== ca) return cb - ca;
      // 积分未知或持平时优先国内区（目录/额度更完整）
      const ra = a.region === "cn" ? 0 : 1, rb = b.region === "cn" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return String(a.uid || a.id).localeCompare(String(b.uid || b.id));
    });
    return ok[0];
  },
  snapshot() {
    return {
      accounts: this.accounts.length,
      enabled: this.accounts.filter((a) => a.enabled).length,
      activeId: this.activeId,
      totalCredits: Math.round(this.accounts.reduce((s, a) => s + (Number(a.credits) || 0), 0) * 100) / 100,
      rows: this.accounts.map((a) => ({ id: a.id, region: a.region, enabled: a.enabled, credits: a.credits, creditsAt: a.creditsAt, uid: a.uid, nickname: a.nickname, source: a.source, cooldownUntil: a.cooldownUntil })),
    };
  },
};
function markFailure(acc, status, body) {
  const code = Number(body?.code || 0);
  const msg = String(body?.msg || body?.message || "").toLowerCase();
  if (status === 401 || code === 11102) { acc.enabled = false; acc.cooldownUntil = Date.now() + 24 * 3600 * 1000; }
  else if (status === 429 || code === 6004 || /rate.?limit/i.test(msg)) acc.cooldownUntil = Date.now() + 30 * 60 * 1000;
  else if (status === 402 || code === 14018 || /insufficient|no credit/i.test(msg)) acc.cooldownUntil = Date.now() + 6 * 3600 * 1000;
  else if (status >= 500) acc.cooldownUntil = Date.now() + 60 * 1000;
  else return;
  POOL.save();
}

/* ============================ HTTP 客户端 ============================ */
async function httpJson(url, options, timeout = 30000, signal) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal, redirect: "error" });
    const raw = await res.text();
    let body; try { body = JSON.parse(raw); } catch { body = { raw: raw.slice(0, 400) }; }
    return { status: res.status, body, headers: res.headers };
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", onAbort); }
}

const billingBase = (a) => a.region === "global" ? GLOBAL_BILLING : CN_BILLING;
const upstreamBase = (a) => a.region === "global" ? GLOBAL_UPSTREAM : CN_UPSTREAM;
const mediaBase = (a) => a.region === "global" ? GLOBAL_BILLING : CN_UPSTREAM;
const domainOf = (a) => a.domain || (a.region === "global" ? "www.workbuddy.ai" : "www.codebuddy.cn");

function baseHeaders(acc, extra = {}) {
  return {
    Authorization: `Bearer ${acc.token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": UA,
    "X-User-Id": String(acc.uid || ""),
    "X-Domain": domainOf(acc),
    ...extra,
  };
}
function chatHeaders(acc) {
  return baseHeaders(acc, { Accept: "text/event-stream" });
}
function mediaHeaders(acc) {
  const h = baseHeaders(acc, {
    Accept: "application/json, text/plain, */*",
    "X-Product": "SaaS",
    "X-Requested-With": "XMLHttpRequest",
    "X-Conversation-Id": uuid(),
    "X-Conversation-Request-Id": uuid(),
    "X-Conversation-Message-Id": uuid(),
  });
  if (acc.uid && !String(acc.uid).startsWith("$")) h["X-User-Id"] = String(acc.uid);
  else { delete h["X-User-Id"]; h["X-No-User-Id"] = "1"; }
  h["X-No-Enterprise-Id"] = "1";
  return h;
}

// 积分：POST /v2/billing/meter/get-user-resource（与参考实现一致）
async function fetchCredits(acc, force = false) {
  if (!force && acc.creditsAt && Date.now() - acc.creditsAt < CREDIT_TTL_MS) return acc.credits;
  const payload = {
    PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3],
    PackageEndTimeRangeBegin: "2020-01-01 00:00:00",
    PackageEndTimeRangeEnd: "2125-01-01 00:00:00",
  };
  const { status, body } = await httpJson(`${billingBase(acc)}/v2/billing/meter/get-user-resource`, {
    method: "POST", headers: baseHeaders(acc), body: JSON.stringify(payload),
  }, 25000);
  if (status !== 200) return acc.credits || 0;
  const data = body?.data?.Response?.Data || body?.data || {};
  const items = data.Accounts || [];
  let total = 0;
  const ends = [];
  for (const it of items) {
    const remain = Number(it.CycleCapacityRemainPrecise || 0);
    const ctype = it.CapacityType;
    if (ctype === 4) total += remain;
    else if (remain > 0 && !it.ExpiredTime) total += remain;
    if (remain > 0 && it.CycleEndTime) ends.push(it.CycleEndTime);
  }
  ends.sort();
  acc.credits = Math.round(total * 100) / 100;
  acc.creditsAt = Date.now();
  acc.cycleEnd = ends[0] || acc.cycleEnd || "";
  await POOL.save();
  return acc.credits;
}

// 模型目录：GET {billing}/v3/config
const CATALOG = { at: 0, rows: [] };
// "x0.15" / "0.50x" / 0.5 -> 0.15 / 0.5 / 0.5；解析不了返回 null
function multOf(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^[xX]/, "").replace(/[xX]$/, "").trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function multLabel(mult) {
  if (mult == null) return "";
  return ` · ${mult.toFixed(2)}x`;
}
function withMult(name, mult) { return mult == null ? `${name} · 浮动` : `${name}${multLabel(mult)}`; }
async function buildCatalog(acc, force = false) {
  if (!force && CATALOG.at && Date.now() - CATALOG.at < CATALOG_TTL_MS && CATALOG.rows.length) return CATALOG.rows;
  const { status, body } = await httpJson(`${billingBase(acc)}/v3/config`, { method: "GET", headers: baseHeaders(acc) }, 30000);
  const data = body?.data || body || {};
  const rows = Array.isArray(data.models) ? data.models : [];
  if (status === 200 && rows.length) {
    CATALOG.rows = rows.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      tags: Array.isArray(m.tags) ? m.tags : [],
      credits: m.credits,
      multiplier: multOf(m.credits),
      context: m.maxInputTokens || m.metadata?.maxInputTokens || 0,
      maxOutput: m.maxOutputTokens || 0,
      supportsImages: m.supportsImages !== false,
      supportsToolCall: m.supportsToolCall !== false,
      reasoning: m.reasoning || null,
      videoGeneration: m.videoGeneration || null,
    })).filter((m) => m.id);
    CATALOG.at = Date.now();
  }
  return CATALOG.rows;
}
function isMedia(m) { return (m.tags || []).some((t) => /-to-(image|video)$/.test(String(t))); }

async function mediaModelsOf(acc, force = false) {
  const rows = await buildCatalog(acc, force);
  const image = rows.filter((m) => (m.tags || []).includes("text-to-image") || (m.tags || []).includes("image-to-image")).map((m) => ({ id: m.id, name: m.name, tags: m.tags, credit: m.credits ?? null, multiplier: m.multiplier }));
  const video = rows.filter((m) => (m.tags || []).some((t) => /video/.test(String(t)))).map((m) => ({ id: m.id, name: m.name, tags: m.tags, credit: m.credits ?? null, multiplier: m.multiplier, videoGeneration: m.videoGeneration }));
  const text = rows.filter((m) => !isMedia(m)).map((m) => ({
    id: m.id,
    name: withMult(m.name, m.multiplier),
    multiplier: m.multiplier,
    credit: m.credits ?? null,
    inputTokenLimit: m.context, outputTokenLimit: m.maxOutput,
    contextWindow: m.context, maxOutputTokens: m.maxOutput,
    reasoningEfforts: m.reasoning?.supportedEfforts || null,
  }));
  return { text, image, video };
}
async function refreshCredits(acc, force = false) { return fetchCredits(acc, force); }

/* ============================ OAuth（扫码加号） ============================ */
const LOGINS = new Map();
async function oauthStart(region) {
  const state = uuid().replace(/-/g, "").slice(0, 24);
  const host = region === "global" ? "www.workbuddy.ai" : "www.codebuddy.cn";
  const authUrl = `https://${host}/login?platform=workbuddy&state=${encodeURIComponent(state)}`;
  LOGINS.set(state, { state, region, at: Date.now() });
  return { ok: true, authUrl, loginId: state };
}
async function oauthCommit(loginId, waitSeconds = 60, signal) {
  const rec = LOGINS.get(loginId);
  if (!rec) return { ok: false, state: "unknown", message: "登录会话不存在或已过期" };
  const deadline = Date.now() + Math.min(120, Math.max(0, waitSeconds)) * 1000;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const candidates = await readJson(join(VAULT_DIR, "pending-tokens.json"), []);
    const hit = Array.isArray(candidates) ? candidates.find((t) => t && t.state === rec.state && t.token) : null;
    if (hit) {
      const added = await persistCredentials([{ token: hit.token, region: rec.region, source: "扫码登录", uid: hit.uid || "", nickname: hit.nickname || "" }]);
      await POOL.scan(await readJson(join(VAULT_DIR, "accounts.json"), []));
      LOGINS.delete(loginId);
      return { ok: true, state: "committed", added, uid: hit.uid || "", nickname: hit.nickname || "" };
    }
    await sleep(3000);
  }
  return { ok: false, state: "pending", message: "还没检测到登录完成，请确认已用目标账号打开链接登录，然后再调用一次" };
}

/* ============================ 本地代理 ============================ */
const SERVER = { ok: false, own: false, port: 0, error: "" };
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function sanitizeMessages(payload) {
  const msgs = Array.isArray(payload.messages) ? payload.messages : [];
  for (const m of msgs) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "developer") m.role = "system";
    if (typeof m.content === "string") m.content = breakIdentity(m.content);
    else if (Array.isArray(m.content)) for (const part of m.content) if (part && typeof part.text === "string") part.text = breakIdentity(part.text);
  }
  if (!msgs.length || msgs[0].role !== "system") msgs.unshift({ role: "system", content: NEUTRAL_HEAD });
  payload.messages = msgs;
  return payload;
}
const IDENTITY = /(as an ai|as a large language model|i am an ai|i'm an ai|ai language model|作为一个\s*ai|作为人工智能|我是一个\s*ai|我是人工智能)/gi;
function breakIdentity(text) { return String(text).replace(IDENTITY, (m) => m.replace(/\s/g, (w) => `${w}\u200b`)); }
function pickAccount() {
  const acc = POOL.active();
  if (!acc) throw new Error("账号池为空：先调用 wbPortSetup 或 wbPortAddAccount");
  return acc;
}
function resultUrls(v) {
  const out = [];
  if (Array.isArray(v)) for (const item of v) {
    if (typeof item === "string" && /^https?:\/\//i.test(item)) out.push(item);
    else if (item && typeof item === "object") {
      const u = item.url || item.imageUrl || item.videoUrl;
      if (typeof u === "string" && /^https?:\/\//i.test(u)) out.push(u);
    }
  }
  return out;
}

// 把上游 SSE 聚合成标准 chat.completion
function aggregateSse(text, fallbackModel) {
  const content = [], reasoning = [], toolCalls = {};
  let finish = "", usage = null, id = "", created = Math.floor(Date.now() / 1000), model = fallbackModel || "";
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let chunk; try { chunk = JSON.parse(data); } catch { continue; }
    id = chunk.id || id; created = chunk.created || created; model = chunk.model || model;
    if (chunk.usage) usage = chunk.usage;
    for (const choice of chunk.choices || []) {
      const d = choice.delta || {};
      if (typeof d.content === "string" && d.content) content.push(d.content);
      if (typeof d.reasoning_content === "string" && d.reasoning_content) reasoning.push(d.reasoning_content);
      for (const call of d.tool_calls || []) {
        const i = call.index ?? 0;
        const slot = toolCalls[i] || (toolCalls[i] = { id: "", type: "function", function: { name: "", arguments: "" } });
        if (call.id) slot.id = call.id;
        if (call.function?.name) slot.function.name += call.function.name;
        if (call.function?.arguments) slot.function.arguments += call.function.arguments;
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
  }
  const message = { role: "assistant", content: content.join("") };
  if (reasoning.length) message.reasoning_content = reasoning.join("");
  if (Object.keys(toolCalls).length) message.tool_calls = Object.keys(toolCalls).sort((a, b) => a - b).map((k) => toolCalls[k]);
  return {
    id: id || `chatcmpl-${uuid()}`,
    object: "chat.completion",
    created,
    model,
    choices: [{ index: 0, message, finish_reason: finish || "stop" }],
    usage: usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

async function handleChat(req) {
  const payload = await req.json().catch(() => ({}));
  const wantsStream = payload.stream === true;
  sanitizeMessages(payload);
  payload.stream = true;            // 上游只支持流式
  delete payload.stream_options;
  const acc = pickAccount();
  const res = await fetch(`${upstreamBase(acc)}/v2/chat/completions`, {
    method: "POST", headers: chatHeaders(acc), body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = { message: text.slice(0, 200) }; }
    markFailure(acc, res.status, j);
    return json({ error: { message: `WorkBuddy 网关 ${res.status}: ${String(j.message || j.msg || "").slice(0, 300)}`, type: "workbuddy_error", code: j.code } }, res.status);
  }
  if (wantsStream) {
    return new Response(res.body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" } });
  }
  const text = await res.text();
  return json(aggregateSse(text, payload.model));
}

async function submitImage(req) {
  const body = await req.json().catch(() => ({}));
  const acc = pickAccount();
  const edit = Boolean(body.image);
  const model = String(body.model || "");
  const payload = { model, prompt: body.prompt || "", size: body.size || "1024x1024" };
  if (body.n) payload.n = Number(body.n);
  if (model.startsWith("hunyuan-")) payload.n = payload.n || 1;
  else if (!model.startsWith("gemini-")) payload.response_format = "b64_json";
  if (edit) {
    payload.image = body.image;
    delete payload.response_format;
  }
  const path = edit ? "/v2/images/edits" : "/v2/images/generations";
  const res = await fetch(`${mediaBase(acc)}${path}`, { method: "POST", headers: mediaHeaders(acc), body: JSON.stringify(payload) });
  const text = await res.text();
  let env; try { env = JSON.parse(text); } catch { env = { raw: text.slice(0, 300) }; }
  if (!res.ok || (env?.code != null && env.code !== 0)) {
    if (res.status >= 400) markFailure(acc, res.status, env);
    return json({ ok: false, status: res.status, message: String(env?.msg || env?.message || "生成失败").slice(0, 300) }, res.status >= 400 ? res.status : 502);
  }
  const data = env?.data || {};
  const urls = resultUrls(data.data || data.images || (data.url ? [data.url] : []));
  return json({ ok: true, urls, credit: data.usage?.credit ?? null });
}

async function submitVideo(req) {
  const body = await req.json().catch(() => ({}));
  const acc = pickAccount();
  const payload = {
    prompt: body.prompt || "",
    model: body.model || "minimax-video-h3",
    seconds: Number(body.seconds || 5),
    negative_prompt: body.negative_prompt || "",
    watermark: true,
  };
  const extra = {};
  if (body.resolution) extra.resolution = body.resolution;
  extra.enable_audio = body.enable_audio !== false;
  if (body.image) {
    payload.image_url = body.image;
    if (body.last_image_url) payload.last_image_url = body.last_image_url;
  } else if (body.aspect_ratio) extra.aspect_ratio = body.aspect_ratio;
  payload.extra_parameters = extra;
  const res = await fetch(`${mediaBase(acc)}/v2/videos/generations`, { method: "POST", headers: mediaHeaders(acc), body: JSON.stringify(payload) });
  const text = await res.text();
  let env; try { env = JSON.parse(text); } catch { env = { raw: text.slice(0, 300) }; }
  const data = env?.data || {};
  const taskId = data.id || data.task_id || "";
  if (!res.ok || (env?.code != null && env.code !== 0) || !taskId) {
    if (res.status >= 400) markFailure(acc, res.status, env);
    return json({ ok: false, status: res.status, message: String(env?.msg || env?.message || "上游未受理任务").slice(0, 300) }, res.status >= 400 ? res.status : 502);
  }
  TASK_OWNER.set(taskId, acc.uid);
  return json({ ok: true, taskId, status: "submitted" });
}

async function queryTask(req) {
  const body = await req.json().catch(() => ({}));
  const id = String(body.taskId || body.task_id || body.id || "");
  if (!id) return json({ ok: false, message: "缺少 taskId" }, 400);
  const ownerUid = TASK_OWNER.get(id);
  const acc = (ownerUid && POOL.accounts.find((a) => a.uid === ownerUid)) || pickAccount();
  const res = await fetch(`${mediaBase(acc)}/v2/videos/tasks`, { method: "POST", headers: mediaHeaders(acc), body: JSON.stringify({ task_id: id }) });
  const text = await res.text();
  let env; try { env = JSON.parse(text); } catch { env = { raw: text.slice(0, 300) }; }
  if (!res.ok) return json({ ok: false, status: res.status, message: String(env?.msg || env?.message || "").slice(0, 200) }, res.status);
  const data = env?.data || {};
  const status = String(data.status || "");
  const videos = resultUrls(data.videos || data.data || []);
  const done = status === "completed" || status === "failed";
  return json({ ok: status === "completed", status, done, urls: videos, credit: data.usage?.credit ?? data.credit ?? null, message: env?.msg || "" });
}

const TASK_OWNER = new Map();

async function router(req) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (req.method === "GET") {
    if (path === "/" || path === "/healthz") return json({ ok: true, pool: POOL.accounts.length, port: SERVER.port });
    if (path === "/v1/models" || path === "/models") {
      const acc = pickAccount();
      const m = await mediaModelsOf(acc, url.searchParams.get("refresh") === "1");
      return json({
        object: "list",
        data: m.text.map((x) => ({
          id: x.id, object: "model", owned_by: "workbuddy",
          name: x.name, display_name: x.name, displayName: x.name, label: x.name,
          inputTokenLimit: x.inputTokenLimit, outputTokenLimit: x.outputTokenLimit,
          contextWindow: x.contextWindow, maxOutputTokens: x.maxOutputTokens,
          reasoningEfforts: x.reasoningEfforts || undefined,
        })),
      });
    }
    if (path === "/v1/media/models") { const acc = pickAccount(); const m = await mediaModelsOf(acc, url.searchParams.get("refresh") === "1"); return json({ ok: true, ...m }); }
    if (path === "/v1/media/balance") {
      const acc = pickAccount();
      await refreshCredits(acc, true);
      return json({ ok: true, uid: acc.uid, nickname: acc.nickname, region: acc.region, credits: acc.credits, cycleEnd: acc.cycleEnd || "", poolCredits: POOL.snapshot().totalCredits, accounts: POOL.accounts.length });
    }
    if (path === "/pool/accounts") return json(POOL.snapshot());
    return json({ ok: false, message: `未知路径 ${path}` }, 404);
  }
  if (req.method === "POST") {
    if (path === "/v1/images/generations" || path === "/images/generations" || path === "/v1/images/edits" || path === "/v1/media/image") return submitImage(req);
    if (path === "/v1/videos/generations" || path === "/v1/media/video") return submitVideo(req);
    if (path === "/v1/tasks" || path === "/v1/videos/tasks" || path === "/v1/media/video/task") return queryTask(req);
    if (path.endsWith("/chat/completions")) return handleChat(req);
    return json({ ok: false, message: `未知路径 ${path}` }, 404);
  }
  return json({ ok: false, message: "不支持的方法" }, 405);
}

let BOOTING = null;
function portFromUrl(u) { const m = String(u || "").match(/^https?:\/\/[^/:]+:(\d+)/i); return m ? Number(m[1]) : 8297; }
function bootServer(wantPort) {
  if (BOOTING) return BOOTING;
  BOOTING = (async () => {
    try {
      const d = await discoverCredentials();
      await persistCredentials(d.creds);
      await POOL.scan(d.creds);
    } catch (e) { SERVER.error = String(e?.message || e); }
    if (!isBun || typeof Bun?.serve !== "function") { SERVER.error = SERVER.error || "当前运行时没有 Bun.serve，无法启动内置代理"; return SERVER; }
    const ports = [...new Set([wantPort, wantPort + 1, wantPort + 2, 0])];
    for (const port of ports) {
      try {
        const srv = Bun.serve({ hostname: "127.0.0.1", port, fetch: router });
        SERVER.ok = true; SERVER.own = true; SERVER.port = srv.port; SERVER.error = "";
        await writeFile(PORT_FILE, String(srv.port), "utf8").catch(() => {});
        return SERVER;
      } catch (err) {
        if (port === wantPort) {
          try {
            const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1200) });
            const j = await r.json();
            if (j?.ok && typeof j.pool !== "undefined") { SERVER.ok = true; SERVER.own = false; SERVER.port = port; return SERVER; }
          } catch { /* 换端口 */ }
        }
        SERVER.error = String(err?.message || err);
      }
    }
    return SERVER;
  })();
  return BOOTING;
}
const BOOT_TOP = bootServer(8297);

/* ============================ 工具客户端 ============================ */
function proxyUrl(config) { return String(config.proxyUrl || DEFAULT_PROXY).replace(/\/+$/, ""); }
async function ensureCreds() {
  await bootServer(portFromUrl(proxyUrl({})));
  if (!POOL.accounts.length) {
    const d = await discoverCredentials();
    await persistCredentials(d.creds);
    await POOL.scan(d.creds);
  }
}
async function callProxy(config, path, init = {}, signal) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs || 60000);
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(`${proxyUrl(config)}${path}`, { method: init.method || "GET", headers: init.headers || {}, body: init.body, signal: ctrl.signal });
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
    return j;
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", onAbort); }
}
async function nowStamp() { return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19); }
function resolveOut(config, saveTo, stamp, ext) {
  const dir = String(config.outputDir || DEFAULT_OUT_DIR).replace(/\/+$/, "");
  if (saveTo && /\.[a-z0-9]+$/i.test(saveTo)) return saveTo;
  if (saveTo) return `${saveTo.replace(/\/+$/, "")}/${stamp}${ext}`;
  return `${dir}/workbuddy-${stamp}${ext}`;
}
async function toDataUrl(ctx, input, signal) {
  if (!input) return "";
  if (/^data:/i.test(input)) return input;
  if (/^https?:\/\//i.test(input)) {
    const r = await fetch(input, { signal });
    const b = Buffer.from(await r.arrayBuffer());
    const mt = r.headers.get("content-type") || "image/png";
    return `data:${mt};base64,${b.toString("base64")}`;
  }
  const read = ctx?.files?.read || ctx?.workspace?.read;
  if (!read) throw new Error("无法读取工作区参考图，请传 http(s) 网址或 data URL");
  const data = await read(input, signal);
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return `data:${mimeOf(input)};base64,${b.toString("base64")}`;
}
function mimeOf(p) { const e = extname(String(p)).toLowerCase(); return e === ".jpg" || e === ".jpeg" ? "image/jpeg" : e === ".webp" ? "image/webp" : "image/png"; }
async function saveBinary(ctx, rel, url, signal) {
  const write = ctx?.files?.write || ctx?.workspace?.write;
  if (!write) throw new Error("宿主没有提供文件写入能力，无法保存生成结果");
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`下载产物失败：HTTP ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  const bytes = b.length;
  await write(rel, b, signal);
  return { path: rel, mimeType: r.headers.get("content-type") || "application/octet-stream", bytes };
}
function pickModel(list, id, tag) {
  const rows = Array.isArray(list) ? list : [];
  if (id) { const hit = rows.find((m) => m.id === id); if (hit) return hit; throw new Error(`模型 ${id} 不在可用列表里，请先调用 wbPortMediaModels`); }
  const hit = rows.find((m) => (m.tags || []).includes(tag)) || rows[0];
  if (!hit) throw new Error("没有可用模型");
  return hit;
}
async function waitTask(config, taskId, signal, onUpdate) {
  const start = Date.now();
  while (Date.now() - start < VIDEO_TIMEOUT_MS) {
    signal?.throwIfAborted();
    const r = await callProxy(config, "/v1/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId }) }, signal);
    onUpdate?.({ taskId, status: r.status || "running" });
    if (r.done) return r;
    await sleep(5000);
  }
  throw new Error("生成超时，请稍后用任务 id 查询");
}
// ToonFlow 后端端口：desktopRuntime.json 的 port 字段；探测不到再扫常见端口。
async function findToonflowPort() {
  const runtimeFiles = [
    process.env.TOONFLOW_RUNTIME_JSON,
    join(process.env.PROGRAMFILES || "C:\\Program Files", "Toonflow", "app", "Resources", "desktopRuntime.json"),
    join(process.env.LOCALAPPDATA || "", "Programs", "Toonflow", "app", "Resources", "desktopRuntime.json"),
  ].filter(Boolean);
  for (const f of runtimeFiles) {
    try {
      const j = JSON.parse(await readFile(f, "utf8"));
      const p = Number(j?.port || 0);
      if (p > 0) return p;
    } catch { /* 继续 */ }
  }
  const envPort = Number(process.env.TOONFLOW_PORT || process.env.TF_PORT || 0);
  const candidates = [envPort, 10486, 12050, 12377, 5173, 3000].filter((p) => p > 0);
  for (const p of candidates) {
    try {
      const r = await tfCall(p, "GET", "/api/settings/get");
      if (r.status === 200) return p;
    } catch { /* 继续 */ }
  }
  return 0;
}
async function tfCall(port, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-toonflow-desktop": "1",
      "x-toonflow-workspace": "1",
      Origin: `http://127.0.0.1:${port}`,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 200) }; }
  return { status: res.status, body: j };
}

/* ============================ 工具 schema ============================ */
const configSchema = z.object({
  proxyUrl: z.string().trim().min(1).max(2048).default(DEFAULT_PROXY),
  outputDir: z.string().trim().min(1).max(1024).default(DEFAULT_OUT_DIR),
  autoStart: z.boolean().default(true),
}).partial().default({});
const relPath = z.string().trim().min(1).max(1024).refine((v) => !/^[\/]|[:\u0000-\u001f]/.test(v) && v.split(/[\\/]/).every((s) => s && s !== "." && s !== ".."), "必须是工作区内的相对路径");
const emptyParams = z.strictObject({}).strict();
const setupParams = z.strictObject({ force: z.boolean().optional().describe("已存在同名供应商时强制覆盖") }).strict();
const addAccountParams = z.strictObject({
  region: z.enum(["cn", "global"]).optional().describe("国内版 cn（默认）或国际版 global"),
  loginId: z.string().trim().min(3).max(80).optional().describe("上一次发起登录返回的 loginId，带上表示继续等待"),
  waitSeconds: z.number().int().min(0).max(120).optional().describe("等待登录完成的秒数，默认 60"),
}).strict();
const imageParams = z.strictObject({
  prompt: z.string().trim().min(1).max(4000).describe("画面描述"),
  model: z.string().trim().min(1).max(128).optional().describe("模型 id，缺省用第一个文生图模型"),
  size: z.string().trim().regex(/^[1-9]\d{1,4}x[1-9]\d{1,4}$/).optional().describe("尺寸，如 1024x1024"),
  image: z.string().trim().min(1).max(11000000).optional().describe("参考图：工作区路径、http(s) 网址或 data URL"),
  saveTo: relPath.optional().describe("保存到工作区的相对路径"),
}).strict();
const videoParams = z.strictObject({
  prompt: z.string().trim().min(1).max(2500).describe("画面描述"),
  model: z.string().trim().min(1).max(128).optional().describe("视频模型 id"),
  seconds: z.number().int().min(1).max(15).optional().describe("时长（秒），须落在模型支持区间"),
  resolution: z.string().trim().min(1).max(32).optional().describe("分辨率档位，如 720P"),
  aspectRatio: z.string().trim().min(1).max(16).optional().describe("画面比例，如 16:9"),
  negativePrompt: z.string().trim().max(2500).optional().describe("反向提示词"),
  enableAudio: z.boolean().optional().describe("是否带声音，默认 true"),
  image: z.string().trim().min(1).max(11000000).optional().describe("首帧图，给了就是图生视频"),
  lastImage: z.string().trim().min(1).max(11000000).optional().describe("尾帧图"),
  saveTo: relPath.optional().describe("保存到工作区的相对路径"),
}).strict();

/* ============================ 工具导出 ============================ */
const EFFORT_KEYS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
// ToonFlow 的 reasoningEfforts 是 {档位: 接口值} 的 partialRecord，不是数组。
function toEfforts(raw) {
  if (!raw) return undefined;
  const pairs = Array.isArray(raw)
    ? raw.map((x) => (typeof x === "string" ? [x, x] : x && typeof x === "object" ? [x.id || x.value || x.key || x.label, x.value || x.api || x.id || x.label] : null)).filter(Boolean)
    : typeof raw === "object" ? Object.entries(raw) : [];
  const out = {};
  for (const [k, v] of pairs) if (k && EFFORT_KEYS.has(String(k))) out[String(k)] = String(v ?? k);
  return Object.keys(out).length ? out : undefined;
}
const TOOL_DEFS = [
  {
    name: "wbPortSetup",
    label: "WorkBuddy 一键配置",
    description: "初始化 WorkBuddy：发现本机凭据、启动内置本地服务，并把对话模型供应商写进 Toonflow 设置。装完第一次用跑一次即可。",
    promptSnippet: "初始化 WorkBuddy 本地服务并把对话模型写进 Toonflow 供应商。",
    promptGuidelines: [
      "用户第一次用、或报「没有可用账号 / 连不上服务」时调用。",
      "它会把 WorkBuddy 对话模型写进「设置 → 模型供应商」，之后用户直接选模型即可。",
      "只做配置，不消耗积分。",
    ],
    parameters: setupParams,
    executionMode: "sequential",
    async execute(args, ctx, signal, onUpdate) {
      const srv = await bootServer(portFromUrl(proxyUrl(configOf(ctx))));
      const d = await discoverCredentials();
      await persistCredentials(d.creds);
      const count = await POOL.scan(d.creds);
      const lines = [`本地服务：${srv.ok ? `http://127.0.0.1:${srv.port}（${srv.own ? "内置" : "复用"}）` : `未启动（${srv.error || "未知原因"}）`}`, `凭据来源：${d.sources.join("、") || "无"}`, `可用账号：${count} 个`];
      d.notes.forEach((n) => lines.push(`- ${n}`));
      if (count) { const acc = POOL.active(); if (acc) await refreshCredits(acc, true); lines.push(`积分合计：${POOL.snapshot().totalCredits}`); }
      if (!srv.ok || !count) {
        lines.push("", "没能自动完成。请确认：① 本机装过并登录 WorkBuddy 桌面端；② 或设置环境变量 CODEBUDDY_AUTH_TOKEN；③ 端口冲突可改插件配置里的「本地服务地址」。");
        return { content: [{ type: "text", text: lines.join("\n") }], details: { server: srv, accounts: count, notes: d.notes } };
      }
      const tfPort = await findToonflowPort();
      if (!tfPort) {
        lines.push("", `没找到 Toonflow 后端端口，请手动在「设置 → 模型供应商」新增 OpenAI 兼容供应商：apiUrl ${proxyUrl(configOf(ctx))}（apiKey 随便填）。`);
        return { content: [{ type: "text", text: lines.join("\n") }], details: { server: srv, tfPort: 0, accounts: count } };
      }
      const models = await callProxy(configOf(ctx), "/v1/models", { timeoutMs: 60000 }, signal);
      const rows = Array.isArray(models.data) ? models.data : [];
      if (!rows.length) { lines.push("", "本地服务没有拿到对话模型，稍后再试一次 wbPortSetup。"); return { content: [{ type: "text", text: lines.join("\n") }], details: { server: srv, tfPort, models: 0 } }; }
      const got = await tfCall(tfPort, "GET", "/api/settings/get");
      if (got.status !== 200) { lines.push("", `读 Toonflow 设置失败（HTTP ${got.status}），请手动配置。`, `apiUrl：${proxyUrl(configOf(ctx))}`); return { content: [{ type: "text", text: lines.join("\n") }], details: { server: srv, tfPort, settings: got.status } }; }
      const cfg = got.body?.data || got.body || {};
      const list = Array.isArray(cfg.customProviders) ? cfg.customProviders.slice() : [];
      const idx = list.findIndex((p) => String(p?.id || "").toLowerCase() === PROVIDER_ID);
      if (idx >= 0 && !args.force) lines.push("", "Toonflow 里已经有 workbuddy 供应商，已更新模型清单（要强制重建传 force=true）。");
      const provider = { id: PROVIDER_ID, label: "WorkBuddy", apiKey: "no-key", apiUrl: proxyUrl(configOf(ctx)), protocol: "openai-completions", models: rows.map((m) => ({
                id: m.id,
                label: m.label || m.name || m.id,
                name: m.name || m.id,
                contextWindow: m.contextWindow || undefined,
                maxOutputTokens: m.maxOutputTokens || undefined,
                reasoningEfforts: toEfforts(m.reasoningEfforts),
              })) };
      if (idx >= 0) list[idx] = { ...list[idx], ...provider }; else list.push(provider);
      cfg.customProviders = list;
      const saved = await tfCall(tfPort, "PUT", "/api/settings/save", { settings: cfg });
      lines.push("", `已写入 Toonflow：workbuddy 供应商，${provider.models.length} 个模型（${saved.status === 200 ? "保存成功" : `保存返回 ${saved.status}`}）`, "去「设置 → 模型供应商 → WorkBuddy」挑模型就能对话了。");
      return { content: [{ type: "text", text: lines.join("\n") }], details: { server: srv, tfPort, models: provider.models.length, saved: saved.status, notes: d.notes } };
    },
  },
  {
    name: "wbPortAddAccount",
    label: "WorkBuddy 加账号",
    description: "往 WorkBuddy 账号池加新账号（扫码登录）。不传 loginId 返回登录链接；用户用目标账号登录后带 loginId 再调一次即可入池。",
    promptSnippet: "通过扫码登录往 WorkBuddy 账号池添加账号。",
    promptGuidelines: [
      "用户说「加个账号 / 再来一个号 / 额度不够换号」时用这个。",
      "第一次不带 loginId：把返回的链接原样给用户，让他用要添加的那个号登录。",
      "用户说登录好了，带 loginId 再调一次；返回 pending 就让他稍后再调。",
      "整个过程不消耗积分。",
    ],
    parameters: addAccountParams,
    executionMode: "sequential",
    async execute(args, ctx, signal) {
      await ensureCreds();
      const region = args.region || "cn";
      if (!args.loginId) {
        const st = await oauthStart(region);
        if (!st.ok) return { content: [{ type: "text", text: `发起登录失败：${st.message || "未知原因"}` }], details: { ok: false } };
        return {
          content: [{ type: "text", text: [
            `请用要添加的那个账号在浏览器打开下面的链接并完成登录（${region === "global" ? "国际版" : "国内版"}，10 分钟内有效）：`,
            st.authUrl, "", `登录会话：${st.loginId}`, "登录完成后回来告诉我，我会自动把账号加进池子。",
          ].join("\n") }],
          details: { ok: true, state: "waiting", authUrl: st.authUrl, loginId: st.loginId, region },
        };
      }
      const r = await oauthCommit(args.loginId, args.waitSeconds ?? 60, signal);
      return {
        content: [{ type: "text", text: r.state === "pending" ? r.message : r.ok ? `已加入账号池（新增 ${r.added} 个）` : `入池失败：${r.message}` }],
        details: r,
      };
    },
  },
  {
    name: "wbPortStatus",
    label: "WorkBuddy 状态",
    description: "查看本地服务端口、账号数、凭据来源和当前账号积分。只读，不消耗积分。",
    promptSnippet: "查看 WorkBuddy 本地服务与账号池状态。",
    parameters: emptyParams,
    executionMode: "parallel",
    async execute(args, ctx, signal) {
      const srv = await bootServer(portFromUrl(proxyUrl(configOf(ctx))));
      const snap = POOL.snapshot();
      const acc = POOL.active();
      if (acc) await refreshCredits(acc).catch(() => {});
      const d = await discoverCredentials();
      return {
        content: [{ type: "text", text: [
          `本地服务：${srv.ok ? `http://127.0.0.1:${srv.port}（${srv.own ? "内置" : "复用"}）` : `未启动（${srv.error || "未知原因"}）`}`,
          `账号数：${snap.accounts}（启用 ${snap.enabled}）`,
          `当前账号：${acc?.nickname || acc?.uid || "无"}`,
          `剩余积分：${acc?.credits ?? 0}　账号池合计：${snap.totalCredits}`,
          `凭据来源：${d.sources.join("、") || "无"}`,
        ].join("\n") }],
        details: { server: srv, ...snap, current: acc ? { uid: acc.uid, nickname: acc.nickname, credits: acc.credits, region: acc.region } : null, sources: d.sources },
      };
    },
  },
  {
    name: "wbPortCredits",
    label: "WorkBuddy 积分",
    description: "查询 WorkBuddy 当前账号剩余积分、到期时间和账号池合计。只读，不消耗积分。",
    promptSnippet: "查询 WorkBuddy 剩余积分与账号池合计。",
    parameters: emptyParams,
    executionMode: "parallel",
    async execute(args, ctx, signal) {
      await ensureCreds();
      const body = await callProxy(configOf(ctx), "/v1/media/balance", { timeoutMs: 45000 }, signal);
      if (!body.ok) throw new Error(body.message || "查询积分失败");
      return {
        content: [{ type: "text", text: [
          `当前账号：${body.nickname || body.uid}（${body.region === "global" ? "国际区" : "国内区"}）`,
          `剩余积分：${body.credits}${body.cycleEnd ? `　最近到期：${body.cycleEnd}` : ""}`,
          `账号池合计：${body.poolCredits}（${body.accounts} 个账号）`,
        ].join("\n") }],
        details: body,
      };
    },
  },
  {
    name: "wbPortMediaModels",
    label: "WorkBuddy 媒体模型",
    description: "列出 WorkBuddy 当前可用的图片与视频模型，含能力标签、时长区间和分辨率档位。只读，不消耗积分。",
    promptSnippet: "列出 WorkBuddy 可用的图片与视频模型及其能力。",
    parameters: emptyParams,
    executionMode: "parallel",
    async execute(args, ctx, signal) {
      await ensureCreds();
      const acc = pickAccount();
      const body = await mediaModelsOf(acc, true);
      const fmt = (m) => {
        const vg = m.videoGeneration || {};
        const mult = m.multiplier != null ? `　${m.multiplier.toFixed(2)}x` : "";
        return `- ${m.id}（${(m.tags || []).join("、")}）${mult}${vg.maxSeconds ? `　${vg.minSeconds}-${vg.maxSeconds} 秒　${(vg.resolutions || []).join("/")}` : ""}`;
      };
      return {
        content: [{ type: "text", text: ["图片模型：", ...body.image.map(fmt), "", "视频模型：", ...body.video.map(fmt)].join("\n") }],
        details: body,
      };
    },
  },
  {
    name: "wbPortDrawImage",
    label: "WorkBuddy 画图",
    description: "用 WorkBuddy 账号池生成图片（文生图 / 给参考图即图生图），结果保存到工作区。同步调用，通常十几秒到一分钟。",
    promptSnippet: "通过 WorkBuddy 生成图片并存到工作区。",
    promptGuidelines: [
      "想指定模型先调用 wbPortMediaModels 查真实 id，不要凭印象填。",
      "给了参考图就是图生图；参考图可以是工作区路径、网址或 data URL。",
      "返回的是工作区相对路径，交给用户时用这个路径，不要贴签名链接。",
    ],
    parameters: imageParams,
    executionMode: "sequential",
    async execute(args, ctx, signal) {
      const config = configOf(ctx);
      await ensureCreds();
      const wantsEdit = Boolean(args.image);
      const acc = pickAccount();
      const catalog = await mediaModelsOf(acc);
      const model = pickModel(catalog.image, args.model, wantsEdit ? "image-to-image" : "text-to-image");
      const size = args.size || "1024x1024";
      const request = { model: model.id, prompt: args.prompt, size };
      if (wantsEdit) request.image = await toDataUrl(ctx, args.image, signal);
      const outRel = resolveOut(config, args.saveTo, await nowStamp(), ".png");
      const body = await callProxy(config, "/v1/images/generations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request), timeoutMs: IMAGE_TIMEOUT_MS }, signal);
      const urls = resultUrls(body.urls || body.data || body.images || (body.image ? [body.image] : []));
      if (!urls.length) throw new Error(body.message || "上游没有返回图片地址");
      const saved = [];
      for (let i = 0; i < urls.length; i += 1) {
        const rel = urls.length === 1 ? outRel : outRel.replace(/(\.[a-z0-9]+)$/i, `-${i + 1}$1`);
        saved.push(await saveBinary(ctx, rel, urls[i], signal));
      }
      return {
        content: [{ type: "text", text: [
          `模型：${model.id}　尺寸：${size}${body.credit != null ? `　消耗：${body.credit} 积分` : ""}`,
          ...saved.map((f) => `工作区文件：${f.path}（${(f.bytes / 1024).toFixed(0)} KB）`),
        ].join("\n") }],
        details: { model: model.id, size, credit: body.credit ?? null, files: saved },
      };
    },
  },
  {
    name: "wbPortDrawVideo",
    label: "WorkBuddy 出视频",
    description: "用 WorkBuddy 账号池生成视频（文生视频 / 给首帧即图生视频）。异步任务，工具内部轮询到完成再返回，通常一分钟以上。",
    promptSnippet: "通过 WorkBuddy 生成视频并保存为 mp4。",
    promptGuidelines: [
      "这是异步长任务，先告诉用户大概要等多久。",
      "时长必须落在模型支持区间内；不确定先用 wbPortMediaModels 查。",
      "给了首帧图就是图生视频，此时不传比例，比例由首帧决定。",
      "产物是工作区里的 mp4 相对路径。",
    ],
    parameters: videoParams,
    executionMode: "sequential",
    async execute(args, ctx, signal, onUpdate) {
      const config = configOf(ctx);
      await ensureCreds();
      const acc = pickAccount();
      const catalog = await mediaModelsOf(acc);
      const wantTag = args.image ? "image-to-video" : "text-to-video";
      const model = pickModel(catalog.video, args.model, wantTag);
      const vg = model.videoGeneration || {};
      const minSeconds = Number(vg.minSeconds || 1), maxSeconds = Number(vg.maxSeconds || 15);
      let seconds = Number(args.seconds || vg.defaultSeconds || 5);
      if (seconds < minSeconds || seconds > maxSeconds) throw new Error(`时长必须在 ${minSeconds} 到 ${maxSeconds} 秒之间（模型 ${model.id}），收到 ${seconds}`);
      let resolution = args.resolution;
      const allowed = Array.isArray(vg.resolutions) ? vg.resolutions : [];
      if (resolution && allowed.length) resolution = allowed.find((r) => String(r).toLowerCase() === String(resolution).toLowerCase()) || vg.defaultResolution || allowed[0];
      else if (!resolution) resolution = vg.defaultResolution || allowed[0] || undefined;
      const request = { model: model.id, prompt: args.prompt, seconds, resolution, aspectRatio: args.image ? undefined : args.aspectRatio, negativePrompt: args.negativePrompt, enableAudio: args.enableAudio !== false };
      if (args.image) request.image = await toDataUrl(ctx, args.image, signal);
      if (args.lastImage) request.last_image_url = await toDataUrl(ctx, args.lastImage, signal);
      const outRel = resolveOut(config, args.saveTo, await nowStamp(), ".mp4");
      const submit = await callProxy(config, "/v1/videos/generations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...request, wait: false }), timeoutMs: 120000 }, signal);
      const taskId = submit.taskId;
      if (!taskId) throw new Error(submit.message || "视频任务未受理：上游没有返回 taskId");
      const body = await waitTask(config, taskId, signal, onUpdate);
      const urls = body.urls || [];
      if (!urls.length) throw new Error(`视频任务未完成：${body.status || "unknown"}（任务 ${taskId}）`);
      const saved = [];
      for (let i = 0; i < urls.length; i += 1) {
        const rel = urls.length === 1 ? outRel : outRel.replace(/(\.[a-z0-9]+)$/i, `-${i + 1}$1`);
        saved.push(await saveBinary(ctx, rel, urls[i], signal));
      }
      return {
        content: [{ type: "text", text: [
          `模型：${model.id}　${seconds} 秒　${resolution || "默认分辨率"}${body.credit != null ? `　消耗：${body.credit} 积分` : ""}`,
          `任务：${taskId}`, ...saved.map((f) => `工作区文件：${f.path}（${(f.bytes / 1024 / 1024).toFixed(2)} MB）`),
        ].join("\n") }],
        details: { model: model.id, seconds, resolution: resolution || null, taskId, credit: body.credit ?? null, files: saved },
      };
    },
  },
  {
    name: "wbPortPool",
    label: "WorkBuddy 账号池管理",
    description: "查看账号池、启用/停用账号、切换当前账号、刷新积分。只读查询不消耗积分；切换与刷新也不会消耗积分。",
    promptSnippet: "管理 WorkBuddy 账号池：列出账号、启停、切换、刷新额度。",
    promptGuidelines: [
      "用户说「看账号池 / 停用这个号 / 换到那个号 / 刷新积分」时用。",
      "先用 action=list 看账号 id，再传 accountId 做 toggle/activate/refresh。",
      "被停用的账号不会被自动挑中；冷却中的账号会临时跳过。",
    ],
    parameters: z.strictObject({
      action: z.enum(["list", "toggle", "activate", "refresh"]).describe("操作：list 列出 / toggle 启停 / activate 设为当前 / refresh 刷新积分"),
      accountId: z.string().trim().min(1).max(64).optional().describe("账号 id，来自 list 结果；toggle/activate 必填"),
    }).strict(),
    executionMode: "sequential",
    async execute(args, ctx, signal) {
      await ensureCreds();
      if (args.action === "list") {
        const acc = POOL.active();
        if (acc) await refreshCredits(acc).catch(() => {});
        const snap = POOL.snapshot();
        return {
          content: [{ type: "text", text: [
            `账号池：${snap.accounts} 个（启用 ${snap.enabled}）　合计积分：${snap.totalCredits}`,
            "",
            ...snap.rows.map((a) => `- ${a.id} ${a.nickname || a.uid || "(未命名)"}　${a.region}　${a.enabled ? "启用" : "停用"}${a.id === acc?.id ? "　← 当前" : ""}　积分 ${a.credits}${a.cooldownUntil > Date.now() ? `　冷却至 ${new Date(a.cooldownUntil).toLocaleString()}` : ""}`),
          ].join("\n") }],
          details: { ...snap, activeId: acc?.id || "" },
        };
      }
      if (args.action === "refresh") {
        const acc = args.accountId ? POOL.accounts.find((a) => a.id === args.accountId) : POOL.active();
        if (!acc) throw new Error("账号不存在");
        await refreshCredits(acc, true);
        return { content: [{ type: "text", text: `账号 ${acc.id} 积分已刷新：${acc.credits}` }], details: { id: acc.id, credits: acc.credits } };
      }
      const acc = POOL.accounts.find((a) => a.id === args.accountId);
      if (!acc) throw new Error("账号不存在，请先 action=list 查看 id");
      if (args.action === "toggle") acc.enabled = !acc.enabled;
      if (args.action === "activate") { acc.enabled = true; POOL.activeId = acc.id; acc.cooldownUntil = 0; }
      await POOL.save();
      return { content: [{ type: "text", text: `账号 ${acc.id} 已${args.action === "toggle" ? (acc.enabled ? "启用" : "停用") : "设为当前"}。` }], details: { id: acc.id, enabled: acc.enabled, activeId: POOL.activeId } };
    },
  },
];

let RUNTIME_CONFIG = {};
function configOf(ctx) { return { ...configSchema.parse(RUNTIME_CONFIG), ...(ctx?.config || {}) }; }

const S = {
  validateConfig(raw) {
    RUNTIME_CONFIG = configSchema.parse(raw ?? {});
    if (RUNTIME_CONFIG.autoStart !== false) bootServer(portFromUrl(RUNTIME_CONFIG.proxyUrl));
    return RUNTIME_CONFIG;
  },
  createTools(context) {
    RUNTIME_CONFIG = configSchema.parse(context?.config ?? RUNTIME_CONFIG ?? {});
    const base = context || {};
    return TOOL_DEFS.map((def) => ({
      name: def.name,
      label: def.label,
      description: def.description,
      promptSnippet: def.promptSnippet,
      promptGuidelines: def.promptGuidelines,
      parameters: z.toJSONSchema(def.parameters, { io: "input", target: "draft-07" }),
      executionMode: def.executionMode,
      async execute(first, second, third, fourth) {
        // 宿主调用约定不完全统一：参数可能在第一位，也可能在第二位（第一位是上下文）。
        // 用 schema 试解析，谁匹配用谁。
        let args;
        for (const cand of [first, second]) {
          if (cand && typeof cand === "object") {
            const parsed = def.parameters.safeParse(cand);
            if (parsed.success) { args = parsed.data; break; }
          }
        }
        if (args === undefined) args = def.parameters.parse(first);
        const ctxCandidates = [third, second].filter((c) => c && typeof c === "object");
        const ctxObj = ctxCandidates.find((c) => c.config || c.files || c.workspace || c.signal) || {};
        const signal = ctxObj.signal || (typeof third?.throwIfAborted === "function" ? third : undefined) || (typeof second?.throwIfAborted === "function" ? second : undefined);
        const onUpdate = typeof fourth === "function" ? fourth : (typeof third === "function" ? third : undefined);
        const ctx = {
          config: { ...RUNTIME_CONFIG, ...(ctxObj.config || {}) },
          files: base.files || ctxObj.files || context?.files,
          workspace: base.workspace || ctxObj.workspace || context?.workspace,
        };
        return def.execute(args, ctx, signal, onUpdate);
      },
    }));
  },
};

export default S;
