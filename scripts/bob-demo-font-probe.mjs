// Offline check for task-17 (ADR D24): the bob-demo build makes no external font or stylesheet request
// on the Build Assistant path, and renders German text and icons from local fonts.
//
// Usage:  npx ng build --configuration bob-demo --output-path /tmp/bob-dist
//         node scripts/bob-demo-font-probe.mjs /tmp/bob-dist [port] [chromium]
// Exit code 1 if any external request (or failed external request) was seen, the nested chat did not
// render, or the German line was not rendered by a local/system font.
//
// What it does: a fresh Chromium profile (cache disabled) opens "/" before any navigation, clicks
// "Build Assistant" in the menu, waits for the nested deep-chat, then reloads and checks again.
// /api answers come from the local fixtures below (no model, no ROS). Every request URL is logged
// (blocked ones too, via Network.loadingFailed) and reduced to its origin; only the origin is printed.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawn} from "node:child_process";

const dist = path.resolve(process.argv[2] ?? "dist");
const port = Number(process.argv[3] ?? 4399);
const chromium = process.argv[4] ?? "/usr/bin/chromium";
const cdpPort = port + 1000;
const BOB = "b0b0b0b0-0000-4000-8000-000000000001";
const CHAT = "c4a7c4a7-1111-4222-8333-444444444444";
const GERMAN = "Grüße: Äpfel, Öl, Übung, Straße, größer, weiß – ä ö ü Ä Ö Ü ß";
const types = {".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml",
    ".png": "image/png", ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2", ".json": "application/json"};

// Hash of the tested build: sha256 over the sorted per-file sha256 list (same as the result artifact).
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, {withFileTypes: true})) {
    const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p); } })(dist);
const buildHash = crypto.createHash("sha256").update(files.map((f) =>
    crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex")).sort().join("\n")).digest("hex");

const json = (r, body) => { r.writeHead(200, {"content-type": "application/json"}); r.end(JSON.stringify(body)); };
const personality = {personalityId: BOB, name: "Bob", description: "d", gender: "Female", pauseThreshold: 0.8,
    assistantModelId: null, messageHistory: 10, providerRef: "default", channel: "speech", voiceInput: "", voiceOutput: "",
    toolCalling: false, images: false, live: false, idleTimeoutSeconds: 0, reasoningEffort: null, useWakeWord: false};
const card = {id: "s1", book: "Edu", section: "Head", page: "3", excerpt: "Place the head."};
const fixtures = (u, r) => {
    if (u.startsWith("/api/build-assistant/state")) return json(r, {project: "EDU/head", started: true, last: null,
        next: card, sourceCommit: "abcdef0123456789", bobId: BOB, errors: []});
    if (u.startsWith("/api/voice-assistant/personality")) return json(r, {voiceAssistantPersonalities: [personality]});
    if (/\/api\/voice-assistant\/chat\/[^/]+\/messages/.test(u)) return json(r, {messages: [
        {messageId: "m1", timestamp: "2026-01-01T10:00:00Z", isUser: true, content: GERMAN},
        {messageId: "m2", timestamp: "2026-01-01T10:00:01Z", isUser: false, content: GERMAN}]});
    if (/\/api\/voice-assistant\/chat\/[^/]+$/.test(u)) return json(r, {chatId: CHAT, topic: "t", personalityId: BOB});
    if (u.startsWith("/api/voice-assistant/chat")) return json(r, {voiceAssistantChats: [{chatId: CHAT, topic: "t", personalityId: BOB}]});
    return json(r, {});
};
const srv = http.createServer((q, r) => {
    const u = q.url.split("?")[0];
    if (u.startsWith("/api/") || u.startsWith("/bob/")) return fixtures(u, r);
    let f = path.join(dist, u);
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, "index.html");
    r.writeHead(200, {"content-type": types[path.extname(f)] || "application/octet-stream"});
    fs.createReadStream(f).pipe(r);
}).listen(port, "127.0.0.1");

const profile = fs.mkdtempSync(path.join(process.env.PROBE_PROFILE_DIR ?? "/tmp", "bob-probe-")) /* short path: chromium socket limit */;
const ch = spawn(chromium, ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`, "--window-size=1280,900", "about:blank"], {stdio: ["ignore", "ignore", "inherit"]});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const log = [];
for (let i = 0; i < 50 && !ws; i++) {
    try { const pg = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find((x) => x.type === "page");
        if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl); } catch {} await sleep(200); }
if (!ws) { console.error("no CDP target"); process.exit(2); }
// The socket may already be open here, so onopen alone would never fire.
for (let i = 0; i < 50 && ws.readyState === 0; i++) await sleep(100);
if (ws.readyState !== 1) { console.error("CDP socket did not open"); process.exit(2); }
const local = (u) => u.startsWith(`http://127.0.0.1:${port}/`) || u.startsWith("data:") || u.startsWith("blob:") || u === "about:blank";
const origin = (u) => { try { return new URL(u).origin; } catch { return u.slice(0, 20); } };
const urls = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result ?? d.error); pend.delete(d.id); }
    else if (d.method === "Network.requestWillBeSent") { urls.set(d.params.requestId, d.params.request.url); log.push({url: d.params.request.url}); }
    else if (d.method === "Network.loadingFailed") { log.push({url: urls.get(d.params.requestId) ?? "?", failed: d.params.blockedReason || d.params.errorText}); } };
