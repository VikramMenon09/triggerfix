import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFront, managedBy } from './scan.js';
import { NAME_RE, MAX_NAME } from './judge.js';

const MAX_TEXT = 1024 * 1024;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const lstat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const sameFile = (a, b) => Boolean(a && b && a.ino === b.ino && a.dev === b.dev);
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const within = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();

// Yields every file and symlink under dir, without following links.
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const file = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(file);
    else if (e.isFile() || e.isSymbolicLink()) yield { file, link: e.isSymbolicLink() };
  }
}

// Swaps the whole file in at once, so a crash or a full disk never leaves half of it.
function writeWhole(file, data, mode) {
  const temp = path.join(path.dirname(file), `.triggerfix-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temp, data, { flag: 'wx', mode, flush: true });
    fs.chmodSync(temp, mode); // the umask may have narrowed it
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

// SKILL.md with only its name changed, or null if that would alter anything else.
function withName(buffer, to) {
  const front = readFront(buffer);
  if (front.error || !front.range) return null;
  // The range counts characters, the file counts bytes.
  const [start, end] = front.range.map((n) => Buffer.byteLength(front.text.slice(0, n)));
  const after = readFront(Buffer.concat([buffer.subarray(0, start), Buffer.from(to), buffer.subarray(end)]));
  const ok = !after.error && after.data.name === to && isDeepStrictEqual({ ...after.data, name: '' }, { ...front.data, name: '' });
  return ok ? { start, end, line: front.text.slice(0, front.range[0]).split('\n').length } : null;
}

// Something that would dangle if this skill's folder moved: a link inside the root, or one from another agent's folder.
function linkInto(root, folder, links) {
  const dir = path.join(root, folder);
  for (const file of links) {
    const target = real(file);
    const ownRelative = within(file, dir) && !path.isAbsolute(fs.readlinkSync(file));
    if (target && within(target, dir) && !ownRelative) return path.relative(root, file);
  }
  for (const base of new Set([os.homedir(), path.dirname(path.dirname(root))])) {
    for (const agent of ['.claude', '.codex', '.agents', '.cursor']) {
      const file = path.join(base, agent, 'skills', folder);
      if (lstat(file)?.isSymbolicLink() && real(file) === dir) return file;
    }
  }
  return null;
}

// Decides which renames can go ahead. wanted: Map(folder -> new name).
export function choose({ root, skills }, wanted, { includeManaged = false } = {}) {
  const renames = [];
  const skipped = [];
  const links = [...walk(root)].filter((f) => f.link).map((f) => f.file);
  for (const [folder, to] of wanted) {
    const skill = skills.find((s) => s.folder === folder);
    const dir = path.join(root, folder);
    const skip = (why) => skipped.push({ folder, to, why });
    if (!skill) skip('no such skill');
    else if (skill.level === 'broken') skip(skill.reason);
    else if (!NAME_RE.test(to) || to.length > MAX_NAME) skip(`"${to}" is not a valid skill name (lowercase letters, digits, single hyphens, ${MAX_NAME} at most)`);
    else if (skill.blocked && !(skill.managed && includeManaged)) skip(`${skill.blocked}${skill.managed ? '. Add --include-managed to rename it anyway' : ''}`);
    else if (to === folder && to === skill.name) skip('already has that name');
    else if ([...wanted].some(([f, t]) => f !== folder && same(t, to))) skip(`another skill would also become "${to}"`);
    else if (skills.some((s) => s !== skill && (same(s.folder, to) || same(s.name, to)))) skip(`a skill named "${to}" already exists`);
    else if (lstat(path.join(root, to)) && !sameFile(lstat(path.join(root, to)), lstat(dir))) skip(`"${to}" already exists in this folder`);
    else if (!withName(fs.readFileSync(path.join(dir, 'SKILL.md')), to)) skip(`setting the name to "${to}" would change more than the name in its frontmatter`);
    else {
      const link = linkInto(root, folder, links);
      if (link) skip(`${link} links to it, and that link would break`);
      else renames.push({ folder, name: skill.name, to });
    }
  }
  return { renames, skipped };
}

// True when the text before a folder name really leads to this root, not to some other skills folder.
function leadsToRoot(prefix, file, root) {
  const up = prefix.match(/^(?:\.\/)?((?:\.\.\/)+)$/);
  if (up) return path.resolve(path.dirname(file), up[1]) === root;
  if (!/(^|\/)skills\/$/.test(prefix)) return false;
  const p = prefix.slice(0, -1).replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, () => real(os.homedir()) ?? os.homedir());
  return path.isAbsolute(p) ? real(p) === root : root.endsWith(`/${p.replace(/^\.\//, '')}`);
}

// Text is matched as latin1, one character per byte, so every byte that is not a name stays untouched.
function findReferences(root, renames, skills, includeManaged) {
  const edits = [];
  const manual = [];
  const unchecked = [];
  const owners = new Map();
  const ownerOf = (dir) => {
    if (!owners.has(dir)) owners.set(dir, managedBy(dir));
    return owners.get(dir);
  };
  const names = renames.flatMap((r) => [...new Set([r.folder, r.name])].map((old) => {
    const bytes = Buffer.from(old).toString('latin1');
    const pattern = new RegExp(`(?<![A-Za-z0-9_\\x80-\\xff-])${bytes.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_\\x80-\\xff-])`, 'g');
    return { r, old, length: bytes.length, pattern, unique: skills.filter((s) => s.name === old).length === 1 };
  }));
  for (const { file, link } of walk(root)) {
    if (link) continue;
    let buffer;
    try {
      if (fs.statSync(file).size > MAX_TEXT) {
        unchecked.push(`${path.relative(root, file)} (over 1 MB)`);
        continue;
      }
      buffer = fs.readFileSync(file);
    } catch (error) {
      unchecked.push(`${path.relative(root, file)} (${error.code})`);
      continue;
    }
    if (buffer.includes(0)) continue;
    const owner = ownerOf(path.dirname(file));
    const owned = owner && !(includeManaged && !owner.startsWith('Codex'));
    const markdown = /\.(md|mdx)$/i.test(file);
    const invokes = markdown || /openai\.ya?ml$/.test(file);
    let fence = null;
    let at = 0;
    buffer.toString('latin1').split('\n').forEach((line, index) => {
      const start = at;
      at += line.length + 1;
      const tick = markdown && line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})\s*([^\s`]*)/);
      if (tick && !fence) fence = { mark: tick[1], info: tick[2] };
      else if (tick && !tick[2] && tick[1].startsWith(fence.mark)) fence = null;
      for (const { r, old, length, pattern, unique } of names) {
        for (const m of line.matchAll(pattern)) {
          const prefix = line.slice(0, m.index).match(/[^\s"'`()<>[\]]*$/)[0];
          const isPath = old === r.folder && !/^\.\w/.test(line.slice(m.index + length)) && leadsToRoot(prefix, file, root);
          // In a shell block "$release" is a variable, so only prose and unlabelled blocks count.
          const isInvoke = old === r.name && unique && invokes && !fence?.info && prefix === '$';
          const place = { file, line: index + 1, text: Buffer.from(line, 'latin1').toString('utf8').trim() };
          if (!owned && (isPath || isInvoke)) edits.push({ ...place, start: start + m.index, end: start + m.index + length, to: r.to });
          else if (!(path.basename(file) === 'SKILL.md' && /^name:/.test(line))) manual.push(place);
        }
      }
    });
  }
  return { edits, manual, unchecked };
}

