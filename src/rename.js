import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFront } from './scan.js';
import { NAME_RE, MAX_NAME } from './judge.js';

const UNDO_DIR = '.triggerfix';
const MAX_TEXT = 1024 * 1024;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const lstat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const sameFile = (a, b) => a && b && a.ino === b.ino && a.dev === b.dev;

function* textFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', UNDO_DIR].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* textFiles(p);
    else if (e.isFile() && fs.statSync(p).size <= MAX_TEXT) {
      const buffer = fs.readFileSync(p);
      if (!buffer.includes(0)) yield [p, buffer];
    }
  }
}

// Decides which renames can go ahead. wanted: Map(folder -> new name).
export function choose({ root, skills }, wanted, { includeManaged = false } = {}) {
  const renames = [];
  const skipped = [];
  const targets = new Map();
  for (const to of wanted.values()) targets.set(to.toLowerCase(), (targets.get(to.toLowerCase()) ?? 0) + 1);
  for (const [folder, to] of wanted) {
    const skill = skills.find((s) => s.folder === folder);
    const skip = (why) => skipped.push({ folder, to, why });
    if (!skill) skip('no such skill');
    else if (skill.level === 'broken') skip(skill.reason);
    else if (!NAME_RE.test(to) || to.length > MAX_NAME) skip(`"${to}" is not a valid skill name (lowercase letters, digits, single hyphens, ${MAX_NAME} at most)`);
    else if (skill.blocked && !(skill.managed && includeManaged)) skip(skill.blocked);
    else if (to === folder && to === skill.name) skip('already has that name');
    else if (targets.get(to.toLowerCase()) > 1) skip(`another skill would also become "${to}"`);
    else if (skills.some((s) => s !== skill && [s.folder, s.name].some((n) => n?.toLowerCase() === to.toLowerCase()))) skip(`a skill named "${to}" already exists`);
    else {
      const there = lstat(path.join(root, to));
      if (there && !sameFile(there, lstat(path.join(root, folder)))) skip(`"${to}" already exists in this folder`);
      else renames.push({ folder, name: skill.name, to });
    }
  }
  return { renames, skipped };
}

// Names are plain ASCII, so matching on latin1 text keeps every other byte in the file untouched.
function findReferences(root, renames, skills, includeManaged) {
  const edits = [];
  const manual = [];
  for (const [file, buffer] of textFiles(root)) {
    const text = buffer.toString('latin1');
    const markdown = /\.(md|mdx)$/i.test(file);
    const invokes = markdown || /openai\.ya?ml$/.test(file);
    const folder = path.relative(root, file).split(path.sep)[0];
    const owned = !includeManaged && skills.some((s) => s.folder === folder && s.managed);
    let fence = null;
    let at = 0;
    text.split('\n').forEach((line, index) => {
      const start = at;
      at += line.length + 1;
      const tick = markdown && line.match(/^\s*(```+|~~~+)\s*([\w-]*)/);
      if (tick) fence = fence === null ? tick[2] : null;
      for (const r of renames) {
        for (const old of new Set([r.folder, r.name])) {
          const esc = old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          for (const m of line.matchAll(new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`, 'g'))) {
            const before = line.slice(0, m.index);
            const after = line.slice(m.index + old.length);
            const word = (before.match(/[^\s"'`()<>]*$/) ?? [''])[0];
            const up = word.match(/^(?:\.\/)?((?:\.\.\/)+)$/);
            const endsPath = !/^\.\w/.test(after);
            const isPath = old === r.folder && endsPath && !word.includes('://')
              && (up ? path.resolve(path.dirname(file), up[1]) === root : /(^|\/)skills\/$/.test(word));
            // In a shell block "$release" is a variable, so only prose and unlabelled blocks count.
            const isInvoke = old === r.name && skills.filter((s) => s.name === old).length === 1 && invokes && !fence && word === '$';
            const place = { file, line: index + 1, text: line.trim() };
            if (!owned && (isPath || isInvoke)) edits.push({ ...place, start: start + m.index, end: start + m.index + old.length, to: r.to });
            else if (!(path.basename(file) === 'SKILL.md' && /^name:/.test(line))) manual.push({ ...place, name: old });
          }
        }
      }
    });
  }
  return { edits, manual };
}

