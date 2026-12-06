/*! toonflowTool:{"name":"freeChatConnect","version":"0.1.0","displayName":"免费对话连接","description":"通过官方网页扫码登录元宝和豆包，把免费对话能力接入 Toonflow 的 OpenAI 兼容供应商。","prompt":"免费对话连接插件把元宝和豆包免费网页对话暴露为 Agent 子模型工具。Agent 主模型必须使用 WorkBuddy 等支持工具调用的模型；需要豆包或元宝回答时调用 freeChatAsk，不要选择 freechat provider 作为 Agent 主模型。首次调用 freeChatSetup 启动服务；用户要扫码登录时调用 freeChatLogin；登录或连接异常时调用 freeChatStatus；用户要退出登录时调用 freeChatLogout。可选的 freechat provider 仅用于直接对话，不具备 Agent 工具调用能力。不要声称支持付费 API、账号池、自动签到或验证码绕过。","author":"localWorkspace","github":"","components":[],"configRules":[{"type":"input","field":"proxyUrl","title":"本地 OpenAI 兼容服务","value":"http://127.0.0.1:8391","props":{"placeholder":"http://127.0.0.1:8391"}},{"type":"inputNumber","field":"browserPort","title":"浏览器调试端口","value":9333,"props":{"min":1024,"max":65535,"step":1}},{"type":"input","field":"browserProfile","title":"独立浏览器配置目录","value":"~/.toonflow-free-chat/browser","props":{"placeholder":"~/.toonflow-free-chat/browser"}},{"type":"inputNumber","field":"chatTimeoutSeconds","title":"单次对话超时（秒）","value":180,"props":{"min":30,"max":600,"step":30}}]} */
import { z } from "toonflow:tool-zod";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const HOME = process.env.HOME || process.env.USERPROFILE || homedir();
const DATA_DIR = join(HOME, ".toonflow-free-chat");
const PORT_FILE = join(DATA_DIR, "port.txt");
const MODE_FILE = join(DATA_DIR, "browser-mode.txt");
const DEFAULT_PROXY = "http://127.0.0.1:8391";
const DEFAULT_PROFILE = join(DATA_DIR, "browser");
const YUANBAO_URL = "https://yuanbao.tencent.com/";
const DOUBAO_URL = "https://www.doubao.com/chat/";
const PROVIDER_ID = "freechat";
const YUANBAO_MODEL_ID = "yuanbao-free";
const DOUBAO_MODEL_ID = "doubao-free";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};
const emptyParams = z.object({}).strict();
const providerParams = z.object({ provider: z.enum(["yuanbao", "doubao"]).default("yuanbao") }).strict();
const askParams = z.object({
  provider: z.enum(["yuanbao", "doubao"]).default("doubao"),
  prompt: z.string().trim().min(1).max(100000),
  systemPrompt: z.string().trim().max(20000).optional(),
}).strict();
const loginParams = z.object({
  provider: z.enum(["yuanbao", "doubao"]).default("yuanbao"),
  waitSeconds: z.number().int().min(0).max(180).default(0),
}).strict();
const configSchema = z.object({
  proxyUrl: z.string().trim().min(1).max(2048).default(DEFAULT_PROXY),
  browserPort: z.number().int().min(1024).max(65535).default(9333),
  browserProfile: z.string().trim().min(1).max(1024).default(DEFAULT_PROFILE),
  chatTimeoutSeconds: z.number().int().min(30).max(600).default(180),
}).strict();

let CONFIG = configSchema.parse({});
let chatQueue = Promise.resolve();
let browserProcess = null;
let browserMode = "";

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function expandHome(path) {
  const text = String(path || DEFAULT_PROFILE);
  if (text === "~") return HOME;
  if (text.startsWith("~/") || text.startsWith("~\\")) return join(HOME, text.slice(2));
  return resolve(text);
}

function proxyPort(url) {
  const match = String(url || "").match(/^https?:\/\/[^/:]+:(\d+)/i);
  return match ? Number(match[1]) : 8391;
}

