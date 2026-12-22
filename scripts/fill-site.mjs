// Runs the real tool on the example skills and puts its output into site/index.html,
// so the page can only show what the tool prints. Also writes video/data.js for the launch video.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'triggerfix-site-')));
const FOLDER = '.agents/skills';
fs.cpSync(path.join(repo, 'examples/skills'), path.join(temp, FOLDER), { recursive: true });
const run = (...args) => execFileSync(process.execPath, [path.join(repo, 'bin/triggerfix.js'), ...args], {
  cwd: temp, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '1', XDG_STATE_HOME: path.join(temp, 'state') },
}).trimEnd();

const only = 'falcon,release';
const found = JSON.parse(run(FOLDER, '--json')).skills;
const out = {
  check: `$ triggerfix ${FOLDER}\n${run(FOLDER)}`,
  apply: `$ triggerfix ${FOLDER} --apply --yes --only ${only}\n${run(FOLDER, '--apply', '--yes', '--only', only)}`,
  undo: `$ triggerfix undo ${FOLDER}\n${run('undo', FOLDER)}`,
};
run(FOLDER, '--apply', '--yes');
out.undoAll = `$ triggerfix undo ${FOLDER}\n${run('undo', FOLDER)}`; // the video renames all four
fs.rmSync(temp, { recursive: true });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const CLASS = { 1: 'bold', 31: 'red', 32: 'green', 33: 'yellow' };
const html = (s) => esc(s)
  .replace(/^\$ .*$/m, (l) => `<span class="o-cmd">${l}</span>`)
  .replace(/\u001b\[(1|31|32|33)m([\s\S]*?)\u001b\[0m/g, (_, c, t) => `<span class="o-${CLASS[c]}">${t}</span>`);

// One block per line, so a line that wraps on a narrow screen keeps its indent.
const lines = (s) => html(s).replace(/\n {16}/g, ' ').split('\n').map((l) => {
  const indent = l.replace(/<[^>]*>/g, '').match(/^(\s*(why|does|try)\s+|To [\w ]+:\s+|\s+\d+ [-+] |\s*)/)[0].length;
  return `<span class="ln" style="--in:${indent}ch">${l.replace(/--[a-z]+/g, '<span class="flag">$&</span>')}</span>`;
}).join('');

const [, on, off] = fs.readFileSync(path.join(repo, 'examples/codex-skill-list.txt'), 'utf8').split(/^## .*$/m)
  .map((b) => b.split('\n').filter((l) => l.startsWith('- ')));
const rows = (lines) => lines.map((l) => `<span class="row">${esc(l).replace(/^- ([\w-]+):/, '- <b>$1</b>:')}</span>`).join('');

const LOOK = { falcon: ['key-a', '--red'], release: ['key-b brass', '--yellow'], lantern: ['key-c', '--blue'], pdf: ['key-a brass', '--white'], 'fix-flaky-tests': ['key-b', '--green'] };
const tag = (name) => name.split(/(?<=-)/).join('<wbr>');
const keys = Object.keys(LOOK).map((folder) => {
  const s = found.find((x) => x.folder === folder);
  const [[shape, metal = ''], colour] = [LOOK[folder][0].split(' '), LOOK[folder][1]];
  return `<li><button type="button" class="key ${metal}" style="--tag:var(${colour})" aria-pressed="false" data-old="${s.name}" data-new="${s.suggestion ?? s.name}" data-does="${esc(s.description)}"><i class="ring"></i><svg aria-hidden="true"><use href="#${shape}"/></svg><span class="tag"><span class="insert"><span>${tag(s.name)}</span></span></span></button></li>`;
}).join('\n      ');

const page = path.join(repo, 'site/index.html');
let text = fs.readFileSync(page, 'utf8');
const put = (open, close, value) => {
  const [a, b] = [text.indexOf(open), text.indexOf(close, text.indexOf(open))];
  if (a < 0 || b < 0) throw new Error(`no ${open} in the page`);
  text = text.slice(0, a + open.length) + value + text.slice(b);
};
put('<!--KEYS-->', '<!--/KEYS-->', keys);
put('<!--LIST:on-->', '<!--/LIST-->', rows(on));
put('<!--LIST:off-->', '<!--/LIST-->', rows(off));
for (const k of ['check', 'apply', 'undo']) put(`<!--OUT:${k}-->`, '<!--/OUT-->', lines(out[k]));
fs.writeFileSync(page, text);

fs.mkdirSync(path.join(repo, 'video'), { recursive: true });
const data = { out: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, html(v)])), on, off, skills: found.map(({ name, suggestion, description }) => ({ name, suggestion, description })) };
fs.writeFileSync(path.join(repo, 'video/data.js'), `// Written by scripts/fill-site.mjs from real output.\nwindow.DATA = ${JSON.stringify(data, null, 1)};\n`);
console.log('filled site/index.html and video/data.js');