// Works out every change without touching the disk.
export function plan({ root, skills }, renames, { includeManaged = false } = {}) {
  const { edits, manual, unchecked } = findReferences(root, renames, skills, includeManaged);
  const byFile = new Map();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const r of renames) {
    const file = path.join(root, r.folder, 'SKILL.md');
    const at = withName(fs.readFileSync(file), r.to);
    byFile.set(file, [...(byFile.get(file) ?? []).filter((e) => e.end <= at.start || e.start >= at.end), { ...at, to: r.to }]);
  }
  const changes = [...byFile].map(([file, list]) => {
    const before = fs.readFileSync(file);
    let text = before.toString('latin1');
    for (const e of list.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.to + text.slice(e.end);
    const after = Buffer.from(text, 'latin1');
    const [oldLines, newLines] = [before, after].map((b) => b.toString('utf8').split('\n'));
    const lines = [...new Set(list.map((e) => e.line))].sort((a, b) => a - b)
      .map((n) => ({ line: n, before: oldLines[n - 1], after: newLines[n - 1] }));
    return { file: path.relative(root, file), before, after, lines };
  });
  return { root, renames, changes, unchecked, manual: manual.map((m) => ({ ...m, file: path.relative(root, m.file) })) };
}

// Undo records live in the user's own state folder. A downloaded skills folder must not be able to supply one.
function recordsDir(root) {
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'triggerfix', sha(root).slice(0, 24));
}
const recordsIn = (dir) => (lstat(dir) ? fs.readdirSync(dir).filter((f) => /^undo-\d{6}\.json$/.test(f)).sort() : []);

