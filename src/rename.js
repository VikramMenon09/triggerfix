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
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
// True when no part of this path is a link. Keeps the spelling it was given, so "bb" still matches a folder shown as "Bb".
const unlinked = (p) => { try { return fs.realpathSync(p) === p; } catch { return false; } };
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
  // Checks the end of the chain and its first step, which may be another link inside the skill.
  const pointsIn = (file) => {
    const next = path.resolve(path.dirname(file), fs.readlinkSync(file));
    const target = real(file);
    if (target && within(target, dir)) return true;
    try { return within(next, dir) && Boolean(lstat(next)); } catch { return false; } // a loop, or a path through a file
  };
  // A relative link that never steps out of its own skill moves with it.
  const staysHome = (file) => {
    const text = fs.readlinkSync(file);
    let at = path.dirname(file);
    return within(file, dir) && !path.isAbsolute(text) && text.split(path.sep).every((part) => within((at = path.join(at, part)), dir));
  };
  for (const file of links) if (pointsIn(file) && !staysHome(file)) return path.relative(root, file);
  for (const base of new Set([os.homedir(), path.dirname(path.dirname(root))])) {
    for (const agent of ['.claude', '.codex', '.agents', '.cursor']) {
      const other = path.join(base, agent, 'skills');
      let entries = [];
      try { entries = fs.readdirSync(other); } catch { /* missing or not readable, so that agent has no working links here */ }
      for (const entry of entries) {
        const file = path.join(other, entry);
        if (lstat(file)?.isSymbolicLink() && pointsIn(file)) return file;
      }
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

// An accented letter or a byte that is not UTF-8 next to a match means it is part of a longer word.
const wordByte = (bytes, end) => {
  if (!/[\x80-\xff]/.test(end ? bytes.at(-1) ?? '' : bytes[0] ?? '')) return false;
  const chars = [...Buffer.from(bytes, 'latin1').toString('utf8')];
  return /[\p{L}\p{M}\p{N}\uFFFD]/u.test(end ? chars.at(-1) : chars[0]);
};

// Text is matched as latin1, one character per byte, so every byte that is not a name stays untouched.
function findReferences(root, renames, skills, includeManaged) {
  const edits = [];
  const manual = [];
  const unchecked = [];
  const buffers = new Map();
  const latin1 = (s) => Buffer.from(s).toString('latin1');
  const known = [...new Set([...fs.readdirSync(root), ...skills.map((s) => s.name).filter(Boolean)])].map(latin1);
  const owners = new Map();
  const ownerOf = (dir) => {
    if (!owners.has(dir)) owners.set(dir, managedBy(dir));
    return owners.get(dir);
  };
  const names = renames.flatMap((r) => [...new Set([r.folder, r.name])].map((old) => {
    const bytes = latin1(old);
    const pattern = new RegExp(`(?<![A-Za-z0-9_-])${bytes.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`, 'g');
    return { r, old, length: bytes.length, longer: known.filter((k) => k !== bytes && k.startsWith(bytes)), pattern, assigned: new RegExp(`(?<![A-Za-z0-9_-])${bytes.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`), unique: skills.filter((s) => s.name === old).length === 1 };
  }));
  for (const found of walk(root)) {
    if (found.link) continue;
    // "skill.md" and "SKILL.md" are one file on most Macs, and must not be edited twice.
    const usual = path.join(path.dirname(found.file), 'SKILL.md');
    const file = sameFile(lstat(found.file), lstat(usual)) ? usual : found.file;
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
    if (buffer.includes(0)) {
      if (/^(\xff\xfe|\xfe\xff)/.test(buffer.toString('latin1', 0, 2))) unchecked.push(`${path.relative(root, file)} (UTF-16)`);
      continue;
    }
    const owner = ownerOf(path.dirname(file));
    const owned = owner && !(includeManaged && !owner.startsWith('Codex'));
    const markdown = /\.(md|mdx)$/i.test(file);
    const invokes = markdown || /openai\.ya?ml$/.test(file);
    const text = buffer.toString('latin1');
    let fence = null;
    let at = 0;
    text.split('\n').forEach((line, index) => {
      const start = at;
      at += line.length + 1;
      // A block can open on a list line, but only a bare line closes it. ```code``` on one line is neither.
      const tick = markdown && line.match(fence ? /^\s*(?:>\s*)*(`{3,}(?!.*`)|~{3,})\s*(\S*)/ : /^\s*(?:(?:>|[-*+]|\d+[.)])\s*)*(`{3,}(?!.*`)|~{3,})\s*(\S*)/);
      if (tick && !fence) fence = { mark: tick[1], info: tick[2] };
      else if (tick && !tick[2] && tick[1].startsWith(fence.mark)) fence = null;
      for (const { r, old, length, longer, pattern, assigned, unique } of names) {
        for (const m of line.matchAll(pattern)) {
          if (longer.some((k) => line.startsWith(k, m.index) && !/^[A-Za-z0-9_-]/.test(line.slice(m.index + k.length)))) continue; // that is another skill's name
          const partOfWord = wordByte(line.slice(0, m.index), true) || wordByte(line.slice(m.index + length), false);
          const prefix = line.slice(0, m.index).match(/[^\s"'`()<>[\]]*$/)[0];
          const isPath = old === r.folder && !/^\.\w/.test(line.slice(m.index + length)) && leadsToRoot(prefix, file, root);
          // "$release" can be a shell variable: not in a labelled block, not as a path, not where the file assigns it.
          const isInvoke = old === r.name && unique && invokes && !fence?.info && prefix === '$' && line[m.index + length] !== '/' && !assigned.test(text);
          const place = { file, line: index + 1, text: Buffer.from(line, 'latin1').toString('utf8').trim() };
          if (!owned && !partOfWord && (isPath || isInvoke)) {
            edits.push({ ...place, start: start + m.index, end: start + m.index + length, to: r.to });
            buffers.set(file, buffer);
          } else if (!(path.basename(file) === 'SKILL.md' && /^name:/.test(line))) manual.push(place);
        }
      }
    });
  }
  return { edits, manual, unchecked, buffers };
}

// Works out every change without touching the disk.
export function plan({ root, skills }, renames, { includeManaged = false } = {}) {
  // Each file is read once: positions found in one version must not be applied to another.
  const { edits, manual, unchecked, buffers } = findReferences(root, renames, skills, includeManaged);
  const byFile = new Map();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const r of renames) {
    const file = path.join(root, r.folder, 'SKILL.md');
    if (!buffers.has(file)) buffers.set(file, fs.readFileSync(file));
    const at = withName(buffers.get(file), r.to);
    if (!at) throw new Error(`${path.relative(root, file)} changed while it was being read. Nothing was renamed.`);
    byFile.set(file, [...(byFile.get(file) ?? []).filter((e) => e.end <= at.start || e.start >= at.end), { ...at, to: r.to }]);
  }
  const changes = [...byFile].map(([file, list]) => {
    const before = buffers.get(file);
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
  const set = process.env.XDG_STATE_HOME;
  const state = set && path.isAbsolute(set) ? set : path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'triggerfix', sha(root).slice(0, 24));
}
const recordsIn = (dir) => (lstat(dir) ? fs.readdirSync(dir).filter((f) => /^undo-\d{6}\.json$/.test(f)).sort() : []);

// One run at a time per skills folder, or two runs could overwrite each other's files and undo record.
function locked(root, work) {
  const dir = recordsDir(root);
  const lock = path.join(dir, 'lock');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`another triggerfix run is working on this folder, so nothing was changed. If none is, one was cut off: delete ${lock} and try again.`);
  }
  try {
    return work(dir);
  } finally {
    fs.rmdirSync(lock);
  }
}

