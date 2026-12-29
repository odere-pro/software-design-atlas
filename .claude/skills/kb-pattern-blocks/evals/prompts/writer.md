# The writer's whole task

`agent_case.py prepare` fills the names and writes the result beside the checkout. Give a fresh agent this
text and nothing else: the eval tests the skill, not the prompt.

---

Work only inside `<REPO>`. Run every command from that folder, and open no file outside it
except the ones named below. Read
`<REPO>/.claude/skills/kb-pattern-blocks/SKILL.md` from that path, not with the Skill tool, which can load
another copy. Use it, and the files it links to, to fix the pattern page `<ID>` with its section "Fix a page".

The confirmed faults of the page are in `<FAULTS>`. Remove each one. Scratch files go under `<WORK>`.
Do not commit, do not run `make validate`, and start no other agent: skip the step that asks for one.

Write the log of step 9 to `<LOG>` as
`{ "fixes": [ { "fault": "<key, or sweep-1, sweep-2 …>", "done": true, "change": "…", "other_places": ["…"],
"test": "…", "test_result": "…", "sources": [ { "url": "…", "read": "…" } ] } ] }`.

Answer with one line: how many listed faults are fixed, how many are left, and how many others you fixed.
