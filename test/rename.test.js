import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scan } from '../src/scan.js';
import { choose, plan, apply, undo } from '../src/rename.js';

// Undo records go to a throwaway state folder, never the real one.
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'triggerfix-state-'));
process.env.XDG_STATE_HOME = STATE;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));

const BIN = fileURLToPath(new URL('../bin/triggerfix.js', import.meta.url));
const run = (...args) => {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { ...r, all: r.stdout + r.stderr };
};
const md = (name, description, body = '') => `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

function make(t, files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'triggerfix-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, '.agents', 'skills');
  fs.mkdirSync(root, { recursive: true });
  for (const [p, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), text);
  }
  return root;
}

// Every path with its type, mode and content hash.
function snapshot(root) {
  const out = {};
  for (const p of fs.readdirSync(root, { recursive: true }).sort()) {
    const full = path.join(root, p);
    const s = fs.lstatSync(full);
    out[p] = [s.mode, s.isSymbolicLink() ? fs.readlinkSync(full) : s.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') : 'dir'].join();
  }
  return out;
}
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');

const NOTES = 'Write release notes from merged pull requests.';
const DEPLOY = 'Deploy the payments service to staging and run the tests.';

test('checking never writes', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  const before = snapshot(root);
  const r = run(root);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /UNCLEAR {2}release[\s\S]*try {3}write-release-notes/);
  assert.match(r.stdout, /omit_skill_descriptions = false/);
  run(root, '--json');
  assert.deepEqual(snapshot(root), before);
});

test('broken skills are reported and never renamed', (t) => {
  const root = make(t, {
    'bad-yaml/SKILL.md': '---\nname: [oops\ndescription: x\n---\n',
    'twice/SKILL.md': '---\nname: a\nname: b\ndescription: x\n---\n',
    'no-front/SKILL.md': '# hello\n',
    'no-name/SKILL.md': '---\ndescription: Write notes for the team.\n---\n',
    'latin/SKILL.md': Buffer.from('---\nname: caf\xe9\n---\n', 'latin1'),
    'no-desc/SKILL.md': '---\nname: falcon\n---\n',
  });
  const before = snapshot(root);
  const levels = Object.fromEntries(scan(root).skills.map((s) => [s.folder, s.level]));
  assert.deepEqual(levels, { 'bad-yaml': 'broken', twice: 'broken', 'no-front': 'broken', 'no-name': 'broken', latin: 'broken', 'no-desc': 'unknown' });
  assert.match(run(root, '--apply', '--yes', '--name', 'bad-yaml=write-notes').stdout, /Skipped:\n {2}bad-yaml: invalid YAML/);
  assert.deepEqual(snapshot(root), before);
});

test('apply renames folder, name and clear references; undo restores every byte', (t) => {
  const root = make(t, {
    // BOM, CRLF, quoted name, comment, non-ASCII text, no final newline
    'release/SKILL.md': `\uFEFF---\r\nname: "release"   # keep me\r\ndescription: ${NOTES}\r\nmetadata:\r\n  note: naïve 日本\r\n---\r\nUse $release here. Path: ./scripts/run.sh`,
    'release/scripts/run.sh': '#!/bin/sh\nrelease=1\necho "$release" ../.agents/skills/release/data.txt .agents/skills/release/data.txt\n',
    'release/agents/openai.yaml': 'interface:\n  default_prompt: "Use $release to draft notes"\n',
    'release/blob.bin': Buffer.from([0, 1, 2, 255]),
    'review-code/SKILL.md': md('review-code', 'Review code for bugs.', [
      'See [notes](../release/SKILL.md) and $release, then $release-candidate.',
      'We release weekly. https://example.com/skills/release/ stays.',
      'So do ~/.claude/skills/release/x and github.com/o/r/tree/main/skills/release here.',
      '````md', '```bash', 'echo $release', '```', '$release', '````',
      '```bash', 'echo $release', '```', '```', '$release', '```', ''].join('\n')),
    'review-code/deep/x.md': 'Up two: ../../release/SKILL.md. Wrong: ../release/SKILL.md\n',
  });
  fs.chmodSync(path.join(root, 'release/scripts/run.sh'), 0o755);
  const before = snapshot(root);
  const r = run(root, '--apply', '--yes');
  assert.equal(r.status, 0, r.all);
  assert.ok(!fs.existsSync(path.join(root, 'release')));
  assert.equal(read(root, 'write-release-notes/SKILL.md'), `\uFEFF---\r\nname: write-release-notes   # keep me\r\ndescription: ${NOTES}\r\nmetadata:\r\n  note: naïve 日本\r\n---\r\nUse $write-release-notes here. Path: ./scripts/run.sh`);
  assert.equal(read(root, 'write-release-notes/scripts/run.sh'), '#!/bin/sh\nrelease=1\necho "$release" ../.agents/skills/release/data.txt .agents/skills/write-release-notes/data.txt\n');
  assert.match(read(root, 'write-release-notes/agents/openai.yaml'), /Use \$write-release-notes to/);
  assert.equal(read(root, 'review-code/SKILL.md').split('---\n')[2], [
    'See [notes](../write-release-notes/SKILL.md) and $write-release-notes, then $release-candidate.',
    'We release weekly. https://example.com/skills/release/ stays.',
    'So do ~/.claude/skills/release/x and github.com/o/r/tree/main/skills/release here.',
    '````md', '```bash', 'echo $release', '```', '$release', '````',
    '```bash', 'echo $release', '```', '```', '$write-release-notes', '```', ''].join('\n'));
  assert.equal(read(root, 'review-code/deep/x.md'), 'Up two: ../../write-release-notes/SKILL.md. Wrong: ../release/SKILL.md\n');
  assert.match(r.stdout, /stay as they are:[\s\S]*We release weekly/);
  assert.equal(run('undo', root).status, 0);
  assert.deepEqual(snapshot(root), before);
  assert.match(run('undo', root).stderr, /nothing to undo/);
});

