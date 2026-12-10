// Screenshots of this app's own board via the Chrome DevTools Protocol (headless shell, localhost only).
// Usage: node appshots.mjs OUT_DIR  (expects the dev server on :3217 and chrome on :9333)
import { writeFileSync } from 'node:fs';

const OUT = process.argv[2];
const shots = [
  { name: 'app-desktop-sicilian', fen: 'r1bqkb1r/pp2pppp/2np1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 2 6', w: 1440, h: 900, dpr: 1, flip: false },
  { name: 'app-desktop-endgame-black', fen: '8/p4pk1/1p4p1/3r4/8/1P3RP1/P4PKP/8 b - - 0 34', w: 1280, h: 800, dpr: 2, flip: true },
  { name: 'app-mobile-carokann', fen: 'rn1qkbnr/pp2pppp/2p5/3pPb2/3P4/8/PPP2PPP/RNBQKBNR w KQkq - 1 4', w: 390, h: 844, dpr: 3, flip: false },
  { name: 'app-mobile-attack-black', fen: 'r4rk1/1bq1bppp/p2ppn2/1p6/3NPP2/1BN1B3/PPP1Q1PP/2KR3R b - - 3 13', w: 390, h: 844, dpr: 2, flip: true },
];

const version = await (await fetch('http://127.0.0.1:9333/json/version')).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const i = ++id; pending.set(i, { resolve, reject });
  ws.send(JSON.stringify({ id: i, method, params, sessionId }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const s of shots) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.dpr, mobile: s.w < 600 });
  await S('Page.navigate', { url: 'http://localhost:3217/' });
  await sleep(6000);
  const js = `(() => {
    const ta = document.querySelector('textarea[aria-label="PGN or FEN"]');
    if (!ta) return 'no textarea';
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(ta, ${JSON.stringify(s.fen)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`;
  console.log(s.name, (await S('Runtime.evaluate', { expression: js, returnByValue: true })).result.value);
  await sleep(300);
  await S('Runtime.evaluate', { expression: `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open')?.click()` });
  await sleep(800);
  if (s.flip) {
    await S('Runtime.evaluate', { expression: `document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }))` });
    await sleep(800);
  }
  await sleep(1500);
  const { data } = await S('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${s.name}.png`, Buffer.from(data, 'base64'));
  await send('Target.closeTarget', { targetId });
}
ws.close();
