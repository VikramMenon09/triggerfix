# Triggerfix

Find agent skills whose name alone doesn't say what they do, and rename them safely.

Codex CLI 0.176.0 stopped putting skill descriptions in the model's first skill list. By default it now sees
[only names and locations](https://developers.openai.com/codex/skills). A skill called `falcon` that deploys your
payments service looks like this to the model:

```
- falcon: (file: r1/falcon/SKILL.md)
```

OpenAI's advice is to mention the skill yourself or "give it a name that describes the task". Triggerfix finds the
skills that need that, suggests names, and does the renaming. This is one of the four it flags in the examples:

```
$ triggerfix examples/skills

VAGUE  falcon
  why   none of its words appear in the description
  does  Deploy the payments service to staging and run its smoke tests.
  try   deploy-payments-service
```

## Do you need it?

Maybe not. You can bring descriptions back with one setting in `~/.codex/config.toml`, then restart Codex:

```toml
[features]
omit_skill_descriptions = false
```

Descriptions then share the skill list's budget, which is up to 2% of the model's context window by default. If the list
goes over, Codex shortens descriptions first and then leaves some skills out. Renaming makes more sense if you have a
lot of skills, or if you share them with people whose settings you don't control.

## Setup

### 1. Requirements

Node 20 or later, npm and git. Tested on macOS only.

```bash
node --version
```

### 2. Install

It isn't on npm, so install it from a copy of this repository. `npm link` makes the `triggerfix` command available
everywhere.

```bash
git clone https://github.com/VikramMenon09/triggerfix
cd triggerfix
npm install
npm link
```

### 3. First check

Point it at your skills folder. This step only reads.

```bash
triggerfix ~/.agents/skills
```

### 4. Apply

Shows every line it will change, then asks before renaming anything.

```bash
triggerfix ~/.agents/skills --apply
```

Add `--only pdf` to rename some of the skills, or `--name falcon=deploy-payments` to choose a name yourself.

### 5. Undo

Puts the last rename back, byte for byte.

```bash
triggerfix undo ~/.agents/skills
```

### Run it from your agent

Optional. This skill lets your agent run the check and ask you before it renames anything. Run this from the
`triggerfix` folder:

```bash
cp -R skills/rename-vague-skills ~/.agents/skills/
```

## Options and results

`--json` prints the check for scripts and agents. `--yes` skips the question.

| Result | Meaning |
|---|---|
| `VAGUE` | The name gives nothing away, or only an action with no subject |
| `UNCLEAR` | It names a topic but not an action, or its words don't match the description |
| `CLEAR` | It names an action and a subject, or the skill only runs when you ask for it |
| `NOT SURE` | There's no description, or it isn't in English and the name has no action word |
| `BROKEN` | The frontmatter can't be read, so fix that first |

## What a rename changes

- The folder and the `name` field, together.
- Clear references inside the same skills folder: `../falcon/`, `~/.agents/skills/falcon/`, and `$falcon` in
  Markdown.
- Nothing else. Other mentions are listed for you to check, because `release` is often just a word.

It won't rename a symlinked skill, or rename onto a name that's taken. It skips skills managed by git or a plugin,
because renaming those can break their updates. `--include-managed` overrides that. It also skips a skill that
another agent's folder links to, such as `~/.claude/skills`, because the link would break. Undo records are kept in
`~/.local/state/triggerfix`. Undo refuses to run if you've edited a renamed file since.
Only one run at a time can change a folder.

## Limits

- The check is a set of word rules, not a model. It can be wrong both ways, and it only understands English. If a
  description is in another language, it judges the name alone.
- Suggestions are drafts that reuse words from the description and the current name. When it can't find an action there, it says so instead of guessing.
- On the 64 `SKILL.md` files in [openai/skills](https://github.com/openai/skills) and
  [anthropics/skills](https://github.com/anthropics/skills) on 21 December 2026, it called 28 clear.
  We didn't score those results against human judgement.
- **We haven't measured whether renaming makes Codex pick a skill more often.** What we did check, using
  `codex debug prompt-input` in Codex CLI 0.174.0 with `omit_skill_descriptions` switched on, is that the model's list
  carries names and file locations only.
- It doesn't see references outside the folder, such as `AGENTS.md` or a `[[skills.config]]` entry in your Codex config.
- A changed file is swapped for a new copy, so hard links and extended attributes on it are lost, and undo doesn't
  bring those back.
- Don't edit skills during a rename. It checks each file right before writing, but a save in that instant is lost.
- It looks one level deep: `<folder>/<skill>/SKILL.md`. Tested on macOS only.

## How it differs from NVIDIA's harness check

[SkillEvaluator's `harness-check`](https://docs.nvidia.com/skills/skillevaluator/harness-check.md) covers seven agents
and tells you whether a skill loads, gets cut short or gets dropped: broken YAML, wrong folder, a description that's
too long. Use it for that. Triggerfix asks a narrower question, whether the name means anything on its own, and can
fix it for you.

## Test

```bash
npm test
```

MIT licensed.