test('two renames in a row undo one at a time', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY) });
  const first = snapshot(root);
  run(root, '--apply', '--yes');
  assert.ok(fs.existsSync(path.join(root, 'deploy-payments-service')));
  run(root, '--apply', '--yes', '--name', 'deploy-payments-service=ship-payments');
  assert.ok(fs.existsSync(path.join(root, 'ship-payments')));
  run('undo', root);
  assert.ok(fs.existsSync(path.join(root, 'deploy-payments-service')));
  run('undo', root);
  assert.deepEqual(snapshot(root), first);
});

test('collisions are skipped', (t) => {
  const root = make(t, {
    'release/SKILL.md': md('release', NOTES),
    'write-release-notes/readme.txt': 'not a skill, still in the way',
    'falcon/SKILL.md': md('falcon', DEPLOY),
    'eagle/SKILL.md': md('eagle', DEPLOY),
    'pdf/SKILL.md': md('pdf', 'Read PDF files for the user.'),
    'other/SKILL.md': md('Read-PDF-files', 'Something else that is taken.'),
  });
  const before = snapshot(root);
  const { stdout } = run(root, '--apply', '--yes', '--only', 'release,falcon,eagle,pdf');
  assert.match(stdout, /release: "write-release-notes" already exists in this folder/);
  assert.match(stdout, /falcon: another skill would also become/);
  assert.match(stdout, /pdf: a skill named "read-pdf-files" already exists/);
  assert.match(stdout, /Nothing to rename/);
  assert.deepEqual(snapshot(root), before);
});

test('symlinked skills are checked but never renamed or edited through', (t) => {
  const home = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY, 'See $release\n') });
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  fs.symlinkSync(path.join(home, 'falcon'), path.join(root, 'falcon'));
  const outside = snapshot(home);
  const { stdout } = run(root, '--apply', '--yes', '--include-managed');
  assert.match(stdout, /falcon: symlink/);
  assert.ok(fs.existsSync(path.join(root, 'write-release-notes')));
  assert.deepEqual(snapshot(home), outside);
});