// A call that never answers must not hang the check: it resolves with {error} after 15 s.
const trace = (m) => process.env.PROBE_TRACE && console.error("[probe]", m, Date.now() % 100000);
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r);
    setTimeout(() => { if (pend.delete(i)) r({error: `${method} timed out`}); }, 15000);
    ws.send(JSON.stringify({id: i, method, params})); });
const evaluate = async (expression) => (await send("Runtime.evaluate", {expression, returnByValue: true, awaitPromise: true})).result?.value;
await send("Network.enable"); await send("Network.setCacheDisabled", {cacheDisabled: true});
await send("Page.enable"); await send("DOM.enable"); await send("CSS.enable");

// Finds the German line inside deep-chat's shadow DOM; returns a snippet describing the rendering.
const FIND = `(() => { const dc = document.querySelector('app-build-assistant deep-chat'); if (!dc || !dc.shadowRoot) return null;
  const all = [...dc.shadowRoot.querySelectorAll('*')].filter(e => e.children.length === 0 && e.textContent.includes('Grüße'));
  const el = all[0]; if (!el) return null; window.__german = el; return true; })()`;
const waitFor = async (expr) => { for (let i = 0; i < 40; i++) { if (await evaluate(expr)) return true; await sleep(250); } return false; };

const phases = {};
async function phase(name, action) {
    trace("phase " + name); log.length = 0; await action(); trace("action done");
    const mounted = await waitFor(`!!document.querySelector('app-build-assistant deep-chat')`);
    trace("mounted " + mounted);
    const german = mounted && await waitFor(FIND); trace("german " + german);
    await sleep(1500);
    const dom = JSON.parse(await evaluate(`JSON.stringify({path: location.pathname,
      externalLinks: [...document.querySelectorAll('link,style')].map(l => l.href || '').filter(h => h && !h.startsWith(location.origin)),
      deepChatInBuildAssistant: !!document.querySelector('app-build-assistant deep-chat'),
      germanFontFamily: window.__german ? getComputedStyle(window.__german).fontFamily : null,
      germanText: window.__german ? window.__german.textContent.trim() : null,
      loadedFonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family),
      iconFontLocal: document.fonts.check('16px bootstrap-icons'),
      iconGlyphs: [...document.querySelectorAll('i.bi')].slice(0, 5).map(i => ({cls: i.className, content: getComputedStyle(i, '::before').content, family: getComputedStyle(i, '::before').fontFamily}))})`));
    let platform = null;
    if (german) { // which real font painted the German line
        const obj = (await send("Runtime.evaluate", {expression: "window.__german"})).result;
        // The node map must be built (shadow DOM pierced) before an object id can be resolved.
        await send("DOM.getDocument", {depth: -1, pierce: true});
        const node = await send("DOM.requestNode", {objectId: obj.objectId});
        const got = await send("CSS.getPlatformFontsForNode", {nodeId: node.nodeId});
        platform = got.fonts ?? got;
    }
    trace("platform fonts done");
    const shot = await send("Page.captureScreenshot", {format: "png"});
    fs.writeFileSync(path.join(process.env.PROBE_SHOTS ?? "/tmp", `bob-probe-${name}.png`), Buffer.from(shot.data, "base64"));
    const ext = log.filter((e) => e.url !== "?" && !local(e.url));
    // A failure whose request was never announced has no URL (seen for the navigation
    // itself with the cache disabled). Reported, and fatal only if the browser blocked it.
    const unresolved = log.filter((e) => e.url === "?").map((e) => e.failed);
    phases[name] = {
        externalAttempts: ext.map((e) => ({origin: origin(e.url), failed: e.failed ?? null})),
        failedLocalRequests: log.filter((e) => e.failed && local(e.url)).map((e) => ({path: new URL(e.url).pathname.slice(0, 60), failed: e.failed})),
        fontRequests: log.filter((e) => /\.(woff2?|ttf|otf)(\?|$)/.test(e.url)).map((e) => new URL(e.url).pathname),
        unresolvedFailures: unresolved,
        germanGlyphsRenderedBy: platform, germanRendered: german, dom,
    };
}
await phase("menu-click", async () => {
    await send("Page.navigate", {url: `http://127.0.0.1:${port}/`});
    await waitFor(`!!document.querySelector('[data-test=LNK_Build_Assistant]')`);
    await sleep(1500);
    await evaluate(`document.querySelector('[data-test=LNK_Build_Assistant]').click()`);
});
trace("menu phase done");
await phase("reload", async () => { await send("Page.reload", {ignoreCache: true}); });

const bad = Object.values(phases).some((p) => p.externalAttempts.length || !p.dom.deepChatInBuildAssistant || !p.germanRendered
    || p.dom.externalLinks.length || !(p.germanGlyphsRenderedBy?.length)
    || p.unresolvedFailures.some((f) => !String(f).startsWith("net::")));
console.log(JSON.stringify({buildHash, chromium: (await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()).Browser, phases, ok: !bad}, null, 1));
ch.kill(); srv.close(); fs.rmSync(profile, {recursive: true, force: true});
process.exit(bad ? 1 : 0);
