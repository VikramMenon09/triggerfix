// Written by scripts/fill-site.mjs from real output.
window.DATA = {
 "out": {
  "check": "<span class=\"o-cmd\">$ triggerfix .agents/skills</span>\n<span class=\"o-bold\">5 skills</span> in .agents/skills\n\n<span class=\"o-red\">VAGUE</span>  <span class=\"o-bold\">falcon</span>\n  why   none of its words appear in the description\n  does  Deploy the payments service to staging and run its smoke tests.\n  try   <span class=\"o-green\">deploy-payments-service</span>\n\n<span class=\"o-red\">VAGUE</span>  <span class=\"o-bold\">lantern</span>\n  why   none of its words appear in the description\n  does  Audit web pages for accessibility problems and list the fixes.\n  try   <span class=\"o-green\">audit-web-pages</span>\n\n<span class=\"o-yellow\">UNCLEAR</span>  <span class=\"o-bold\">pdf</span>\n  why   names a topic (\"pdf\") but not what the skill does with it\n  does  Use when tasks involve reading, creating, or reviewing PDF files where layout matters.\n  try   <span class=\"o-green\">read-pdf-files</span>\n\n<span class=\"o-yellow\">UNCLEAR</span>  <span class=\"o-bold\">release</span>\n  why   names a topic (\"release\") but not what the skill does with it\n  does  Write release notes from merged pull requests. Use when a version is about to ship.\n  try   <span class=\"o-green\">write-release-notes</span>\n\n<span class=\"o-green\">CLEAR</span>  fix-flaky-tests\n\nNothing was changed. Suggestions are drafts built from each description, so read them first.\nTo rename:      triggerfix &lt;folder&gt; --apply\nTo not rename:  Codex CLI 0.176.0 and later leaves descriptions out of the model's first skill list.\n                Set omit_skill_descriptions = false under [features] in ~/.codex/config.toml\n                and restart Codex to bring them back. They then share the list's budget,\n                up to 2% of the model's context window by default.",
  "apply": "<span class=\"o-cmd\">$ triggerfix .agents/skills --apply --yes --only falcon,release</span>\n<span class=\"o-red\">falcon</span> → <span class=\"o-green\">deploy-payments-service</span>\n<span class=\"o-red\">release</span> → <span class=\"o-green\">write-release-notes</span>\n\n  falcon/SKILL.md\n<span class=\"o-red\">     2 - name: falcon</span>\n<span class=\"o-green\">     2 + name: deploy-payments-service</span>\n<span class=\"o-red\">     6 - Run the smoke tests, then draft the notes with $release. See [the notes skill](../release/SKILL.md).</span>\n<span class=\"o-green\">     6 + Run the smoke tests, then draft the notes with $write-release-notes. See [the notes skill](../write-release-notes/SKILL.md).</span>\n\n  release/SKILL.md\n<span class=\"o-red\">     2 - name: release</span>\n<span class=\"o-green\">     2 + name: write-release-notes</span>\n\nThese also mention an old name. They may just be ordinary words, so they stay as they are:\n  release/SKILL.md:3  description: Write release notes from merged pull requests. Use when a version …\n\nRenamed 2. To put it back: triggerfix undo \".agents/skills\"\nNot checked: references outside this folder, such as AGENTS.md, scripts, or a\n[[skills.config]] entry in ~/.codex/config.toml that turns one of these skills off by name or path.",
  "undo": "<span class=\"o-cmd\">$ triggerfix undo .agents/skills</span>\ndeploy-payments-service → <span class=\"o-green\">falcon</span>\nwrite-release-notes → <span class=\"o-green\">release</span>\nPut back 2 files, byte for byte.",
  "undoAll": "<span class=\"o-cmd\">$ triggerfix undo .agents/skills</span>\ndeploy-payments-service → <span class=\"o-green\">falcon</span>\naudit-web-pages → <span class=\"o-green\">lantern</span>\nread-pdf-files → <span class=\"o-green\">pdf</span>\nwrite-release-notes → <span class=\"o-green\">release</span>\nPut back 4 files, byte for byte."
 },
 "on": [
  "- falcon: Deploy the payments service to staging and run its smoke tests. (file: r1/falcon/SKILL.md)",
  "- fix-flaky-tests: Find tests that fail at random and fix the cause. (file: r1/fix-flaky-tests/SKILL.md)",
  "- lantern: Audit web pages for accessibility problems and list the fixes. (file: r1/lantern/SKILL.md)",
  "- pdf: Use when tasks involve reading, creating, or reviewing PDF files where layout matters. (file: r1/pdf/SKILL.md)",
  "- release: Write release notes from merged pull requests. Use when a version is about to ship. (file: r1/release/SKILL.md)"
 ],
 "off": [
  "- falcon: (file: r1/falcon/SKILL.md)",
  "- fix-flaky-tests: (file: r1/fix-flaky-tests/SKILL.md)",
  "- lantern: (file: r1/lantern/SKILL.md)",
  "- pdf: (file: r1/pdf/SKILL.md)",
  "- release: (file: r1/release/SKILL.md)"
 ],
 "skills": [
  {
   "name": "falcon",
   "suggestion": "deploy-payments-service",
   "description": "Deploy the payments service to staging and run its smoke tests."
  },
  {
   "name": "fix-flaky-tests",
   "suggestion": null,
   "description": "Find tests that fail at random and fix the cause."
  },
  {
   "name": "lantern",
   "suggestion": "audit-web-pages",
   "description": "Audit web pages for accessibility problems and list the fixes."
  },
  {
   "name": "pdf",
   "suggestion": "read-pdf-files",
   "description": "Use when tasks involve reading, creating, or reviewing PDF files where layout matters."
  },
  {
   "name": "release",
   "suggestion": "write-release-notes",
   "description": "Write release notes from merged pull requests. Use when a version is about to ship."
  }
 ]
};