function edgeExecutable() {
  if (process.env.FREE_CHAT_EDGE) return process.env.FREE_CHAT_EDGE;
  const candidates = process.platform === "win32"
    ? [
        join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
        join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
      ]
    : process.platform === "darwin"
      ? ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
      : ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/opt/google/chrome/chrome"];
  return candidates.find((path) => existsSync(path)) || "";
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message || "CDP 调用失败"));
      else pending.resolve(message.result || {});
    });
    socket.addEventListener("close", () => {
      for (const pending of this.pending.values()) pending.reject(new Error("浏览器调试连接已关闭"));
      this.pending.clear();
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolvePromise, reject) => {
      socket.addEventListener("open", resolvePromise, { once: true });
      socket.addEventListener("error", () => reject(new Error("无法连接浏览器调试端口")), { once: true });
    });
    return new CdpClient(socket);
  }

  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.call("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "页面脚本执行失败");
    }
    return result.result?.value;
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // 已关闭的连接无需处理。
    }
  }
}

async function cdpJson(port, path, method = "GET") {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function browserReady(port) {
  try {
    const version = await cdpJson(port, "/json/version");
    return Boolean(version.webSocketDebuggerUrl);
  } catch {
    return false;
  }
}

async function readBrowserMode() {
  try {
    return (await readFile(MODE_FILE, "utf8")).trim();
  } catch {
    return browserMode;
  }
}

async function launchBrowser(config = CONFIG, minimized = true) {
  const executable = edgeExecutable();
  if (!executable) throw new Error("未找到 Microsoft Edge。请安装 Edge 或设置 FREE_CHAT_EDGE 为浏览器可执行文件路径");
  const profile = expandHome(config.browserProfile);
  await mkdir(profile, { recursive: true });
  const args = [
    `--remote-debugging-port=${config.browserPort}`,
    `--remote-debugging-address=127.0.0.1`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (minimized) args.push("--start-minimized");
  else args.push("--new-window");
  args.push(YUANBAO_URL);
  browserProcess = spawn(executable, args, { detached: true, stdio: "ignore" });
  browserProcess.unref();
  browserMode = minimized ? "hidden" : "visible";
  await writeFile(MODE_FILE, browserMode, "utf8").catch(() => {});
  const until = Date.now() + 12000;
  while (Date.now() < until) {
    if (await browserReady(config.browserPort)) return;
    await sleep(250);
  }
  throw new Error(`Edge 启动后未开放调试端口 ${config.browserPort}`);
}

async function closeBrowser(config = CONFIG) {
  if (!(await browserReady(config.browserPort))) {
    browserMode = "";
    await writeFile(MODE_FILE, "stopped", "utf8").catch(() => {});
    return;
  }
  try {
    const version = await cdpJson(config.browserPort, "/json/version");
    const browser = await CdpClient.connect(version.webSocketDebuggerUrl);
    try {
      await browser.call("Browser.close");
    } finally {
      browser.close();
    }
  } catch {
    // 浏览器已关闭时无需处理。
  }
  const until = Date.now() + 5000;
  while (Date.now() < until && (await browserReady(config.browserPort))) await sleep(200);
  browserMode = "";
  await writeFile(MODE_FILE, "stopped", "utf8").catch(() => {});
}

async function setBrowserWindowState(config, state) {
  if (!(await browserReady(config.browserPort))) return;
  const target = (await pageTargets(config.browserPort))[0];
  if (!target) return;
  const version = await cdpJson(config.browserPort, "/json/version");
  const browser = await CdpClient.connect(version.webSocketDebuggerUrl);
  try {
    const { windowId } = await browser.call("Browser.getWindowForTarget", { targetId: target.id });
    await browser.call("Browser.setWindowBounds", { windowId, bounds: { windowState: state } });
    browserMode = state === "minimized" ? "hidden" : "visible";
    await writeFile(MODE_FILE, browserMode, "utf8").catch(() => {});
  } finally {
    browser.close();
  }
}

async function pageTargets(port = CONFIG.browserPort) {
  const targets = await cdpJson(port, "/json/list");
  return targets.filter((target) => target.type === "page");
}

function siteUrl(host) {
  return host.includes("doubao.com") ? DOUBAO_URL : YUANBAO_URL;
}

async function ensureBrowser(config = CONFIG, host = "yuanbao.tencent.com", minimized = true) {
  if (!(await browserReady(config.browserPort))) await launchBrowser(config, minimized);
  let target = (await pageTargets(config.browserPort)).find((item) => item.url.includes(host));
  if (!target) {
    target = await cdpJson(config.browserPort, `/json/new?${encodeURIComponent(siteUrl(host))}`, "PUT");
  }
  if (!target) throw new Error(`未能打开 ${host}`);
  return target;
}

async function withPage(config = CONFIG, host = "yuanbao.tencent.com", show = false) {
  const target = await ensureBrowser(config, host, !show);
  const client = await CdpClient.connect(target.webSocketDebuggerUrl);
  try {
    await client.call("Runtime.enable");
    if (show) {
      await setBrowserWindowState(config, "normal");
      await client.call("Page.bringToFront");
    }
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      try {
        if (await client.evaluate(`document.readyState !== 'loading' && location.hostname === ${JSON.stringify(host)}`)) return client;
      } catch {
        // 页面导航期间执行上下文会短暂不可用。
      }
      await sleep(250);
    }
    throw new Error(`等待 ${host} 页面加载超时`);
  } catch (error) {
    client.close();
    throw error;
  }
}

async function ensureHiddenBrowser(config, host) {
  if (!(await browserReady(config.browserPort))) {
    await launchBrowser(config, true);
    return;
  }
  if ((await readBrowserMode()) !== "hidden") {
    const client = await withPage(config, host, false);
    let state;
    try {
      state = await authState(client, host);
    } finally {
      client.close();
    }
    if (!state.loggedIn) throw new Error("请先调用 freeChatLogin 完成扫码登录，再进行 Agent 对话");
    await setBrowserWindowState(config, "minimized");
  }
}

async function authState(client, host = "yuanbao.tencent.com") {
  if (host.includes("doubao.com")) {
    return client.evaluate(`(() => {
      const loggedIn = localStorage.getItem('flow_web_has_login') === 'true';
      return { loggedIn, userType: loggedIn ? 'doubao-web' : '', nickName: '', anonymous: !loggedIn };
    })()`);
  }
  return client.evaluate(`(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("LOCAL_AUTH_INFO_KEY_")) continue;
      try {
        const auth = JSON.parse(localStorage.getItem(key) || "null");
        if (!auth || typeof auth !== "object") continue;
        const anon = auth.AnonUser && auth.AnonUser.isAnon === true;
        const loggedIn = !anon && !!auth.userId && !String(auth.userId).startsWith("a_did_");
        return {
          loggedIn,
          userType: String(auth.userType || ""),
          nickName: loggedIn ? String(auth.nickName || "") : "",
          anonymous: !!anon || !loggedIn,
        };
      } catch {}
    }
    return { loggedIn: false, userType: "", nickName: "", anonymous: true };
  })()`);
}

async function openLoginDialog(client, host = "yuanbao.tencent.com") {
  if (host.includes("doubao.com")) {
    const opened = await client.evaluate(`(() => {
      const nodes = [...document.querySelectorAll('button, [role="button"], a, span, div')];
      const login = nodes.find((item) => (item.innerText || "").trim() === "登录" && item.getBoundingClientRect().width > 0);
      if (!login) return false;
      login.click();
      return true;
    })()`);
    if (!opened) throw new Error("未找到豆包网页登录按钮，请先在浏览器中手动点击登录");
    await sleep(700);
    const qr = await client.evaluate(`(() => {
      const nodes = [...document.querySelectorAll('*')].filter((item) => {
        const text = (item.innerText || "").replace(/\\s+/g, " ").trim();
        return text.includes("扫码登录") && text.includes("豆包/飞书");
      });
      const node = nodes.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length)[0];
      if (!node) return false;
      node.click();
      return true;
    })()`);
    if (!qr) throw new Error("未找到豆包扫码登录入口，请先在浏览器中手动选择扫码登录");
    await sleep(800);
    return;
  }
  const clicked = await client.evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button, [role="button"], a, span, div')];
    const node = nodes.find((item) => {
      const text = (item.innerText || "").trim();
      const rect = item.getBoundingClientRect();
      return text === "登录" && rect.width > 0 && rect.height > 0 && rect.top > 0 && rect.top < innerHeight;
    });
    if (!node) return false;
    node.click();
    return true;
  })()`);
  if (!clicked) throw new Error("未找到元宝网页登录按钮，请先在浏览器中手动点击登录");
  await sleep(800);
}

async function siteStatus(config, host) {
  const client = await withPage(config, host);
  try {
    const state = await authState(client, host);
    return { running: true, ...state, page: await client.evaluate("location.href") };
  } finally {
    client.close();
  }
}

async function browserStatus(config = CONFIG) {
  if (!(await browserReady(config.browserPort))) {
    const empty = { running: false, loggedIn: false, anonymous: true, nickName: "", page: "" };
    return { running: false, loggedIn: false, anonymous: true, nickName: "", page: "", yuanbao: empty, doubao: empty };
  }
  const yuanbao = await siteStatus(config, "yuanbao.tencent.com");
  const doubao = await siteStatus(config, "www.doubao.com");
  const mode = await readBrowserMode();
  return {
    running: true,
    mode,
    loggedIn: yuanbao.loggedIn || doubao.loggedIn,
    anonymous: !yuanbao.loggedIn && !doubao.loggedIn,
    nickName: yuanbao.nickName,
    page: yuanbao.page,
    yuanbao,
    doubao,
  };
}

function latestAiStateExpression(host = "yuanbao.tencent.com") {
  if (host.includes("doubao.com")) {
    return `(() => {
      const items = [...document.querySelectorAll('[data-testid="message_content"][data-message-id]:not([data-send-message-boundary]) [data-testid="message_text_content"]')];
      const last = items[items.length - 1];
      return {
        count: items.length,
        id: last?.closest('[data-message-id]')?.getAttribute('data-message-id') || '',
        text: last?.innerText || '',
        outputting: last?.getAttribute('data-streaming') === 'true',
        status: last?.getAttribute('data-streaming') === 'true' ? 'streaming' : 'finished',
      };
    })()`;
  }
  return `(() => {
    const items = [...document.querySelectorAll('[data-conv-speaker="ai"]')];
    const last = items[items.length - 1];
    return {
      count: items.length,
      id: last ? last.getAttribute('data-conv-id') : '',
      text: last ? (last.querySelector('.agent-chat__speech-text')?.innerText || '') : '',
      outputting: last ? last.getAttribute('data-conv-outputting') === 'true' : false,
      status: last ? last.getAttribute('data-conv-status') || '' : '',
    };
  })()`;
}

async function waitForEditor(client, selector) {
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    try {
      if (await client.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
    } catch {
      // 页面导航期间执行上下文会短暂不可用。
    }
    await sleep(250);
  }
  throw new Error("未找到输入框，请确认网站已加载且当前账号可以对话");
}

async function sendPrompt(client, prompt, host = "yuanbao.tencent.com") {
  const doubao = host.includes("doubao.com");
  const editorSelector = doubao
    ? '[data-testid="chat_input_input"] [contenteditable="true"]'
    : '.ql-editor[contenteditable="true"]';
  await waitForEditor(client, editorSelector);
  const before = await client.evaluate(latestAiStateExpression(host));
  const prepared = await client.evaluate(`(() => {
    const editor = document.querySelector(${JSON.stringify(editorSelector)});
    if (!editor) return { ok: false, message: '未找到输入框' };
    editor.focus();
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    const inserted = document.execCommand('insertText', false, ${JSON.stringify(prompt)});
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ${JSON.stringify(prompt)} }));
    return { ok: inserted, text: editor.innerText || '' };
  })()`);
  if (!prepared?.ok) throw new Error(prepared?.message || "无法填写输入框");
  const clicked = await client.evaluate(`(() => {
    const button = document.querySelector(${doubao ? `'[data-testid="chat_input_send_button"]'` : `'#yuanbao-send-btn'`}) || document.querySelector(${doubao ? `'[data-chat-action="send"]'` : `'[data-new-input-control="send"] [aria-label="发送"]'`});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("未找到发送按钮");
  return { before, prompt: prepared.text };
}

async function waitForReply(client, before, timeoutMs, onDelta, host = "yuanbao.tencent.com") {
  const name = host.includes("doubao.com") ? "豆包" : "元宝";
  const until = Date.now() + timeoutMs;
  let started = false;
  let lastText = "";
  while (Date.now() < until) {
    const state = await client.evaluate(latestAiStateExpression(host));
    const isNew = state.count > before.count || (state.id && state.id !== before.id);
    if (isNew) started = true;
    if (started && state.text !== lastText) {
      let delta = "";
      if (state.text.startsWith(lastText)) delta = state.text.slice(lastText.length);
      else {
        let common = 0;
        while (common < lastText.length && common < state.text.length && lastText[common] === state.text[common]) common++;
        delta = state.text.slice(common);
      }
      if (delta && onDelta) onDelta(delta);
      lastText = state.text;
    }
    if (started && state.text && !state.outputting) return state.text;
    if (started && ["failed", "error", "cancelled"].includes(state.status)) {
      throw new Error(`${name}返回状态异常：${state.status}`);
    }
    await sleep(220);
  }
  if (lastText) return lastText;
  throw new Error(`等待${name}回复超时（${Math.round(timeoutMs / 1000)} 秒）`);
}

function messagesToPrompt(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let index = list.length - 1; index >= 0; index--) {
    const message = list[index];
    if (message?.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      const text = message.content.filter((part) => part?.type === "text").map((part) => part.text || "").join("\n");
      if (text.trim()) return text;
    }
  }
  throw new Error("请求中缺少 user 消息");
}

