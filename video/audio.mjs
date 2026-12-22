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
const mallet = (at, m, g, pan = 0) => { const f = hz(m); add(at, 1.1, g, pan, (t) => Math.min(1, t * 700) * (sin(f, t) * Math.exp(-t * 5) + .45 * sin(f * 3.93, t) * Math.exp(-t * 17) + .12 * sin(f * 9.2, t) * Math.exp(-t * 38))); };
const bass = (at, m, d, g) => { const f = hz(m); add(at, d, g, 0, (t) => Math.min(1, t * 180) * Math.exp(-t * 2.2) * Math.tanh(1.7 * (sin(f, t) + .35 * sin(2 * f, t)))); };
const pad = (at, m, d, g, pan) => { const f = hz(m); add(at, d, g, pan, (t) => Math.min(1, t / .5) * Math.min(1, (d - t) / .5) * (sin(f * .9985, t) + sin(f * 1.0015, t) + .3 * sin(2 * f, t))); };
const kick = (at, g) => add(at, .32, g, 0, (t) => Math.sin(2 * Math.PI * (48 * t + 9 * (1 - Math.exp(-t * 34)) / 3)) * Math.exp(-t * 11));
const shaker = (at, g, pan) => { let last = 0; add(at, .07, g, pan, (t) => { const n = noise(), h = n - last; last = n; return h * Math.min(1, t * 160) * Math.exp(-t * 55); }); };
const clap = (at, g) => { let b = 0; add(at, .2, g, .1, (t) => { b += .45 * (noise() - b); return b * (Math.exp(-t * 26) + .5 * Math.exp(-Math.abs(t - .018) * 180)); }); };
// effects
const clink = (at, k = 0, g = .16) => [2310, 3470, 5180, 7120].forEach((f, i) => add(at, .6, g / (i + 1.3), (k - 2) * .28, (t) => Math.sin(2 * Math.PI * f * (1 + k * .035) * t) * Math.exp(-t * (9 + i * 6)) * Math.min(1, t * 1500)));
const flap = (at, k) => { let b = 0; add(at - .06, .11, .5, (k - 2) * .28, (t) => { b += .3 * (noise() - b); return b * Math.sin(Math.PI * t / .11); }); add(at + .04, .06, .4, (k - 2) * .28, (t) => sin(210, t) * Math.exp(-t * 70)); };
const tick = (at) => { let b = 0; add(at, .03, .24, .15, (t) => { b += .6 * (noise() - b); return (b + .5 * sin(1500, t)) * Math.exp(-t * 170); }); };
const whoosh = (at, d, g, up) => { let b = 0; add(at, d, g, 0, (t) => { const x = t / d; b += (.03 + .3 * (up ? x : 1 - x)) * (noise() - b); return b * Math.sin(Math.PI * x) ** 2; }); };

// music: F major, four chords, one bar each
const chords = [[53, 60, 65, 69, 72], [50, 57, 62, 65, 69], [46, 58, 62, 65, 70], [48, 55, 60, 64, 70]];
const riff = [2, 4, 3, 4, 1, 3, 4, 2];
for (let bar = 0; bar * 4 * BEAT < T.logo; bar++) {
  const at = bar * 4 * BEAT, c = chords[bar % 4];
  const thin = at >= T.list - .01 && at < T.term - .01, full = at >= T.term - .01, soft = at < T.question - .01;
  c.slice(1, 4).forEach((m, i) => pad(at, m, 4 * BEAT + .4, thin ? .032 : .02, (i - 1) * .6));
  if (thin && at >= T.wipe - .01) { bass(at, c[0] - 12, 2.2, .2); continue; }
  riff.forEach((n, i) => { if (!thin || i % 2 === 0) mallet(at + i * BEAT / 2, c[n] + 12, soft ? .1 : .13, i % 2 ? .35 : -.35); });
  if (soft) { bass(at, c[0] - 12, 1.6, .18); continue; }
  [0, 1.5, 2, 3.5].forEach((b) => bass(at + b * BEAT, c[0] - 12 + (b === 3.5 ? 12 : 0), .5, .25));
  if (thin) continue;
  for (let i = 0; i < 8; i++) shaker(at + i * BEAT / 2, i % 2 ? .13 : .07, .4);
  [0, 2].forEach((b) => kick(at + b * BEAT, full ? .5 : .36));
  if (full) { [1, 3].forEach((b) => clap(at + b * BEAT, .27)); mallet(at + 3.5 * BEAT, c[4] + 24, .06, .5); }
}
[53, 57, 60, 65, 69, 72, 77].forEach((m, i) => { mallet(T.logo + i * .075, m + 12, .16, (i - 3) * .2); pad(T.logo, m, 4.6, .017, (i - 3) * .25); });
bass(T.logo, 41, 2.6, .3); kick(T.logo, .55); [2.4, 2.7, 3].forEach((d, i) => mallet(T.logo + d, [77, 81, 84][i], .09, .3 - i * .3));

T.drops.forEach((t, i) => clink(t, i));
whoosh(T.list - .25, .5, .34, true); whoosh(T.wipe - .05, 1.1, .5, false); whoosh(T.term - .2, .4, .28, true);
for (const [a, b] of [T.typed, T.undoTyped]) for (let t = a; t < b; t += .075) tick(t + noise() * .012);
T.flips.forEach((t, i) => { flap(t, i); clink(t + .08, i, .1); });
whoosh(T.undo - .2, .4, .28, false); whoosh(T.logo - .4, .5, .34, true); clink(T.logo + .02, 2, .16);

// small room, gentle limiter, fades
const wet = [[.029, .16], [.047, .12], [.071, .08], [.109, .05]].map(([d, g]) => [Math.round(d * R), g]);
const mix = (a, b) => Float32Array.from(a, (v, i) => v + wet.reduce((s, [d, g], k) => s + (i >= d ? (k % 2 ? a : b)[i - d] * g : 0), 0));
const [ol, or] = [mix(L, Rt), mix(Rt, L)];
const pcm = Buffer.alloc(44 + N * 4);
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(R, 24); pcm.writeUInt32LE(R * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const fade = Math.min(1, i / 480, (N - i) / (R * .9));
  pcm.writeInt16LE(Math.round(Math.tanh(ol[i] * 1.1) * .82 * fade * 32767), 44 + i * 4); pcm.writeInt16LE(Math.round(Math.tanh(or[i] * 1.1) * .82 * fade * 32767), 46 + i * 4);
}
fs.writeFileSync(process.argv[2], pcm);
