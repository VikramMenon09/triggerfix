// Original score and sound effects, synthesised sample by sample. Writes a 16-bit stereo WAV.
import fs from 'node:fs';
import './timeline.js';
const T = globalThis.TL, R = 48000, N = Math.round(T.end * R), BEAT = .6;
const L = new Float32Array(N), Rt = new Float32Array(N);
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
function add(at, dur, gain, pan, fn) {
  const s = Math.round(at * R), n = Math.round(dur * R);
  for (let i = 0; i < n && s + i < N; i++) {
    if (s + i < 0) continue;
    const v = fn(i / R) * gain * Math.min(1, (n - i) / 400);
    L[s + i] += v * Math.cos((pan + 1) * Math.PI / 4); Rt[s + i] += v * Math.sin((pan + 1) * Math.PI / 4);
  }
}
const sin = (f, t) => Math.sin(2 * Math.PI * f * t);
// instruments
const pad = (at, m, d, g, pan) => { const f = hz(m); add(at, d, g, pan, (t) => Math.min(1, t / .9) * Math.min(1, (d - t) / .9) * (sin(f * .9988, t) + sin(f * 1.0012, t) + .22 * sin(2 * f, t))); };
const keys = (at, m, g, pan = 0) => { const f = hz(m); add(at, 2.2, g, pan, (t) => Math.min(1, t * 120) * Math.exp(-t * 2.4) * (sin(f, t) + .28 * sin(2 * f, t) * Math.exp(-t * 4) + .08 * sin(3 * f, t) * Math.exp(-t * 7))); };
const bass = (at, m, d, g) => { const f = hz(m); add(at, d, g, 0, (t) => Math.min(1, t * 60) * Math.min(1, (d - t) / .2) * Math.exp(-t * .9) * (sin(f, t) + .3 * sin(2 * f, t))); };
const pulse = (at, g) => add(at, .24, g, 0, (t) => Math.sin(2 * Math.PI * (50 * t + (1 - Math.exp(-t * 40)) * .5)) * Math.min(1, t * 300) * Math.exp(-t * 15));
const brush = (at, g, pan) => { let last = 0; add(at, .05, g, pan, (t) => { const n = noise(), h = n - last; last = n; return h * Math.min(1, t * 200) * Math.exp(-t * 80); }); };
// interface sounds
const type = (at) => { let b = 0; add(at, .025, .13, .1, (t) => { b += .35 * (noise() - b); return b * Math.min(1, t * 900) * Math.exp(-t * 190); }); };
const mark = (at, g = .09, pan = 0) => add(at, .12, g, pan, (t) => sin(620, t) * Math.min(1, t * 400) * Math.exp(-t * 45));
const cut = (at) => { let b = 0; add(at - .12, .3, .16, 0, (t) => { b += .12 * (noise() - b); return b * Math.sin(Math.PI * t / .3) ** 2; }); };

// music: D minor to F major, one chord a bar, sparse until the tool appears
const chords = [[50, 57, 62, 65, 69], [46, 58, 62, 65, 69], [53, 57, 60, 65, 72], [48, 55, 60, 64, 67]];
for (let bar = 0; bar * 4 * BEAT < T.logo - .01; bar++) {
  const at = bar * 4 * BEAT, c = chords[bar % 4], tool = at >= T.term - .01;
  c.slice(1).forEach((m, i) => pad(at - .3, m, 4 * BEAT + 1.1, .03, (i - 1.5) * .4));
  bass(at, c[0] - 12, 2.3, .17);
  [[0, 4], [1.5, 3], [3, 2]].forEach(([b, n]) => keys(at + b * BEAT, c[n] + (tool ? 12 : 0), tool ? .075 : .06, (n - 3) * .25));
  if (!tool) continue;
  [0, 2].forEach((b) => pulse(at + b * BEAT, .26));
  for (let i = 1; i < 8; i += 2) brush(at + i * BEAT / 2, .045, i % 4 === 1 ? .3 : -.3);
}
[41, 53, 60, 65, 69, 72].forEach((m, i) => { if (i) pad(T.logo - .3, m, 5.1, .034, (i - 3) * .25); else bass(T.logo, m, 4, .2); });
[72, 77, 81].forEach((m, i) => keys(T.logo + i * BEAT, m, .08, (i - 1) * .3)); pulse(T.logo, .28);

[T.wipe, T.term, T.names, T.apply, T.undo, T.logo].forEach(cut);
for (const [a, b] of [T.typed, T.applyTyped, T.undoTyped]) for (let t = a; t < b; t += .08) type(t + noise() * .012);
T.rows.forEach((t, i) => mark(t, .08, (i - 1.5) * .15));
mark(T.lines); mark(T.applyLines); type(T.answer); mark(T.answer + .5); mark(T.undoLines);

// small room, gentle limiter, fades
const wet = [[.029, .16], [.047, .12], [.071, .08], [.109, .05]].map(([d, g]) => [Math.round(d * R), g]);
const mix = (a, b) => Float32Array.from(a, (v, i) => v + wet.reduce((s, [d, g], k) => s + (i >= d ? (k % 2 ? a : b)[i - d] * g : 0), 0));
const [ol, or] = [mix(L, Rt), mix(Rt, L)];
const pcm = Buffer.alloc(44 + N * 4);
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(R, 24); pcm.writeUInt32LE(R * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const fade = Math.min(1, i / 480, (N - i) / (R * .9));
  pcm.writeInt16LE(Math.round(Math.tanh(ol[i] * 2.3) * .82 * fade * 32767), 44 + i * 4); pcm.writeInt16LE(Math.round(Math.tanh(or[i] * 2.3) * .82 * fade * 32767), 46 + i * 4);
}
fs.writeFileSync(process.argv[2], pcm);