async function runChat(payload, onDelta) {
  const prompt = messagesToPrompt(payload.messages).trim();
  if (!prompt) throw new Error("消息内容不能为空");
  const host = String(payload.model || "").startsWith("doubao") ? "www.doubao.com" : "yuanbao.tencent.com";
  await ensureHiddenBrowser(CONFIG, host);
  const client = await withPage(CONFIG, host, false);
  try {
    const { before } = await sendPrompt(client, prompt, host);
    return await waitForReply(client, before, CONFIG.chatTimeoutSeconds * 1000, onDelta, host);
  } finally {
    client.close();
  }
}

function enqueueChat(payload, onDelta) {
  const task = chatQueue.then(() => runChat(payload, onDelta));
  chatQueue = task.catch(() => {});
  return task;
}

function providerHost(provider) {
  return provider === "doubao" ? "www.doubao.com" : "yuanbao.tencent.com";
}

function providerName(provider) {
  return provider === "doubao" ? "豆包" : "元宝";
}

function providerModel(provider) {
  return provider === "doubao" ? DOUBAO_MODEL_ID : YUANBAO_MODEL_ID;
}

function modelRows() {  return [
    {
      id: YUANBAO_MODEL_ID,
      object: "model",
      owned_by: "yuanbao-web",
      name: "元宝（免费网页版）",
      display_name: "元宝（免费网页版）",
      displayName: "元宝（免费网页版）",
      label: "元宝（免费网页版）",
    },
    {
      id: DOUBAO_MODEL_ID,
      object: "model",
      owned_by: "doubao-web",
      name: "豆包（免费网页版）",
      display_name: "豆包（免费网页版）",
      displayName: "豆包（免费网页版）",
      label: "豆包（免费网页版）",
    },
  ];
}

