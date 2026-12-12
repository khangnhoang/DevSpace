---
name: git-pr-workflow
description: "Git and GitHub workflow for DevSpace: what git action is allowed, branch start from latest main, staging only related files, English Conventional Commits, correction history, push, PR creation and update, watching checks, CI fixing and merge. Use before Git writes, remote Git operations, gh or PR actions, including before every commit, even a local checkpoint commit an implementor makes under a handoff, and when reporting a completed checkpoint."
---

# Git and PR workflow

## Use when / do not use when

Use before any Git write, remote Git operation or `gh` action, when a change is finished and its files need formatting before the self-review, when a task is complete and needs a commit message and report, when handling a dirty tree or resolving branch uncertainty, and for PR, CI and merge requests.

Local read-only inspection alone (for example `git status`, `git log` or `git diff`) does not trigger this skill. Other triggers still apply. Do not use it to justify committing unfinished, conflicting, unrelated or knowingly broken work. Planning, review and domain rules belong to `planning`, `code-review` and the domain skills.

## The rule: no git action beyond what was granted

- Which git and remote actions need a grant, and what an implementor may do, is owned by `AGENTS.md` section 4. Run only the action the Owner requested or a handoff to you granted (for example "local commits per checkpoint").
- Tool selection follows [AGENTS.md, Tool selection](../../../AGENTS.md#tool-selection); delivery authority follows [section 4](../../../AGENTS.md#4-permissions).
- Natural phrasing counts ("commit đi", "create the commit"). Anything vaguer is not a grant: ask, or take the narrower action.
- Committing a plan: `planning`, Git and approval.
- Never force-push, `git reset --hard`, `git clean`, `git checkout -- .`, `git restore .`, amend, squash or rebase without the Owner's explicit request.
- Do not create a worktree whose `node_modules` is a junction or symlink to another checkout: removing it on Windows can delete the target's `node_modules`.

## Before working or committing

Run `git branch --show-current` and `git status --short`. If the tree is dirty, identify and keep pre-existing changes: do not revert, stage or commit them, and stop if ownership cannot be told.

Read [Branch start, commit and history](references/branch-and-commit.md) before starting or switching branches. Verify the base and dependencies before branching. Never use `claude/` or `agent/` as branch prefixes.

## Format the changed files

The delivery order is: implement, format the changed files, verify and self-review, then commit when granted. Before the self-review of a checkpoint or direct task, run `npm run format -- <paths>` on every file the change added or modified (`git status --short` lists them). Prettier formats the whole file, so a touched file may change beyond your edit; that is in scope, and the report says which files Prettier changed beyond the edit. Never format a file the change does not otherwise touch, or the whole repository: existing code is not reformatted in bulk. Files `.prettierignore` lists (Markdown included) are skipped.

## Commit

Read [branch-and-commit.md](references/branch-and-commit.md) when you are about to stage or commit. The gate:

- permission exists; the checkpoint's scope and acceptance are complete and its self-review passed (`docs/agent-loops.md`, Self-review); checks for this verification stage ran or have valid reused evidence under [test-quality-strategy, Verification stages](../test-quality-strategy/SKILL.md#verification-stages), and `npm run format:check -- <changed paths>` passed (a file it reports is formatted and its change reviewed again before the commit); no conflict marker, debug code or secret; no unresolved decision;
- stage explicit paths (`git add path/a path/b`), never `git add .`, on an independent or a stacked branch alike; inspect `git diff --cached` and `git diff --check`;
- one commit per checkpoint (for direct work without checkpoints, group by coherent outcome); split a checkpoint only for a reason you state in the report (for example a part that must revert alone). Commit in its own message after every edit succeeded, never in parallel with an edit. Message `<type>(<scope>): <imperative summary>`, language per `AGENTS.md` section 1, no trailing period, no vague words ("update files", "final fix").

Fixes for findings of a review after the commit are new correction commits; never amend a reviewed commit by default.

## After a checkpoint (report)

When the work is done, report as `docs/agent-loops.md` Loop 1 (Report) says, with the remote state stated ("nothing was pushed"). With a commit grant, report the hash, message, scope, checks and remote state instead of a proposed message. Language: `AGENTS.md` section 1.

## Push, PR, CI and merge

Read [Push, PR, CI and merge](references/pr-and-ci.md) before any push, PR, CI or merge request, including inspection and post-merge monitoring. Follow `docs/agent-loops.md` Loop 3 for the requested mode and CI-fix limits.

## Stop when

The base or branch is unclear; ownership of a change cannot be separated; verification fails because of the change and the fix needs a scope or product decision; a hook fails for a reason outside the task; a secret is found (unstage and remove only the task-owned part, do not commit, report that rotation may be needed); a remote action is not granted.

## Resources

| Resource | Read when | Skip when |
| --- | --- | --- |
| [branch-and-commit.md](references/branch-and-commit.md) | starting or switching a branch, staging, committing, a correction, conflict or history question | a planning or review task with no git action |
| [pr-and-ci.md](references/pr-and-ci.md) | a push, PR create or update, watching checks, a CI failure or merge | the work stays local |

## Checklist

- [ ] the Owner asked for this action or the handoff granted it; nothing wider was done
- [ ] branch, dirty-tree ownership and the staged diff were checked
- [ ] only related files are staged; no secrets, debug code or artifacts
- [ ] message in English, Conventional Commits; correction as a new commit
- [ ] remote state reported truthfully
