---
name: rename-vague-skills
description: Find installed agent skills whose names don't say what they do, and rename them after the user approves. Use when Codex doesn't pick up a skill on its own, or when the user asks to check or clean up skill names. Not for writing new skills.
---

# Rename vague skills

Codex CLI 0.176.0 and later puts only skill names and locations in the model's first list by default. A skill whose
name doesn't describe the task is easy to miss.

1. Run `triggerfix --json <folder>`. This changes nothing. The usual folder is `~/.agents/skills` for the user's own
   skills, or `.agents/skills` in a repository. If the command isn't found, give the user the install steps from
   https://github.com/VikramMenon09/triggerfix#setup and stop.
2. For each skill marked `vague` or `unclear`, read its description and judge the suggestion yourself. The built-in
   suggestions are rule-based drafts. Write a better one where you can: action first, then what it acts on, two to
   four words, lowercase with hyphens. For `unknown`, read the skill and propose a name only if you're sure.
3. Show the user a short table: current name, proposed name, why. Also tell them about the option that needs no
   renaming: `omit_skill_descriptions = false` under `[features]` in `~/.codex/config.toml`, then restart Codex.
   Descriptions then share the list's budget, up to 2% of the context window by default.
4. Stop and wait. Rename only the skills the user approves:
   `triggerfix <folder> --apply --yes --name old=new --name old2=new2`
5. Report what changed, any mentions left for the user to check, and the undo command: `triggerfix undo <folder>`.

Don't use `--include-managed` unless the user asks for it. Renaming a skill that git or a plugin manages can break
its updates. Don't edit `~/.codex/config.toml` yourself unless the user asks.