function modelsPayload() {
  const data = modelRows();
  return json({ object: "list", data, total: data.length });
}

function sseChunk(id, created, model, delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}

async function handleChat(request) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: { message: "请求体不是合法 JSON" } }, 400);
  }
  if (payload.stream === true) {
    const id = `chatcmpl-${Date.now()}`;
    const created = Math.floor(Date.now() / 1000);
    const model = String(payload.model || YUANBAO_MODEL_ID);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        const send = (text) => controller.enqueue(encoder.encode(text));
        send(sseChunk(id, created, model, { role: "assistant", content: "" }));
        enqueueChat(payload, (delta) => send(sseChunk(id, created, model, { content: delta })))
          .then(() => {
            send(sseChunk(id, created, model, {}, "stop"));
            send("data: [DONE]\n\n");
            controller.close();
          })
          .catch((error) => {
            send(`data: ${JSON.stringify({ error: { message: String(error?.message || error) } })}\n\n`);
            send("data: [DONE]\n\n");
            controller.close();
          });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", ...CORS },
    });
  }
  try {
    const content = await enqueueChat(payload);
    return json({
      id: `chatcmpl-${Date.now()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: String(payload.model || YUANBAO_MODEL_ID),
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
  } catch (error) {
    return json({ error: { message: String(error?.message || error) } }, 502);
  }
}

async function router(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method === "GET") {
    if (path === "/" || path === "/healthz") return json({ ok: true, service: "free-chat-connect", sites: ["yuanbao", "doubao"], port: SERVER.port });
    if (path === "/v1/models" || path === "/models") return modelsPayload();
    return json({ ok: false, message: `未知路径 ${path}` }, 404);
  }
  if (request.method === "POST" && path.endsWith("/chat/completions")) return handleChat(request);
  return json({ ok: false, message: "不支持的方法" }, 405);
}

const SERVER = { ok: false, own: false, port: 0, error: "" };

async function bootServer(wantPort) {
  await mkdir(DATA_DIR, { recursive: true });
  if (typeof Bun === "undefined" || typeof Bun.serve !== "function") {
    SERVER.error = "当前运行时没有 Bun.serve";
    return SERVER;
  }
  for (const port of [wantPort, wantPort + 1, wantPort + 2, 0]) {
    if (port === wantPort) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1200) });
        const body = await response.json();
        if (response.ok && body?.service === "free-chat-connect") {
          if (body?.sites?.includes("doubao")) {
            Object.assign(SERVER, { ok: true, own: false, port, error: "" });
            return SERVER;
          }
          continue;
        }
      } catch {
        // 端口未提供服务，继续启动。
      }
    }
    try {
      const server = Bun.serve({ hostname: "127.0.0.1", port, fetch: router });
      Object.assign(SERVER, { ok: true, own: true, port: server.port, error: "" });
      await writeFile(PORT_FILE, String(server.port), "utf8").catch(() => {});
      return SERVER;
    } catch (error) {
      SERVER.error = String(error?.message || error);
    }
  }
  return SERVER;
}

let booting = null;
let bootPort = 0;
function ensureBoot(config = CONFIG) {
  const port = proxyPort(config.proxyUrl);
  if (!booting || bootPort !== port) {
    bootPort = port;
    booting = bootServer(port);
  }
  return booting;
}

async function toonflowPort() {
  if (process.env.TF_PORT) return Number(process.env.TF_PORT);
  const runtime = join(process.env.LOCALAPPDATA || join(HOME, "AppData", "Local"), "local.toonflow.desktop", "stable", "app", "Resources", "desktopRuntime.json");
  try {
    const doc = JSON.parse(await readFile(runtime, "utf8"));
    if (doc?.port) return Number(doc.port);
  } catch {
    // 使用端口扫描兜底。
  }
  for (let port = 51200; port <= 51350; port++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/settings/get`, {
        headers: { "x-toonflow-desktop": "1", "x-toonflow-workspace": "1", Origin: `http://127.0.0.1:${port}` },
        signal: AbortSignal.timeout(300),
      });
      if ([200, 400, 401, 403].includes(response.status)) return port;
    } catch {
      // 非 Toonflow 端口。
    }
  }
  return 0;
}