test('git and plugin skills are skipped, references included, unless asked', (t) => {
  const root = make(t, {
    'falcon/SKILL.md': md('falcon', DEPLOY, 'Then $release\n'),
    'falcon/.git/HEAD': 'ref: x\n',
    'eagle/SKILL.md': md('eagle', 'Resize images for the shop.'),
    'eagle/.codex-plugin/plugin.json': '{}',
    'release/SKILL.md': md('release', NOTES),
  });
  const { stdout } = run(root, '--apply', '--yes');
  assert.match(stdout, /falcon: managed by git/);
  assert.match(stdout, /eagle: managed by plugin/);
  assert.match(read(root, 'falcon/SKILL.md'), /Then \$release/);
  run('undo', root);
  run(root, '--apply', '--yes', '--include-managed');
  assert.match(read(root, 'deploy-payments-service/SKILL.md'), /Then \$write-release-notes/);
});

test('a name shared by two skills is not rewritten in text', (t) => {
  const root = make(t, {
    'one/SKILL.md': md('release', NOTES),
    'two/SKILL.md': md('release', 'Something different for the team.'),
    'review-code/SKILL.md': md('review-code', 'Review code for bugs.', 'Run $release\n'),
  });
  run(root, '--apply', '--yes', '--name', 'one=write-release-notes', '--name', 'two=plan-release-dates');
  assert.match(read(root, 'review-code/SKILL.md'), /Run \$release\n/);
});

test('undo refuses to throw away later edits', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY) });
  run(root, '--apply', '--yes');
  fs.appendFileSync(path.join(root, 'deploy-payments-service/SKILL.md'), 'new work\n');
  const now = snapshot(root);
  assert.match(run('undo', root).stderr, /edited after the rename/);
  assert.deepEqual(snapshot(root), now);
});

test('undo repairs a rename that was cut off half way', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY), 'release/SKILL.md': md('release', NOTES) });
  const before = snapshot(root);
  run(root, '--apply', '--yes');
  fs.renameSync(path.join(root, 'write-release-notes'), path.join(root, 'release'));
  undo(root);
  assert.deepEqual(snapshot(root), before);
});

const planned = (root, names) => {
  const found = scan(root);
  return plan(found, choose(found, new Map(Object.entries(names))).renames);
};

test('a failure half way puts everything back', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY), 'zebra/SKILL.md': md('zebra', 'Resize images for the shop.') });
  fs.chmodSync(path.join(root, 'zebra'), 0o555); // no new files here, so the second write fails
  const before = snapshot(root);
  const r = run(root, '--apply', '--yes');
  assert.match(r.stderr, /Everything was put back/);
  assert.deepEqual(snapshot(root), before);
  assert.match(run('undo', root).stderr, /nothing to undo/);
  fs.chmodSync(path.join(root, 'zebra'), 0o755);
});

test('read-only files stop the rename before it starts', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY) });
  fs.chmodSync(path.join(root, 'falcon/SKILL.md'), 0o444);
  const before = snapshot(root);
  assert.match(run(root, '--apply', '--yes').stderr, /read-only. Nothing was renamed/);
  assert.deepEqual(snapshot(root), before);
});

test('changes made while the question is open stop the rename', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  const p = planned(root, { release: 'write-release-notes' });
  fs.mkdirSync(path.join(root, 'write-release-notes'));
  const before = snapshot(root);
  assert.throws(() => apply(p), /appeared while you were deciding/);
  assert.deepEqual(snapshot(root), before);
  fs.rmdirSync(path.join(root, 'write-release-notes'));
  fs.appendFileSync(path.join(root, 'release/SKILL.md'), 'x');
  assert.throws(() => apply(p), /changed while you were deciding/);
});

test('undo records inside a skills folder are ignored', (t) => {
  const root = make(t, {
    'falcon/SKILL.md': md('falcon', DEPLOY),
    '.triggerfix/undo-000009.json': JSON.stringify({ version: 1, renames: [{ from: '.git', to: 'falcon' }], files: [] }),
  });
  const before = snapshot(root);
  assert.match(run('undo', root).stderr, /nothing to undo/);
  assert.deepEqual(snapshot(root), before);
});

test('bundled skills and other repositories in the folder are never edited', (t) => {
  const root = make(t, {
    'release/SKILL.md': md('release', NOTES),
    '.system/x/SKILL.md': md('x', 'Something.', 'Use $release and ../../release/SKILL.md\n'),
    'repo/.git/HEAD': 'ref: x\n',
    'repo/notes.md': 'Use $release\n',
  });
  const [a, b] = [read(root, '.system/x/SKILL.md'), read(root, 'repo/notes.md')];
  assert.match(run(root, '--apply', '--yes').stdout, /repo\/notes.md:1/);
  assert.deepEqual([read(root, '.system/x/SKILL.md'), read(root, 'repo/notes.md')], [a, b]);
});

