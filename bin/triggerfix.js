#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { scan } from '../src/scan.js';
import { choose, plan, apply, undo } from '../src/rename.js';

const HELP = `triggerfix: find agent skills whose name alone doesn't say what they do

  triggerfix [folder]            check the names (changes nothing)
  triggerfix [folder] --apply    show the renames, ask, then make them
  triggerfix undo [folder]       put the last rename back

The folder defaults to ~/.agents/skills, where Codex keeps your own skills.

  --only a,b           with --apply: rename only these skills
  --name old=new       with --apply: choose the new name yourself (repeatable)
  --include-managed    with --apply: also rename git- or plugin-managed skills
  --yes                with --apply: do not ask first
  --json               print the check as JSON
  --version, --help`;

const COLOUR = process.env.FORCE_COLOR || (process.stdout.isTTY && !process.env.NO_COLOR);
const CODE = { bold: 1, red: 31, green: 32, yellow: 33, magenta: 35, cyan: 36 };
const paint = (style, s) => (COLOUR ? `\u001b[${CODE[style]}m${s}\u001b[0m` : s);
// Skill files can come from anyone. Without this, one could smuggle terminal control codes into the output.
const safe = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '\uFFFD').replace(/\s+/g, ' ');
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const LABEL = { vague: ['red', 'VAGUE'], unclear: ['yellow', 'UNCLEAR'], broken: ['magenta', 'BROKEN'], unknown: ['cyan', 'NOT SURE'], clear: ['green', 'CLEAR'] };

function fail(message, code = 1) {
  console.error(`triggerfix: ${safe(message)}`);
  process.exit(code);
}

function report({ skills }, folder) {
  console.log(`${paint('bold', `${skills.length} skill${skills.length === 1 ? '' : 's'}`)} in ${safe(folder)}\n`);
  if (!skills.length) return console.log('No folder here has a SKILL.md directly inside it.');
  for (const level of Object.keys(LABEL)) {
    const group = skills.filter((s) => s.level === level);
    if (!group.length) continue;
    const [colour, label] = LABEL[level];
    if (level === 'clear') {
      console.log(`${paint(colour, label)}  ${group.map((s) => safe(s.name)).join(', ')}\n`);
      continue;
    }
    for (const s of group) {
      console.log(`${paint(colour, label)}  ${paint('bold', safe(s.name ?? s.folder))}`);
      console.log(`  why   ${safe(s.reason)}`);
      if (s.description && level !== 'broken') console.log(`  does  ${short(safe(s.description), 88)}`);
      if (s.suggestion) console.log(`  try   ${paint('green', s.suggestion)}`);
      else if (level === 'vague' || level === 'unclear') console.log(`  try   no safe guess: pick one with --name ${safe(s.folder)}=<new-name>`);
      if (s.blocked) console.log(`  note  ${safe(s.blocked)}`);
      console.log();
    }
  }
  if (!skills.some((s) => s.level === 'vague' || s.level === 'unclear')) return;
  console.log(`Nothing was changed. Suggestions are drafts built from each description, so read them first.
To rename:      triggerfix <folder> --apply
To not rename:  Codex CLI 0.176.0 and later leaves descriptions out of the model's first skill list.
                Set omit_skill_descriptions = false under [features] in ~/.codex/config.toml
                and restart Codex to bring them back. They then share the list's budget,
                up to 2% of the model's context window by default.`);
}

function showPlan(p, skipped) {
  for (const r of p.renames) console.log(`${paint('red', safe(r.folder))} → ${paint('green', r.to)}`);
  for (const c of p.changes) {
    console.log(`\n  ${safe(c.file)}`);
    for (const l of c.lines) {
      console.log(paint('red', `  ${String(l.line).padStart(4)} - ${safe(l.before)}`));
      console.log(paint('green', `  ${String(l.line).padStart(4)} + ${safe(l.after)}`));
    }
  }
  if (p.manual.length) {
    console.log('\nThese also mention an old name. They may just be ordinary words, so they stay as they are:');
    for (const m of p.manual.slice(0, 20)) console.log(`  ${safe(m.file)}:${m.line}  ${short(safe(m.text), 80)}`);
    if (p.manual.length > 20) console.log(`  and ${p.manual.length - 20} more`);
  }
  if (p.unchecked.length) {
    console.log('\nNot checked for mentions:');
    for (const f of p.unchecked) console.log(`  ${safe(f)}`);
  }
  if (skipped.length) {
    console.log('\nSkipped:');
    for (const s of skipped) console.log(`  ${safe(s.folder)}: ${safe(s.why)}`);
  }
}