async function tfCall(port, method, path, body) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-toonflow-desktop": "1",
      "x-toonflow-workspace": "1",
      Origin: `http://127.0.0.1:${port}`,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: { raw: text.slice(0, 300) } };
  }
}

function resultText(text, details = {}) {
  return { content: [{ type: "text", text }], details };
}

async function setupProvider() {
  const server = await ensureBoot();
  if (!server.ok) throw new Error(server.error || "本地服务启动失败");
  const port = await toonflowPort();
  if (!port) throw new Error(`未找到 Toonflow 后端。请手动配置 apiUrl=http://127.0.0.1:${server.port}，protocol=openai-completions`);
  const got = await tfCall(port, "GET", "/api/settings/get");
  if (got.status !== 200) throw new Error(`读取 Toonflow 设置失败（HTTP ${got.status}）`);
  const settings = got.body?.data || got.body || {};
  const providers = Array.isArray(settings.customProviders) ? settings.customProviders.slice() : [];
  const provider = {
    id: PROVIDER_ID,
    label: "免费对话（元宝 / 豆包）",
    apiKey: "no-key",
    apiUrl: `http://127.0.0.1:${server.port}`,
    protocol: "openai-completions",
    models: modelRows().map(({ id, label }) => ({ id, label })),
  };
  const index = providers.findIndex((item) => String(item?.id || "").toLowerCase() === PROVIDER_ID);
  if (index >= 0) providers[index] = { ...providers[index], ...provider };
  else providers.push(provider);
  settings.customProviders = providers;
  const saved = await tfCall(port, "PUT", "/api/settings/save", { settings });
  if (saved.status !== 200) throw new Error(`写入 Toonflow 设置失败（HTTP ${saved.status}）`);
  return { server, tfPort: port, models: provider.models.length };
}