test('a skill that something links to is skipped', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES), 'falcon/SKILL.md': md('falcon', DEPLOY), 'falcon/run.sh': 'x', 'other/readme.txt': 'x' });
  fs.symlinkSync('../release/SKILL.md', path.join(root, 'other/link.md'));
  const claude = path.join(root, '../../.claude/skills');
  fs.mkdirSync(claude, { recursive: true });
  fs.symlinkSync('../../.agents/skills/falcon', path.join(claude, 'falcon'));
  const { stdout } = run(root, '--apply', '--yes');
  assert.match(stdout, /release: other\/link.md links to it/);
  assert.match(stdout, /falcon: .*\.claude\/skills\/falcon links to it/);
  fs.rmSync(claude, { recursive: true });
  fs.symlinkSync('run.sh', path.join(root, 'falcon/go.sh')); // a relative link inside the skill moves with it
  run(root, '--apply', '--yes');
  assert.equal(read(root, 'deploy-payments-service/go.sh'), 'x');
});

test('one unreadable entry does not hide the others', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY), 'loop/x': '', 'plain.txt': 'x' });
  fs.symlinkSync('SKILL.md', path.join(root, 'loop/SKILL.md'));
  fs.symlinkSync('nowhere', path.join(root, 'gone'));
  const levels = Object.fromEntries(scan(root).skills.map((s) => [s.folder, s.level]));
  assert.deepEqual(levels, { falcon: 'vague', loop: 'broken' });
});

test('large files are listed as not checked, and accented folder names are matched', (t) => {
  const root = make(t, { 'café/SKILL.md': md('café', NOTES, 'x\n'), 'review-code/SKILL.md': md('review-code', 'Review code for bugs.', 'See skills/café/run and ../café/SKILL.md\n'), 'review-code/big.md': 'Use $release '.repeat(90000) });
  const before = snapshot(root);
  const { stdout } = run(root, '--apply', '--yes', '--name', 'café=write-release-notes');
  assert.match(stdout, /Not checked for mentions:\n {2}review-code\/big.md \(over 1 MB\)/);
  assert.match(read(root, 'review-code/SKILL.md'), /See skills\/write-release-notes\/run and ..\/write-release-notes\/SKILL.md/);
  run('undo', root);
  assert.deepEqual(snapshot(root), before);
});

test('a skill whose name cannot be changed cleanly does not stop the others', (t) => {
  const root = make(t, { 'falcon/SKILL.md': `---\nname: &n falcon\ndescription: ${DEPLOY}\nalso: *n\n---\n`, 'release/SKILL.md': md('release', NOTES) });
  assert.match(run(root, '--apply', '--yes').stdout, /falcon: setting the name/);
  assert.ok(fs.existsSync(path.join(root, 'write-release-notes')));
});

test('refuses without a yes, and rejects bad names and flags', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY) });
  const before = snapshot(root);
  assert.match(run(root, '--apply').stderr, /needs a yes/);
  assert.match(run(root, '--apply', '--yes', '--name', 'falcon=../up').stdout, /not a valid skill name/);
  assert.match(run(root, '--apply', '--yes', '--name', 'falcon=123').stdout, /would change more than the name/);
  assert.equal(run(root, '--yes').status, 2);
  assert.equal(run(root, '--nope').status, 2);
  assert.equal(run(path.join(root, 'missing')).status, 2);
  assert.match(run(path.join(root, 'falcon')).stderr, /single skill/);
  assert.deepEqual(snapshot(root), before);
});

test('terminal control codes in a skill are not printed', (t) => {
  const root = make(t, { 'falcon/SKILL.md': '---\nname: "fal\\e[31mcon"\ndescription: "Deploy the \\e]0;x\\a service to staging."\n---\n' });
  assert.ok(!/[\u001b\u0007]/.test(run(root).all));
});

test('skills that only run by explicit request are left alone', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY), 'falcon/agents/openai.yaml': 'policy:\n  allow_implicit_invocation: false\n' });
  assert.equal(scan(root).skills[0].level, 'clear');
});