// Replaces a file only if it still holds what we last saw.
function swap(file, expected, data, mode) {
  if (!fs.readFileSync(file).equals(expected)) throw new Error(`${file} was edited during the run`);
  writeWhole(file, data, mode);
}

export const apply = (p) => locked(p.root, (dir) => applyIn(dir, p));

function applyIn(dir, { root, renames, changes }) {
  for (const c of changes) {
    const file = path.join(root, c.file);
    if (!unlinked(file) || !fs.readFileSync(file).equals(c.before)) throw new Error(`${c.file} changed while you were deciding. Nothing was renamed.`);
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
      swap(f.at, f.before, f.after, f.mode);
      undoSteps.push(() => swap(f.at, f.after, f.before, f.mode));
    }
    for (const r of renames) {
      const [from, to] = [path.join(root, r.folder), path.join(root, r.to)];
      if (from === to) continue;
      fs.renameSync(from, to);
      undoSteps.push(() => fs.renameSync(to, from));
    }
  } catch (error) {
    // Every step gets its turn, so one file that cannot be put back does not strand the others.
    const stuck = undoSteps.reverse().flatMap((step) => { try { step(); return []; } catch (e) { return [e.message]; } });
    if (stuck.length) {
      throw new Error(`${error.message}. Putting things back also failed: ${stuck.join('; ')}. Run "triggerfix undo" once that is fixed. The originals are saved in ${record}`);
    }
    fs.rmSync(record);
    throw new Error(`${error.message}. Everything was put back.`);
  }
  return record;
}