// Safe to paste into a shell whatever the folder is called.
const quoted = (s) => (/^[\w@%+:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        apply: { type: 'boolean' }, only: { type: 'string' }, name: { type: 'string', multiple: true },
        'include-managed': { type: 'boolean' }, yes: { type: 'boolean' }, json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
      },
    });
  } catch (e) {
    fail(`${e.message.split('. ')[0]}. Run triggerfix --help.`, 2);
  }
  const { values: o, positionals: pos } = args;
  if (o.help) return console.log(HELP);
  if (o.version) return console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version);
  const undoing = pos[0] === 'undo';
  if (undoing) pos.shift();
  if (pos.length > 1) fail('give one folder. Run triggerfix --help.', 2);
  if (!o.apply && (o.only || o.name || o['include-managed'] || o.yes)) fail('--only, --name, --include-managed and --yes need --apply', 2);
  if (o.json && (o.apply || undoing)) fail('--json only works with the check', 2);
  if (undoing && o.apply) fail('undo and --apply cannot be used together', 2);
  const folder = pos[0] ?? path.join(os.homedir(), '.agents', 'skills');
  if (!fs.existsSync(folder)) fail(`no folder at ${folder}`, 2);

  if (undoing) {
    const done = undo(folder);
    for (const r of done.renames) console.log(`${safe(r.to)} → ${paint('green', safe(r.from))}`);
    return console.log(`Put back ${done.files.length} file${done.files.length === 1 ? '' : 's'}, byte for byte.`);
  }

  const result = scan(folder);
  if (o.json) return console.log(JSON.stringify(result, null, 2));
  if (!o.apply) return report(result, folder);

  const wanted = new Map();
  for (const pair of o.name ?? []) {
    const i = pair.indexOf('=');
    if (i < 1) fail(`--name needs old=new, got "${pair}"`, 2);
    wanted.set(pair.slice(0, i), pair.slice(i + 1));
  }
  const only = o.only?.split(',').map((s) => s.trim()).filter(Boolean);
  for (const f of only ?? []) if (!result.skills.some((s) => s.folder === f)) fail(`no skill folder named "${f}"`, 2);
  // Naming skills yourself means those and no others, unless --only adds more.
  if (only || !wanted.size) {
    for (const s of result.skills) if (s.suggestion && !wanted.has(s.folder) && (!only || only.includes(s.folder))) wanted.set(s.folder, s.suggestion);
  }
  const options = { includeManaged: o['include-managed'] };
  const { renames, skipped } = choose(result, wanted, options);
  for (const f of only ?? []) if (!wanted.has(f)) skipped.push({ folder: f, why: `no suggestion for it: use --name ${f}=<new-name>` });
  const p = plan(result, renames, options);
  showPlan(p, skipped);
  if (!renames.length) return console.log('\nNothing to rename.');
  if (!o.yes) {
    if (!process.stdin.isTTY) fail('this needs a yes from you: run it in a terminal, or add --yes');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`\nRename ${renames.length} skill${renames.length === 1 ? '' : 's'}? [y/N] `);
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) return console.log('Nothing was changed.');
  }
  apply(p);
  console.log(`\nRenamed ${renames.length}. To put it back: triggerfix undo ${/[\p{Cc}\p{Cf}]/u.test(folder) ? '<the same folder>' : quoted(folder)}`);
  console.log('Not checked: references outside this folder, such as AGENTS.md, scripts, or a\n[[skills.config]] entry in ~/.codex/config.toml that turns one of these skills off by name or path.');
}

main().catch((e) => fail(e.message));
