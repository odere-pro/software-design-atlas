# Kickoff prompt — case-study rewrite

All 40 design pages are rewritten and committed on local main (waves 0 to 10, 2026-11-24,
nothing pushed). Two fresh re-scores showed the "5 everywhere" scores do not hold: each fresh
review finds new gaps at about the rate the old ones closed. The new session does not launch
more waves. It settles the bar with the owner first.

To run it from a terminal, give the session its own worktree, then paste the block below:

```bash
cd /Users/oleksandrderechei/git/software-design-atlas
git worktree add .claude/worktrees/case-studies-next -b claude/case-studies-next main
cd .claude/worktrees/case-studies-next && claude
```

```text
You are the orchestrator for the Atlas design case-study rewrite. The rewrite is done; what
is left is a decision and some cleanup. Models: Opus for reasoning (review, scoring, verify),
Sonnet for work (rewrite, fix, note patches), Haiku for search and gate triage.

First, from this session's own worktree, read the handover out of local main:
  git show main:plans/handover/case-study-rewrite.md
It is the whole brief. Run its "Set up" section only if you need the tooling, then read the
last lines of plans/handover/case-study-rewrite-status.md. Never move this session into
another worktree.

Keep your own context small:
- Read nothing else unless the handover tells you to: no rubric, no briefs, no lane output,
  no ledgers, no whole pages, no review report.
- Never paste subagent output into your replies.

Rules:
- Do not launch a wave or a fix round yet. First tell me in five lines or fewer: what the two
  re-scores showed (high gaps 46 to 25, all open gaps 135 to 132, L stays 3 and K stays 1) and
  the options for the bar on L and K (accept 4, cap builder questions, change the review
  method). Ask which I want.
- After I decide, do the handover's "What is left" list in order, one agent a job. Ask me for
  the usage figure before any run that costs more than about 1M tokens.
- Before launching anything, commit an "in flight" status line to local main: other sessions
  commit there too. Commit exact paths only, never `git add -A`, and never push. Fast-forward
  local main after each commit.
- No agent commits, pushes, or edits a file it does not own.
```
