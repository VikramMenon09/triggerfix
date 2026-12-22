import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scan } from '../src/scan.js';
import { undo } from '../src/rename.js';

const BIN = fileURLToPath(new URL('../bin/triggerfix.js', import.meta.url));
const run = (...args) => {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { ...r, all: r.stdout + r.stderr };
};
const md = (name, description, body = '') => `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

function make(t, files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'triggerfix-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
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
    'release/scripts/run.sh': '#!/bin/sh\nrelease=1\necho "$release" ~/.agents/skills/release/data.txt\n',
    'release/agents/openai.yaml': 'interface:\n  default_prompt: "Use $release to draft notes"\n',
    'release/blob.bin': Buffer.from([0, 1, 2, 255]),
    'review-code/SKILL.md': md('review-code', 'Review code for bugs.', [
      'See [notes](../release/SKILL.md) and $release, then $release-candidate.',
      'We release weekly. https://example.com/skills/release/ stays.',
      '```bash', 'echo $release', '```', '```', '$release', '```', ''].join('\n')),
    'review-code/deep/x.md': 'Up two: ../../release/SKILL.md. Wrong: ../release/SKILL.md\n',
  });
  fs.chmodSync(path.join(root, 'release/scripts/run.sh'), 0o755);
  const before = snapshot(root);
  const r = run(root, '--apply', '--yes');
  assert.equal(r.status, 0, r.all);
  assert.ok(!fs.existsSync(path.join(root, 'release')));
  assert.equal(read(root, 'write-release-notes/SKILL.md'), `\uFEFF---\r\nname: write-release-notes   # keep me\r\ndescription: ${NOTES}\r\nmetadata:\r\n  note: naïve 日本\r\n---\r\nUse $write-release-notes here. Path: ./scripts/run.sh`);
  assert.equal(read(root, 'write-release-notes/scripts/run.sh'), '#!/bin/sh\nrelease=1\necho "$release" ~/.agents/skills/write-release-notes/data.txt\n');
  assert.match(read(root, 'write-release-notes/agents/openai.yaml'), /Use \$write-release-notes to/);
  assert.equal(read(root, 'review-code/SKILL.md').split('---\n')[2], [
    'See [notes](../write-release-notes/SKILL.md) and $write-release-notes, then $release-candidate.',
    'We release weekly. https://example.com/skills/release/ stays.',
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

test('a failed rename puts everything back', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY), 'zebra/SKILL.md': md('zebra', 'Resize images for the shop.') });
  fs.chmodSync(path.join(root, 'zebra/SKILL.md'), 0o444);
  const before = snapshot(root);
  const r = run(root, '--apply', '--yes');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Everything was put back/);
  assert.deepEqual(snapshot(root), before);
});

test('undo ignores hostile records', (t) => {
  const root = make(t, { 'a/SKILL.md': md('falcon', DEPLOY) });
  const victim = path.join(path.dirname(root), `victim-${process.pid}`);
  t.after(() => fs.rmSync(victim, { force: true }));
  fs.mkdirSync(path.join(root, '.triggerfix'));
  const evil = (o) => fs.writeFileSync(path.join(root, '.triggerfix/undo-1.json'), JSON.stringify({ version: 1, renames: [], files: [], ...o }));
  const file = (p) => ({ files: [{ path: p, before: Buffer.from('x').toString('base64'), after: 'x' }] });
  for (const bad of [file(`../${path.basename(victim)}`), file(victim), { renames: [{ from: '../a', to: 'a' }] }]) {
    evil(bad);
    assert.match(run('undo', root).stderr, /not a valid undo record/);
  }
  assert.ok(!fs.existsSync(victim));
});

test('refuses without a yes, and rejects bad names and flags', (t) => {
  const root = make(t, { 'falcon/SKILL.md': md('falcon', DEPLOY) });
  const before = snapshot(root);
  assert.match(run(root, '--apply').stderr, /needs a yes/);
  assert.match(run(root, '--apply', '--yes', '--name', 'falcon=../up').stdout, /not a valid skill name/);
  assert.match(run(root, '--apply', '--yes', '--name', 'falcon=123').stderr, /damage the frontmatter/);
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