test('a name that starts another skill\'s name is not mistaken for it', (t) => {
  const root = make(t, {
    'docs/SKILL.md': md('Docs', NOTES), 'docs v2/SKILL.md': md('Docs v2', NOTES), 'docs@2/SKILL.md': md('docs@2', NOTES), 'docs old/x.txt': 'x',
    'other/SKILL.md': md('other', NOTES, '<../docs v2/SKILL.md> ../docs@2/SKILL.md <../docs old/x.txt> $Docs v2 ../docs/SKILL.md\n'),
  });
  const before = snapshot(root);
  run(root, '--apply', '--yes', '--name', 'docs=write-docs');
  assert.match(read(root, 'other/SKILL.md'), /<\.\.\/docs v2\/SKILL.md> \.\.\/docs@2\/SKILL.md <\.\.\/docs old\/x.txt> \$Docs v2 \.\.\/write-docs\/SKILL.md\n$/);
  undo(root);
  run(root, '--apply', '--yes', '--name', 'docs=write-docs', '--name', 'docs v2=edit-docs-two');
  assert.match(read(root, 'other/SKILL.md'), /<\.\.\/edit-docs-two\/SKILL.md> .* \$edit-docs-two \.\.\/write-docs\/SKILL.md\n$/);
  undo(root);
  assert.deepEqual(snapshot(root), before);
});

test('only one run at a time can change a folder', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  const lock = path.join(STATE, 'triggerfix', crypto.createHash('sha256').update(root).digest('hex').slice(0, 24), 'lock');
  fs.mkdirSync(lock, { recursive: true });
  const before = snapshot(root);
  assert.match(run(root, '--apply', '--yes').stderr, /another triggerfix run/);
  assert.match(run('undo', root).stderr, /another triggerfix run/);
  assert.deepEqual(snapshot(root), before);
  fs.rmdirSync(lock);
  assert.equal(run(root, '--apply', '--yes').status, 0);
  assert.equal(run('undo', root).status, 0);
  assert.deepEqual(snapshot(root), before);
});

test('an edit saved in the middle of a run is never lost or garbled', (t) => {
  const real = fs.readFileSync;
  // Reads of this file: scan, reference search, check before starting, check right before the write.
  // A save after that last check can still be overwritten; the README says so.
  for (const n of [1, 2, 3]) {
    const root = make(t, { 'release/SKILL.md': md('release', NOTES), 'zz/SKILL.md': md('write-zz', NOTES, 'See $release.\n') });
    const file = path.join(root, 'zz/SKILL.md');
    const edited = `${real(file, 'utf8').replace('See', 'A new line.\nSee')}`;
    let seen = 0;
    fs.readFileSync = (p, ...rest) => {
      const data = real(p, ...rest);
      if (p === file && ++seen === n) fs.writeFileSync(file, edited);
      return data;
    };
    try { apply(planned(root, { release: 'write-release-notes' })); } catch { /* refusing is fine */ } finally { fs.readFileSync = real; }
    assert.ok(seen >= n);
    assert.ok([edited, edited.replace('$release', '$write-release-notes')].includes(real(file, 'utf8')), `read ${n}: ${real(file, 'utf8')}`);
  }
});

test('shell variables in Markdown are left alone', (t) => {
  const body = ['1. ```bash', '   echo $release', '   ```', '```bash', 'echo $release', '```', '`$release/bin`', '“$release” release—then $releasé', ''].join('\n');
  const script = ['```', 'release=$(git describe)', 'echo $release', '```', '', '    echo $release', ''].join('\n');
  const root = make(t, { 'release/SKILL.md': md('release', NOTES), 'a/SKILL.md': md('a', NOTES, body), 'b/SKILL.md': md('b', NOTES, script), 'c/x.txt': Buffer.from('\uFEFF$release', 'utf16le') });
  const before = [read(root, 'a/SKILL.md'), read(root, 'b/SKILL.md')];
  const { stdout } = run(root, '--apply', '--yes', '--name', 'release=write-release-notes');
  assert.deepEqual([read(root, 'a/SKILL.md'), read(root, 'b/SKILL.md')], before);
  assert.match(stdout, /“\$release” release—then/);
  assert.match(stdout, /c\/x.txt \(UTF-16\)/);
});

