import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { judge, suggest } from './judge.js';

const MAX_SKILL = 1024 * 1024;
const FRONT = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

// Returns { data, range } or { error }. `range` is where the name's value sits in the file text.
export function readFront(buffer) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    return { error: 'SKILL.md is not valid UTF-8' };
  }
  const m = text.match(FRONT);
  if (!m) return { error: 'SKILL.md has no frontmatter block' };
  try {
    const doc = parseDocument(m[2]);
    if (doc.errors.length) return { error: `invalid YAML: ${doc.errors[0].message.split('\n')[0]}` };
    const data = doc.toJS();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'frontmatter is not a set of fields' };
    const range = doc.get('name', true)?.range;
    return { text, data, range: range && [range[0] + m[1].length, range[1] + m[1].length] };
  } catch (e) {
    return { error: `invalid YAML: ${e.message.split('\n')[0]}` };
  }
}

const lstat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

// Something else owns this folder, so a rename could be undone or duplicated by its next update.
export function managedBy(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (lstat(path.join(d, '.codex-plugin')) || lstat(path.join(d, '.claude-plugin'))) return 'plugin';
    if (path.basename(d) === '.system') return 'Codex (bundled skill)';
    if (lstat(path.join(d, '.git'))) return 'git';
    if (d === path.dirname(d)) return null;
  }
}

function explicitOnly(dir) {
  try {
    const doc = parseDocument(fs.readFileSync(path.join(dir, 'agents', 'openai.yaml'), 'utf8'));
    return doc.toJS()?.policy?.allow_implicit_invocation === false;
  } catch {
    return false; // absent or unreadable: Codex's default is implicit invocation on
  }
}

function readSkill(root, entry) {
  const dir = path.join(root, entry);
  const file = path.join(dir, 'SKILL.md');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  const skill = { folder: entry, name: null, description: null, suggestion: null, blocked: null };
  if (lstat(dir).isSymbolicLink() || lstat(file).isSymbolicLink()) skill.blocked = 'symlink: rename it where it really lives';
  else {
    const owner = managedBy(dir);
    if (owner) Object.assign(skill, { managed: owner, blocked: `managed by ${owner}: renaming can break updates` });
  }
  const front = stat.size > MAX_SKILL ? { error: 'SKILL.md is over 1 MB' } : readFront(fs.readFileSync(file));
  if (front.error) return { ...skill, level: 'broken', reason: front.error };
  const { name, description } = front.data;
  skill.name = typeof name === 'string' && name.trim() ? name.trim() : null;
  skill.description = typeof description === 'string' && description.trim() ? description.trim() : null;
  if (!skill.name) return { ...skill, level: 'broken', reason: 'frontmatter has no name' };
  if (explicitOnly(dir)) return { ...skill, level: 'clear', reason: 'only runs when you ask for it by name, so Codex never has to guess' };
  Object.assign(skill, judge(skill.name, skill.description));
  if (skill.level === 'vague' || skill.level === 'unclear') skill.suggestion = suggest(skill.name, skill.description);
  return skill;
}

export function scan(folder) {
  const root = fs.realpathSync.native(folder); // native: the spelling on disk, whatever case was typed
  if (!fs.statSync(root).isDirectory()) throw new Error(`${folder} is not a folder`);
  if (lstat(path.join(root, 'SKILL.md'))) throw new Error(`${folder} is a single skill. Give the folder that contains it.`);
  const skills = [];
  for (const entry of fs.readdirSync(root).sort()) {
    try {
      const skill = readSkill(root, entry);
      if (skill) skills.push(skill);
    } catch (error) {
      // One unreadable folder or looping link must not hide the rest.
      if (error.code === 'ENOTDIR') continue;
      skills.push({ folder: entry, name: null, description: null, suggestion: null, blocked: null, level: 'broken', reason: `cannot be read (${error.code ?? error.message})` });
    }
  }
  return { root, skills };
}