const plugin = {
  validateConfig(raw) {
    CONFIG = configSchema.parse(raw ?? {});
    return CONFIG;
  },

  createTools(context) {
    const config = configSchema.parse(context?.config ?? {});
    CONFIG = config;
    ensureBoot(config);

    return [
      {
        name: "freeChatSetup",
        label: "配置免费对话",
        description: "启动 Agent 免费对话后端，并可登记一个仅用于直接对话的 OpenAI 兼容供应商。Agent 内请使用 freeChatAsk 工具。",
        promptSnippet: "启动豆包和元宝 Agent 对话后端。",
        parameters: z.toJSONSchema(emptyParams, { io: "input", target: "draft-07" }),
        executionMode: "sequential",
        async execute() {
          const info = await setupProvider();
          return resultText(
            `已启动「免费对话（元宝 / 豆包）」Agent 后端。\n本地服务：http://127.0.0.1:${info.server.port}\nToonflow 后端：${info.tfPort}\nAgent 工具：freeChatAsk\n可选直连模型：${YUANBAO_MODEL_ID}、${DOUBAO_MODEL_ID}（不支持 Agent 工具调用）\n下一步调用 freeChatLogin 扫码登录。`,
            { ok: true, ...info, providerId: PROVIDER_ID, modelIds: [YUANBAO_MODEL_ID, DOUBAO_MODEL_ID] },
          );
        },
      },
      {
        name: "freeChatLogin",
        label: "扫码登录元宝或豆包",
        description: "打开独立 Edge 窗口并显示所选网站官方扫码登录二维码。waitSeconds 大于 0 时会等待该网站扫码完成。",
        promptSnippet: "打开元宝或豆包官方网页扫码登录。",
        parameters: z.toJSONSchema(loginParams, { io: "input", target: "draft-07" }),
        executionMode: "sequential",
        async execute(first, second) {
          const args = loginParams.parse(typeof second === "object" && second ? second : first || {});
          const host = providerHost(args.provider);
          const name = providerName(args.provider);
          let client = await withPage(config, host, true);
          let state;
          try {
            state = await authState(client, host);
          } finally {
            client.close();
          }
          if (state.loggedIn) {
            await setBrowserWindowState(config, "minimized");
            return resultText(`${name}已登录：${state.nickName || "当前账号"}。Agent 可以直接调用 freeChatAsk。`, { ok: true, provider: args.provider, stage: "logged_in", ...state });
          }
          client = await withPage(config, host, true);
          try {
            state = await authState(client, host);
            if (!state.loggedIn) {
              await openLoginDialog(client, host);
              state = await authState(client, host);
            }
          } finally {
            client.close();
          }
          if (!state.loggedIn && args.waitSeconds > 0) {
            const until = Date.now() + args.waitSeconds * 1000;
            while (Date.now() < until) {
              await sleep(1500);
              const current = await browserStatus(config);
              if (current[args.provider]?.loggedIn) {
                state = current[args.provider];
                break;
              }
            }
          }
          if (state.loggedIn) {
            await setBrowserWindowState(config, "minimized");
            return resultText(`${name}已登录：${state.nickName || "当前账号"}。Agent 可以直接调用 freeChatAsk。`, { ok: true, provider: args.provider, stage: "logged_in", ...state });
          }
          return resultText(`已打开${name}登录窗口，请扫描页面二维码。扫码完成后调用 freeChatStatus 确认。`, { ok: true, provider: args.provider, stage: "waiting", ...state });
        },
      },
      {
        name: "freeChatStatus",
        label: "查看免费对话状态",
        description: "检查本地代理、独立浏览器，以及元宝和豆包各自的登录状态。只读，不发送消息。",
        promptSnippet: "检查元宝和豆包免费对话连接状态。",
        parameters: z.toJSONSchema(emptyParams, { io: "input", target: "draft-07" }),
        executionMode: "parallel",
        async execute() {
          const server = await ensureBoot(config);
          let browser = {
            running: false, loggedIn: false, anonymous: true, nickName: "", page: "",
            yuanbao: { running: false, loggedIn: false, anonymous: true, nickName: "", page: "" },
            doubao: { running: false, loggedIn: false, anonymous: true, nickName: "", page: "" },
          };
          let error = "";
          try {
            browser = await browserStatus(config);
          } catch (cause) {
            error = String(cause?.message || cause);
          }
          const lines = [
            `本地服务：${server.ok ? `http://127.0.0.1:${server.port}` : `未启动（${server.error || "未知原因"}）`}`,
            `浏览器：${browser.running ? `已启动（127.0.0.1:${config.browserPort}，${browser.mode === "hidden" ? "隐藏模式" : browser.mode === "visible" ? "登录可见模式" : "模式未知"}）` : "未启动"}`,
            `元宝登录：${browser.yuanbao.loggedIn ? `已登录（${browser.yuanbao.nickName || "当前账号"}）` : "未登录或匿名模式"}`,
            `豆包登录：${browser.doubao.loggedIn ? `已登录（${browser.doubao.nickName || "当前账号"}）` : "未登录或匿名模式"}`,
            `模型：${YUANBAO_MODEL_ID}、${DOUBAO_MODEL_ID}`,
          ];
          if (error) lines.push(`浏览器检查失败：${error}`);
          return resultText(lines.join("\n"), { ok: server.ok, server, browser, error, modelIds: [YUANBAO_MODEL_ID, DOUBAO_MODEL_ID] });
        },
      },
      {
        name: "freeChatAsk",
        label: "调用豆包或元宝对话",
        description: "Agent 子模型工具：把 prompt 发送给豆包或元宝免费网页对话并返回回复。Agent 主模型应使用 WorkBuddy 等支持工具调用的模型；不要把 freechat 当作 Agent 主模型。",
        promptSnippet: "调用豆包或元宝免费对话回答一个问题。",
        parameters: z.toJSONSchema(askParams, { io: "input", target: "draft-07" }),
        executionMode: "sequential",
        async execute(first, second) {
          const args = askParams.parse(typeof second === "object" && second ? second : first || {});
          const modelId = providerModel(args.provider);
          const prompt = [args.systemPrompt, args.prompt].filter(Boolean).join("\n\n");
          const content = await enqueueChat({ model: modelId, messages: [{ role: "user", content: prompt }] });
          return resultText(content, { ok: true, provider: args.provider, modelId, content });
        },
      },
      {
        name: "freeChatTest",
        label: "测试免费对话",
        description: "通过所选网站官方网页发送一条极短测试消息，验证完整对话链路。会使用一次免费对话。",
        promptSnippet: "测试元宝或豆包免费对话是否可用。",
        parameters: z.toJSONSchema(providerParams, { io: "input", target: "draft-07" }),
        executionMode: "sequential",
        async execute(first, second) {
          const args = providerParams.parse(typeof second === "object" && second ? second : first || {});
          const modelId = providerModel(args.provider);
          const content = await enqueueChat({ model: modelId, messages: [{ role: "user", content: "你好，请只回复：连接成功" }] });
          return resultText(`${providerName(args.provider)}回复：${content}`, { ok: true, provider: args.provider, modelId, content });
        },
      },
      {
        name: "freeChatLogout",
        label: "退出元宝和豆包登录",
        description: "清除独立浏览器中的元宝、豆包网站登录态和本地存储，并关闭受控浏览器。不会删除 Toonflow 供应商配置。",
        promptSnippet: "退出元宝和豆包并清除网站登录态。",
        parameters: z.toJSONSchema(emptyParams, { io: "input", target: "draft-07" }),
        executionMode: "sequential",
        async execute() {
          let cleared = false;
          if (await browserReady(config.browserPort)) {
            for (const host of ["yuanbao.tencent.com", "www.doubao.com"]) {
              const client = await withPage(config, host);
              try {
                await client.call("Network.enable");
                await client.call("Network.clearBrowserCookies");
                await client.call("Storage.clearDataForOrigin", { origin: `https://${host}`, storageTypes: "all" });
                cleared = await client.evaluate(`(() => { localStorage.clear(); sessionStorage.clear(); return true; })()`) || cleared;
              } finally {
                client.close();
              }
            }
            await closeBrowser(config);
          }
          return resultText(cleared ? "已清除元宝和豆包网站登录态并关闭受控浏览器。" : "受控浏览器当前未运行，没有可清除的登录态。", { ok: true, cleared });
        },
      },
    ];
  },
};

export default plugin;