// Puts back the most recent rename. Also repairs one that was cut off half way.
export function undo(folder) {
  const root = fs.realpathSync.native(folder);
  return locked(root, (dir) => undoIn(dir, root));
}

function undoIn(dir, root) {
  const last = recordsIn(dir).at(-1);
  if (!last) throw new Error('nothing to undo in this folder');
  const record = path.join(dir, last);
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(record, 'utf8'));
  } catch {
    throw new Error(`the undo record ${record} is damaged. Nothing was changed.`);
  }
  const { version, root: recorded, renames, files } = saved;
  if (version !== 1 || recorded !== root) throw new Error(`${record} does not belong to this folder`);
  const inside = (p) => path.join(root, p) !== root && within(path.join(root, p), root);
  if (!renames.every((r) => [r.from, r.to].every((n) => inside(n) && path.basename(n) === n)) || !files.every((f) => inside(f.path))) throw new Error(`${record} names files outside this folder. Nothing was changed.`);
  const moved = [];
  for (const r of renames) {
    if (r.from === r.to) continue;
    const from = lstat(path.join(root, r.from));
    const to = lstat(path.join(root, r.to));
    if (to) {
      if (to.isSymbolicLink()) throw new Error(`"${r.to}" is now a link. Nothing was changed.`);
      if (from && !sameFile(from, to)) throw new Error(`"${r.from}" exists again, so "${r.to}" cannot take its name back. Nothing was changed.`);
      moved.push(r);
    } else if (!from) throw new Error(`"${r.to}" is gone, so it cannot be put back. Nothing was changed.`);
  }
  const restore = files.map((f) => {
    const [top, ...rest] = f.path.split(path.sep);
    const now = path.join(root, moved.find((r) => r.from === top)?.to ?? top, ...rest);
    if (!unlinked(now) || !lstat(now).isFile()) throw new Error(`${path.relative(root, now)} is missing or is now a link. Nothing was changed.`);
    const before = Buffer.from(f.before, 'base64');
    const current = fs.readFileSync(now);
    if (sha(current) !== f.after && !current.equals(before)) throw new Error(`${path.relative(root, now)} was edited after the rename. Undo would lose that edit, so nothing was changed.`);
    return { now, before, current, mode: f.mode };
  });
  try {
    for (const { now, before, current, mode } of restore) if (!current.equals(before)) swap(now, current, before, mode);
    for (const r of moved.reverse()) fs.renameSync(path.join(root, r.to), path.join(root, r.from));
  } catch (error) {
    throw new Error(`${error.message}. The undo may be only partly done. Fix that, then run it again.`);
  }
  fs.rmSync(record);
  return { renames, files: files.map((f) => f.path) };
}