// Works out every change without touching the disk.
export function plan({ root, skills }, renames, { includeManaged = false } = {}) {
  const { edits, manual } = findReferences(root, renames, skills, includeManaged);
  const files = new Map();
  const load = (file) => {
    if (!files.has(file)) files.set(file, { before: fs.readFileSync(file), edits: [] });
    return files.get(file);
  };
  for (const e of edits) load(e.file).edits.push(e);
  const changes = [];
  const names = new Map();
  for (const r of renames) {
    const file = path.join(root, r.folder, 'SKILL.md');
    const front = readFront(load(file).before);
    if (front.error || !front.range) throw new Error(`${r.folder}: cannot find the name field to change`);
    // The range counts characters, the edit counts bytes.
    const [start, end] = front.range.map((n) => Buffer.byteLength(front.text.slice(0, n)));
    const line = front.text.slice(0, front.range[0]).split('\n').length;
    load(file).edits.push({ file, line, start, end, to: r.to, frontmatter: true });
    names.set(file, { front, to: r.to });
  }
  for (const [file, f] of files) {
    let text = f.before.toString('latin1');
    const inName = f.edits.find((e) => e.frontmatter);
    const list = f.edits.filter((e) => e === inName || !inName || e.end <= inName.start || e.start >= inName.end);
    for (const e of list.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.to + text.slice(e.end);
    const after = Buffer.from(text, 'latin1');
    if (names.has(file)) {
      const { front, to } = names.get(file);
      const now = readFront(after);
      if (now.error || now.data.name !== to || !isDeepStrictEqual({ ...now.data, name: '' }, { ...front.data, name: '' })) {
        throw new Error(`${path.relative(root, file)}: changing the name would damage the frontmatter, so nothing was changed`);
      }
    }
    const oldLines = f.before.toString('utf8').split('\n');
    const newLines = after.toString('utf8').split('\n');
    const lines = [...new Set(list.map((e) => e.line))].sort((a, b) => a - b)
      .map((n) => ({ line: n, before: oldLines[n - 1], after: newLines[n - 1] }));
    changes.push({ file: path.relative(root, file), before: f.before, after, lines });
  }
  return { root, renames, changes, manual: manual.map((m) => ({ ...m, file: path.relative(root, m.file) })) };
}

export function apply({ root, renames, changes }) {
  for (const c of changes) {
    if (!fs.readFileSync(path.join(root, c.file)).equals(c.before)) throw new Error(`${c.file} changed while you were deciding. Nothing was renamed.`);
  }
  const dir = path.join(root, UNDO_DIR);
  if (lstat(dir)?.isSymbolicLink()) throw new Error(`${dir} is a symlink. Nothing was renamed.`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const record = path.join(dir, `undo-${String(Date.now()).padStart(15, '0')}.json`);
  fs.writeFileSync(record, JSON.stringify({
    version: 1,
    renames: renames.map(({ folder, to }) => ({ from: folder, to })),
    files: changes.map((c) => ({ path: c.file, before: c.before.toString('base64'), after: sha(c.after) })),
  }, null, 1), { mode: 0o600, flag: 'wx' });
  try {
    for (const c of changes) fs.writeFileSync(path.join(root, c.file), c.after);
    for (const r of renames) if (r.folder !== r.to) fs.renameSync(path.join(root, r.folder), path.join(root, r.to));
  } catch (error) {
    try {
      undo(root);
    } catch (e) {
      throw new Error(`${error.message}. Putting things back also failed: ${e.message}. The originals are saved in ${record}`);
    }
    throw new Error(`${error.message}. Everything was put back.`);
  }
  return record;
}

const inside = (p) => typeof p === 'string' && p !== '' && !path.isAbsolute(p) && !p.split(/[\\/]/).some((x) => x === '..' || x === '.' || x === '');
const single = (p) => inside(p) && !/[\\/]/.test(p);

// Puts back the most recent rename. Also finishes the job if a rename was cut off half way.
export function undo(folder) {
  const root = fs.realpathSync(folder);
  const dir = path.join(root, UNDO_DIR);
  const last = lstat(dir)?.isDirectory() && fs.readdirSync(dir).filter((f) => /^undo-\d+\.json$/.test(f)).sort().at(-1);
  if (!last) throw new Error('nothing to undo in this folder');
  const record = path.join(dir, last);
  const { version, renames, files } = JSON.parse(fs.readFileSync(record, 'utf8'));
  // The record sits in a folder that may have come from someone else, so its paths are not trusted.
  if (version !== 1 || !renames.every((r) => single(r.from) && single(r.to)) || !files.every((f) => inside(f.path))) {
    throw new Error(`${record} is not a valid undo record`);
  }
  const moved = [];
  for (const r of renames) {
    if (r.from === r.to) continue;
    const from = lstat(path.join(root, r.from));
    const to = lstat(path.join(root, r.to));
    if (to && (!from || sameFile(from, to)) && !to.isSymbolicLink()) moved.push(r);
    else if (!from) throw new Error(`"${r.to}" is gone, so it cannot be put back. Nothing was changed.`);
    else if (to) throw new Error(`"${r.from}" exists again, so "${r.to}" cannot take its name back. Nothing was changed.`);
  }
  const restore = files.map((f) => {
    const [top, ...rest] = f.path.split('/');
    const now = path.join(root, moved.find((r) => r.from === top)?.to ?? top, ...rest);
    const before = Buffer.from(f.before, 'base64');
    if (!lstat(now)?.isFile() || fs.realpathSync(path.dirname(now)) !== path.dirname(now)) throw new Error(`${f.path} is missing or is a link. Nothing was changed.`);
    const current = fs.readFileSync(now);
    if (sha(current) !== f.after && !current.equals(before)) throw new Error(`${path.relative(root, now)} was edited after the rename. Undo would lose that edit, so nothing was changed.`);
    return { now, before, changed: !current.equals(before) };
  });
  for (const { now, before, changed } of restore) if (changed) fs.writeFileSync(now, before);
  for (const r of moved.reverse()) fs.renameSync(path.join(root, r.to), path.join(root, r.from));
  fs.unlinkSync(record);
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
  return { renames, files: files.map((f) => f.path) };
}
