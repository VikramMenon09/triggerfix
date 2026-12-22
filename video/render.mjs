// node video/render.mjs [--stills 2,7,11]: draws scene.html frame by frame in installed Chrome and pipes it into ffmpeg.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import './timeline.js';
const repo = fileURLToPath(new URL('..', import.meta.url));
const build = path.join(repo, 'video/build');
fs.mkdirSync(build, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = http.createServer((q, s) => {
  const f = path.join(repo, path.normalize(new URL(q.url, 'http://x').pathname));
  if (!f.startsWith(repo) || !fs.existsSync(f)) return s.writeHead(404).end();
  s.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));

const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(build, 'profile')}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const base = await new Promise((r) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/([\d.:]+)\//); if (m) r(`http://${m[1]}`); }); });
const PAGES = 4;
const open = async () => {
const page = await (await fetch(`${base}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0; const waiting = new Map();
ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { const [ok, no] = waiting.get(m.id); waiting.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); } };
const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page error'); return r.result.value; };
const frame = async (t) => { await js(`seek(${t})`); return Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 95 })).data, 'base64'); };
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/video/scene.html` });
  for (let i = 0; !(await js('Boolean(window.ready)')); i++) { if (i > 100) throw new Error('page did not load'); await new Promise((r) => setTimeout(r, 100)); }
  await js('window.ready');
  return { frame, close: () => ws.close() };
};
let pages = [];
try {
  pages = await Promise.all(Array.from({ length: PAGES }, open));
  const { frame } = pages[0];
  const stills = process.argv[2] === '--stills' && process.argv[3].split(',').map(Number);
  if (stills) for (const t of stills) fs.writeFileSync(path.join(build, `still-${String(t).padStart(5, '0')}.jpg`), await frame(t));
  else {
    const wav = path.join(build, 'sound.wav');
    execFileSync(process.execPath, [path.join(repo, 'video/audio.mjs'), wav]);
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-i', wav, '-af', 'loudnorm=I=-15:TP=-2.5:LRA=9', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', path.join(repo, 'video/launch.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
    const total = Math.round(globalThis.TL.end * 30);
    for (let i = 0; i < total; i += PAGES) {
      const batch = await Promise.all(pages.slice(0, total - i).map((p, k) => p.frame((i + k) / 30)));
      for (const b of batch) if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
      if (i % 300 === 0) console.log(`frame ${i} of ${total}`);
    }
    ff.stdin.end(); await done; console.log('wrote video/launch.mp4');
  }
} finally { pages.forEach((p) => p.close()); chrome.kill(); server.close(); }