test('links under another name, through another link, or out and back in are respected', (t) => {
  const blocked = (link) => {
    const root = make(t, { 'release/SKILL.md': md('release', NOTES), 'release/run.sh': 'x', 'other/x.txt': 'x' });
    link(root);
    const before = snapshot(root);
    assert.match(run(root, '--apply', '--yes').stdout, /release: .* links to it/);
    assert.deepEqual(snapshot(root), before);
  };
  blocked((root) => {
    const claude = path.join(root, '../../.claude/skills');
    fs.mkdirSync(claude, { recursive: true });
    fs.symlinkSync('../../.agents/skills/release', path.join(claude, 'my-release'));
  });
  blocked((root) => fs.symlinkSync('../release/run.sh', path.join(root, 'release/go.sh')));
  blocked((root) => {
    fs.mkdirSync(path.join(root, '../outside'));
    fs.symlinkSync('../../outside', path.join(root, 'release/ptr'));
    fs.symlinkSync('../release/ptr', path.join(root, 'other/l'));
  });
});

test('a folder typed in another case is the same folder', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  const typed = root.replace(/skills$/, 'Skills');
  if (!fs.existsSync(typed)) return t.skip('case-sensitive disk');
  assert.equal(run(typed, '--apply', '--yes').status, 0);
  assert.equal(run('undo', root).status, 0);
  assert.ok(fs.existsSync(path.join(root, 'release')));
});

test('undo refuses copies, damaged records and paths outside the folder', (t) => {
  const root = make(t, { 'release/SKILL.md': md('release', NOTES) });
  const victim = path.join(root, '../victim');
  fs.writeFileSync(victim, 'mine');
  run(root, '--apply', '--yes');
  const to = path.join(root, 'write-release-notes');
  fs.cpSync(to, path.join(root, 'copy'), { recursive: true });
  fs.renameSync(to, path.join(root, 'release'));
  fs.renameSync(path.join(root, 'copy'), to);
  assert.match(run('undo', root).stderr, /exists again/);
  fs.rmSync(path.join(root, 'release'), { recursive: true });
  const record = path.join(STATE, 'triggerfix', crypto.createHash('sha256').update(root).digest('hex').slice(0, 24), 'undo-000001.json');
  const good = fs.readFileSync(record, 'utf8');
  const forged = JSON.parse(good);
  Object.assign(forged.files[0], { path: '../victim', after: crypto.createHash('sha256').update('mine').digest('hex') });
  fs.writeFileSync(record, JSON.stringify(forged));
  assert.match(run('undo', root).stderr, /outside this folder/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'mine');
  fs.writeFileSync(record, good.slice(0, 40));
  assert.match(run('undo', root).stderr, /undo-000001.json is damaged/);
  fs.writeFileSync(record, good);
  assert.equal(run('undo', root).status, 0);
});

test('the printed undo command is safe to paste', (t) => {
  const root = path.join(path.dirname(make(t, {})), "a $(echo X) it's");
  fs.mkdirSync(path.join(root, 'release'), { recursive: true });
  fs.writeFileSync(path.join(root, 'release/SKILL.md'), md('release', NOTES));
  const line = run(root, '--apply', '--yes').stdout.match(/triggerfix undo (.*)/)[1];
  assert.equal(spawnSync('sh', ['-c', `printf %s ${line}`], { encoding: 'utf8' }).stdout, root);
});

test('undo repairs a cut-off rename that only changed upper and lower case', (t) => {
  const root = make(t, { 'Bb/SKILL.md': md('Bb', NOTES), 'aa/SKILL.md': md('aa', DEPLOY) });
  if (!fs.existsSync(path.join(root, 'bb'))) return t.skip('case-sensitive disk');
  const before = snapshot(root);
  assert.equal(run(root, '--apply', '--yes', '--name', 'Bb=bb', '--name', 'aa=deploy-payments').status, 0);
  fs.renameSync(path.join(root, 'bb'), path.join(root, 'Bb'));
  const r = run('undo', root);
  assert.equal(r.status, 0, r.all);
  assert.deepEqual(snapshot(root), before);
});

