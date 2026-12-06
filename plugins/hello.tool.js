/*! manjuTool:{"name":"hello","version":"1.0.0","label":"Hello 工具","desc":"示例工具插件：装完能在插件页点开它。","author":"you","tags":["示例","工具"]} */
/**
 * 工具插件的最小骨架。
 *
 * 契约（看 core/plugins.js 与渲染层怎么调）：
 *   - 文件必须 `export default` 一个对象；
 *   - 第一行必须是 `/*! manjuTool:{...} *\/` 元数据，name 与文件名主干一致；
 *   - run() 拿到参数，返回 { ok, text } 之类的结构就会显示在插件页。
 *
 * 复制成 plugins/<你的名字>.tool.js 再改。
 */
export default {
  label: 'Hello 工具',
  desc: '示例：把输入原样返回，大写可选。',
  params: {
    text: '要处理的文字',
    upper: '要不要转大写（true/false）',
  },
  run: async (a = {}) => {
    const text = String(a.text ?? 'hello')
    const upper = a.upper === true || a.upper === 'true'
    return { ok: true, text: upper ? text.toUpperCase() : text }
  },
}
