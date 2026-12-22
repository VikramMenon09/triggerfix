const T = window.TL, D = window.DATA;
const $ = (id) => document.getElementById(id);
const clamp = (x) => Math.min(1, Math.max(0, x));
const out = (x) => 1 - (1 - clamp(x)) ** 4;                     // ease out
const p = (t, at, d) => clamp((t - at) / d);
const LOOK = { falcon: ['key-a', '', '--red'], release: ['key-b', 'brass', '--yellow'], lantern: ['key-c', '', '--blue'], pdf: ['key-a', 'brass', '--white'], 'fix-flaky-tests': ['key-b', '', '--green'] };
const tag = (n) => n.split(/(?<=-)/).join('<wbr>');
const skills = Object.keys(LOOK).map((n) => D.skills.find((s) => s.name === n));

$('keys').innerHTML = skills.map((s) => { const [k, m, c] = LOOK[s.name]; return `<div class="key ${m}" style="--tag:var(${c})"><i class="ring"></i><svg><use href="#${k}"/></svg><span class="tag"><span class="insert"><span></span></span></span></div>`; }).join('');
const keys = [...document.querySelectorAll('.key')];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const parts = D.on.map((l) => l.match(/^- ([\w-]+): (.*?) (\(file:.*)$/).slice(1));
$('rows').innerHTML = parts.map(([n, d, f]) => `<span class="line">- <b>${n}</b>: <span class="d" style="display:inline-block;overflow:hidden;vertical-align:top">${esc(d)}&nbsp;</span>${f}</span>`).join('');
const descs = [...document.querySelectorAll('.d')];

// Real tool output. The check is cut to two of its four findings so it can be read.
const blocks = D.out.check.split('\n\n');
const pick = (n) => blocks.find((b) => b.includes(`<span class="o-bold">${n}</span>`));
const check = [blocks[0], '', pick('falcon'), '', pick('release')].join('\n').split('\n');
const undo = D.out.undoAll.split('\n');
let shown = null;
const terminal = (lines) => { if (shown !== lines) { $('termbox').innerHTML = lines.map((l) => `<span class="l">${l}</span>`).join(''); shown = lines; } };
const show = (t, [a, b], from, gap) => {
  [...$('termbox').children].forEach((el, i) => {
    if (i) { const v = out(p(t, from + (i - 1) * gap, .3)); el.style.opacity = v; el.style.transform = `translateX(${(1 - v) * -26}px)`; }
    else { const w = el.firstElementChild ?? el; w.dataset.full ??= w.textContent; const n = Math.round(p(t, a, b - a) * w.dataset.full.length); w.textContent = w.dataset.full.slice(0, n) + (t < from ? '▌' : ''); }
  });
};
const caption = (el, text, t, at) => { el.textContent = text; const v = out(p(t, at, .5)); el.style.clipPath = `inset(-10% ${(1 - v) * 100}% -20% 0)`; };

window.seek = (t) => {
  const scene = t < T.list ? 'cab' : t < T.term ? 'list' : t < T.relabel ? 'term' : t < T.undo ? 'cab' : t < T.logo ? 'term' : 'end';
  for (const id of ['cab', 'list', 'term', 'end']) $(id).style.display = id === scene ? '' : 'none';
  if (scene === 'cab') {
    const again = t >= T.relabel;
    if (!again) t < T.question ? caption($('cabcap'), 'You’ve collected a lot of agent skills.', t, .1) : caption($('cabcap'), 'Quick: which one deploys payments?', t, T.question);
    else t < T.approve ? caption($('cabcap'), 'Then it suggests clearer names.', t, T.relabel) : caption($('cabcap'), 'You see every change and say yes first.', t, T.approve);
    const push = again ? 1.03 - .03 * out(p(t, T.relabel, 2)) : 1 + .035 * p(t, T.question, T.list - T.question);
    $('cam').style.transform = `scale(${push})`; $('cam').style.transformOrigin = '50% 60%';
    keys.forEach((k, i) => {
      const drop = again ? 1 : p(t, T.drops[i] - .28, .28);
      const land = again ? (T.flips[i] ?? 99) : T.drops[i];
      const since = t - land;
      const swing = since > 0 ? Math.sin(since * 7.2) * 6 * Math.exp(-since * 1.9) * (i % 2 ? -1 : 1) : 0;
      const idle = Math.sin(t * 1.5 + i * 1.3) * .5;
      k.style.transform = `translateY(${(drop ** 2 - 1) * 900}px) rotate(${swing + idle}deg)`;
      const s = skills[i], flipAt = T.flips[i], f = again && flipAt ? p(t, flipAt - .16, .42) : 0;
      const insert = k.querySelector('.insert');
      insert.firstElementChild.innerHTML = tag(again && s.suggestion && f >= .4 ? s.suggestion : s.name);
      const a = f <= 0 || f >= 1 ? 0 : f < .4 ? f / .4 * 88 : -88 * (1 - out((f - .4) / .6));
      insert.style.transform = `perspective(600px) rotateX(${a}deg)`;
      insert.style.background = !again && t >= T.question || !s.suggestion || !again ? '' : f >= .4 && t < flipAt + 1.4 ? '#fff3bf' : '';
    });
  }
  if (scene === 'list') {
    t < T.wipe ? caption($('listcap'), 'Codex used to list what each one does.', t, T.list) : caption($('listcap'), 'Since 0.176.0, by default, it lists only names and locations.', t, T.wipe);
    descs.forEach((d, i) => { d.style.width = ''; const full = d.scrollWidth; const v = out(p(t, T.wipe + i * .12, .8)); d.style.width = v ? `${full * (1 - v)}px` : ''; d.style.opacity = 1 - v; });
    $('rows').style.transform = `translateY(${(1 - out(p(t, T.list, .6))) * 90}px)`;
  }
  if (scene === 'term') {
    const back = t >= T.undo;
    terminal(back ? undo : check);
    caption($('termcap'), back ? 'Changed your mind? Undo puts it back, byte for byte.' : 'Triggerfix finds the names that don’t say enough.', t, back ? T.undo : T.term);
    show(t, back ? T.undoTyped : T.typed, back ? T.undoLines : T.lines, T.lineGap);
    $('termbox').style.top = back ? '400px' : '366px'; $('termbox').style.fontSize = back ? '50px' : '';
  }
  $('note').style.opacity = scene === 'term' && t < T.undo ? out(p(t, T.lines + 9 * T.lineGap, .4)) : 0;
  if (scene === 'end') {
    const v = out(p(t, T.logo, .6)); $('endname').style.transform = `translateY(${(1 - v) * 120}px)`;
    caption($('endline'), 'Names that say what the skill does.', t, T.logo + .6);
    $('endfree').style.opacity = out(p(t, T.logo + 1.2, .5));
  }
};
window.ready = fetch('../site/index.html').then((r) => r.text()).then((h) => { $('defs').innerHTML = h.match(/<svg[\s\S]*?<\/svg>/)[0]; }).then(() => document.fonts.load('850 80px Overpass')).then(() => document.fonts.load('700 30px "Overpass Mono"')).then(() => document.fonts.ready).then(() => { seek(0); return true; });