test('one odd file or link does not block a rename', (t) => {
  const odd = {
    'lower-case skill.md': (root) => fs.renameSync(path.join(root, 'release/SKILL.md'), path.join(root, 'release/skill.md')),
    'NUL byte': (root) => fs.appendFileSync(path.join(root, 'release/SKILL.md'), '\0'),
    'looping link': (root) => fs.symlinkSync('loop/x', path.join(root, 'release/loop')),
    'link through a file': (root) => fs.symlinkSync('../release/SKILL.md/x', path.join(root, 'other/l')),
    'agent folder that is a file': (root) => { fs.mkdirSync(path.join(root, '../../.cursor')); fs.writeFileSync(path.join(root, '../../.cursor/skills'), ''); },
  };
  for (const [what, prepare] of Object.entries(odd)) {
    const root = make(t, { 'release/SKILL.md': md('release', NOTES, 'Use $release.\n'), 'other/SKILL.md': md('other', DEPLOY) });
    prepare(root);
    if (!fs.existsSync(path.join(root, 'release/SKILL.md'))) continue; // case-sensitive disk
    const bytes = read(root, 'release/SKILL.md');
    const r = run(root, '--apply', '--yes', '--name', 'release=write-release-notes', '--name', 'other=deploy-payments');
    assert.match(r.stdout, /Renamed 2\./, `${what}: ${r.all}`);
    assert.match(read(root, 'write-release-notes/SKILL.md'), /^---\nname: write-release-notes\n/, what);
    undo(root);
    assert.equal(read(root, 'release/SKILL.md'), bytes, what);
  }
});

test('unusual ways of writing a name are changed correctly or listed', (t) => {
  const root = make(t, {
    'release/SKILL.md': md('release', NOTES), 'release a/x.txt': 'x',
    'a/SKILL.md': md('a', NOTES, '- ```npm test``` first\n- Then $release\n```\nmid $release\n```\n```bash\necho $release\n```\nUse $release and stop. 请使用$release技能\n'),
    'b/SKILL.md': md('b', NOTES, '```\n$release = 5\n```\n'),
  });
  const { stdout } = run(root, '--apply', '--yes', '--name', 'release=write-release-notes');
  assert.match(read(root, 'a/SKILL.md'), /Then \$write-release-notes\n```\nmid \$write-release-notes\n```\n```bash\necho \$release\n```\nUse \$write-release-notes and stop. 请使用\$release技能\n$/);
  assert.match(read(root, 'b/SKILL.md'), /\$release = 5/);
  assert.match(stdout, /请使用\$/);
  assert.match(stdout, /b\/SKILL.md:\d+  \$release = 5/);
});

test('putting things back tries every file and keeps an edit made mid-run', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const root = make(t, { 'aa/SKILL.md': md('aa', DEPLOY), 'bb/SKILL.md': md('bb', DEPLOY), 'cc/SKILL.md': md('cc', DEPLOY) });
  const p = planned(root, { aa: 'write-a', bb: 'write-b', cc: 'write-c' });
  const first = read(root, 'aa/SKILL.md');
  const realRead = fs.readFileSync;
  let seen = 0;
  fs.readFileSync = (f, ...rest) => {
    if (f === path.join(root, 'cc/SKILL.md') && ++seen === 2) { // right before the last write
      fs.writeFileSync(path.join(root, 'bb/SKILL.md'), 'my edit');
      fs.writeFileSync(f, 'another edit');
    }
    return realRead(f, ...rest);
  };
  try { assert.throws(() => apply(p), /Putting things back also failed: .*bb\/SKILL.md was edited/); } finally { fs.readFileSync = realRead; }
  assert.equal(read(root, 'aa/SKILL.md'), first);
  assert.equal(read(root, 'bb/SKILL.md'), 'my edit');
  assert.equal(read(root, 'cc/SKILL.md'), 'another edit');
});

test('the printed undo command keeps repeated spaces', (t) => {
  const root = path.join(path.dirname(make(t, {})), 'my  skills');
  fs.mkdirSync(path.join(root, 'release'), { recursive: true });
  fs.writeFileSync(path.join(root, 'release/SKILL.md'), md('release', NOTES));
  assert.ok(run(root, '--apply', '--yes').stdout.includes(`triggerfix undo '${root}'`));
});
