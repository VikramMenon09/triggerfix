const T = window.TL, D = window.DATA;
const $ = (id) => document.getElementById(id);
const clamp = (x) => Math.min(1, Math.max(0, x));
const out = (x) => 1 - (1 - clamp(x)) ** 4;                     // ease out
const p = (t, at, d) => clamp((t - at) / d);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// The two lists Codex printed.
const LINE = 44, PAD = 23;
$('rows').innerHTML = D.on.map((l) => { const [, n, rest] = l.match(/^- ([\w-]+): (.*)$/); return `<div class="row">- <b>${n}</b>: <span class="on">${esc(rest)}</span><span class="off">${esc(D.off.find((o) => o.startsWith(`- ${n}:`)).split(': ').slice(1).join(': '))}</span></div>`; }).join('');
const rows = [...document.querySelectorAll('.row')];

// Real tool output. Long runs are cut to whole blocks so they can be read, and the screen says so.
const blocks = D.out.check.split('\n\n');
const pick = (n) => blocks.find((b) => b.includes(`<span class="o-bold">${n}</span>`));
const applied = D.out.apply.split('\n\n');
const SCREENS = {
  check: [blocks[0], pick('falcon'), pick('release')].join('\n\n').split('\n'),
  apply: [...applied.slice(0, 3), applied.find((b) => b.startsWith('Rename 1 skill?')), applied.find((b) => b.startsWith('Renamed 1.')).split('\n')[0]].join('\n\n').split('\n'),
  undo: D.out.undo.split('\n'),
};
const indent = (l) => l.replace(/<[^>]*>/g, '').match(/^(\s*(why|does|try)\s+|\s+\d+ [-+] |\s*)/)[0].length;
let shown = null;
const terminal = (key, t, [a, b], from, gap) => {
  if (shown !== key) { $('termbox').innerHTML = SCREENS[key].map((l) => `<span class="l" style="--in:${indent(l)}ch">${l}</span>`).join(''); shown = key; }
  [...$('termbox').children].forEach((el, i) => {
    if (i) { el.style.opacity = out(p(t, from + (i - 1) * gap, .2)); return; }
    const w = el.firstElementChild; w.dataset.full ??= w.textContent;
    w.textContent = w.dataset.full.slice(0, 2 + Math.round(p(t, a, b - a) * (w.dataset.full.length - 2))) + (t < from ? '▏' : '');
  });
};

$('names').innerHTML = D.skills.filter((s) => s.suggestion).sort((a, b) => (a.level === b.level ? 0 : a.level === 'vague' ? -1 : 1))
  .map((s) => `<tr><th><code>${s.name}</code></th><td class="why"><span class="level">${s.level}</span> ${esc(s.reason)}</td><td class="new"><code>${s.suggestion}</code></td></tr>`).join('');
const fresh = [...document.querySelectorAll('.new code')];

const SCENES = [
  [T.list, 'list', 'Codex CLI used to list a description with every skill.'],
  [T.wipe, 'list', 'Since version 0.176.0, by default, it shows only names and locations.'],
  [T.term, 'term', 'Triggerfix checks whether each name says what the skill does.'],
  [T.names, 'table', 'It suggests a clearer name, built from the description.'],
  [T.apply, 'term', 'You review every changed line, then confirm.'],
  [T.undo, 'term', 'Undo puts every file back, byte for byte.'],
  [T.logo, 'end', ''],
];
window.seek = (t) => {
  const [at, scene, text] = SCENES.findLast(([s]) => t >= s) ?? SCENES[0];
  for (const id of ['list', 'term', 'table', 'end']) $(id).style.display = id === scene ? '' : 'none';
  const cap = $(scene).querySelector('.cap');
  if (cap) { cap.textContent = text; cap.style.opacity = at ? out(p(t, at, .3)) : 1; }
  if (scene === 'list') rows.forEach((row, i) => {
    const s = T.wipe + .3 + i * .08, gone = p(t, s, .25), off = gone >= 1;
    row.querySelector('.on').style.cssText = `opacity:${1 - gone};${off ? 'display:none' : ''}`;
    row.querySelector('.off').style.cssText = `opacity:${out(p(t, s + .25, .3))};${off ? '' : 'display:none'}`;
    row.style.height = `${LINE * (2 - out(p(t, s + .25, .45))) + PAD * 2 + 2}px`; row.style.paddingBlock = `${PAD}px`;
  });
  if (scene === 'term') {
    const key = t >= T.undo ? 'undo' : t >= T.apply ? 'apply' : 'check';
    if (key === 'check') terminal(key, t, T.typed, T.lines, T.lineGap);
    if (key === 'apply') {
      terminal(key, t, T.applyTyped, T.applyLines, .08);
      const all = [...$('termbox').children], q = all.findIndex((el) => el.textContent.startsWith('Rename 1 skill?'));
      const ask = SCREENS.apply[q];
      all[q].textContent = t < T.answer ? ask.replace(/ y$/, ' ▏') : ask;
      all.slice(q + 1).forEach((el) => { el.style.opacity = out(p(t, T.answer + .5, .2)); });
    }
    if (key === 'undo') terminal(key, t, T.undoTyped, T.undoLines, .2);
    $('termbox').style.fontSize = key === 'undo' ? '40px' : key === 'apply' ? '27px' : '';
    $('termbox').style.lineHeight = key === 'apply' ? '1.5' : '';
    $('note').textContent = key === 'check' ? 'Two of its four findings on the example skills' : key === 'apply' ? 'Shortened: the tool’s notes about other mentions are not shown' : '';
  }
  if (scene === 'table') fresh.forEach((el, i) => { el.style.opacity = out(p(t, T.rows[i], .3)); });
  if (scene === 'end') { $('end').querySelector('.line').style.opacity = out(p(t, T.logo + .6, .4)); $('end').querySelector('.free').style.opacity = out(p(t, T.logo + 1.2, .4)); }
};
window.ready = Promise.all(['600 64px "Instrument Sans"', '400 30px "Instrument Sans"', '400 30px "JetBrains Mono"', '600 30px "JetBrains Mono"'].map((f) => document.fonts.load(f))).then(() => document.fonts.ready).then(() => { seek(0); return true; });