export function apply({ root, renames, changes }) {
  for (const c of changes) {
    const file = path.join(root, c.file);
    if (real(file) !== file || !fs.readFileSync(file).equals(c.before)) throw new Error(`${c.file} changed while you were deciding. Nothing was renamed.`);
    try {
      fs.accessSync(file, fs.constants.W_OK);
    } catch {
      throw new Error(`${c.file} is read-only. Nothing was renamed.`);
    }
  }
  for (const r of renames) {
    const there = lstat(path.join(root, r.to));
    if (there && !sameFile(there, lstat(path.join(root, r.folder)))) throw new Error(`"${r.to}" appeared while you were deciding. Nothing was renamed.`);
  }
  const files = changes.map((c) => ({ ...c, at: path.join(root, c.file), mode: fs.statSync(path.join(root, c.file)).mode & 0o7777 }));
  const dir = recordsDir(root);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = Number(recordsIn(dir).at(-1)?.match(/\d+/)[0] ?? 0) + 1;
  const record = path.join(dir, `undo-${String(next).padStart(6, '0')}.json`);
  writeWhole(record, JSON.stringify({
    version: 1,
    root,
    renames: renames.map(({ folder, to }) => ({ from: folder, to, ino: lstat(path.join(root, folder)).ino })),
    files: files.map((f) => ({ path: f.file, mode: f.mode, before: f.before.toString('base64'), after: sha(f.after) })),
  }), 0o600);

  const undoSteps = [];
  try {
    for (const f of files) {
      writeWhole(f.at, f.after, f.mode);
      undoSteps.push(() => writeWhole(f.at, f.before, f.mode));
    }
    for (const r of renames) {
      const [from, to] = [path.join(root, r.folder), path.join(root, r.to)];
      if (from === to) continue;
      fs.renameSync(from, to);
      undoSteps.push(() => fs.renameSync(to, from));
    }
  } catch (error) {
    try {
      for (const step of undoSteps.reverse()) step();
    } catch (e) {
      throw new Error(`${error.message}. Putting things back also failed: ${e.message}. Run "triggerfix undo" once that is fixed. The originals are saved in ${record}`);
    }
    fs.rmSync(record);
    throw new Error(`${error.message}. Everything was put back.`);
  }
  return record;
}

// Puts back the most recent rename. Also repairs one that was cut off half way.
export function undo(folder) {
  const root = fs.realpathSync(folder);
  const dir = recordsDir(root);
  const last = recordsIn(dir).at(-1);
  if (!last) throw new Error('nothing to undo in this folder');
  const record = path.join(dir, last);
  const { version, root: recorded, renames, files } = JSON.parse(fs.readFileSync(record, 'utf8'));
  if (version !== 1 || recorded !== root) throw new Error(`${record} does not belong to this folder`);
  const moved = [];
  for (const r of renames) {
    if (r.from === r.to) continue;
    const from = lstat(path.join(root, r.from));
    const to = lstat(path.join(root, r.to));
    if (to && (!from || sameFile(from, to) || to.ino === r.ino)) {
      if (to.isSymbolicLink()) throw new Error(`"${r.to}" is now a link. Nothing was changed.`);
      if (from && !sameFile(from, to)) throw new Error(`"${r.from}" exists again, so "${r.to}" cannot take its name back. Nothing was changed.`);
      moved.push(r);
    } else if (!from) throw new Error(`"${r.to}" is gone, so it cannot be put back. Nothing was changed.`);
  }
  const restore = files.map((f) => {
    const [top, ...rest] = f.path.split(path.sep);
    const now = path.join(root, moved.find((r) => r.from === top)?.to ?? top, ...rest);
    if (real(now) !== now || !lstat(now).isFile()) throw new Error(`${path.relative(root, now)} is missing or is now a link. Nothing was changed.`);
    const before = Buffer.from(f.before, 'base64');
    const current = fs.readFileSync(now);
    if (sha(current) !== f.after && !current.equals(before)) throw new Error(`${path.relative(root, now)} was edited after the rename. Undo would lose that edit, so nothing was changed.`);
    return { now, before, mode: f.mode, changed: !current.equals(before) };
  });
  for (const { now, before, mode, changed } of restore) if (changed) writeWhole(now, before, mode);
  for (const r of moved.reverse()) fs.renameSync(path.join(root, r.to), path.join(root, r.from));
  fs.rmSync(record);
  return { renames, files: files.map((f) => f.path) };
}
