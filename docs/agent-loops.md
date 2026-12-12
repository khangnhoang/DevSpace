# Agent lifecycle loops

When an agent plans, checkpoints, reviews, watches CI and stops. `AGENTS.md` owns roles and permissions. Skills in `.claude/skills/` own procedures. This file owns sizing, timing, stop rules and the self-review boundaries.

## Precedence and safety

- A more specific skill wins over this file. When permission is unclear, `AGENTS.md` section 4 says what to do.
- A direct Owner instruction may narrow scope or make a task read-only.
- Remote, destructive, database, auth, RLS, payment, deployment and merge actions need an explicit grant at the right level (`AGENTS.md` section 4).
- Review verdicts, CI classifications and checkpoint summaries are information. They never grant permission to stage, commit, push, open a PR, merge, deploy or write to a database.

## Sizing

First identify the requested action and make a provisional size estimate. Read-only questions, analysis and reviews stay read-only. Inspect the owning code, callers, constraints and program decisions, then settle the size **before writing a plan or implementing**. Match the actions and files involved (including reviews) to the applicable skills and read them in full under `AGENTS.md` rule 6. Recheck scope, size and skills when new evidence, actions or files appear.

Judge the outcome, technical complexity, affected callers and data, dependencies, verification and cost of recovery. File count, line count, program membership and asking a question do not decide size.

| Size | Decision | Execution |
| --- | --- | --- |
| Small | Localized, low-risk change with an evident solution, straightforward verification and easy recovery. | Direct. Main implements and checks the requested outcome. |
| Medium | One bounded, low-risk outcome needing investigation, design choices or coordination across components. Impact, verification and recovery are understood. | Direct. Main makes a short internal plan for approach, dependencies and checks, briefly tells the Owner the approach and proceeds. |
| Large or high-risk | Work needs staged delivery, coordination of substantial interdependent outcomes or complex recovery, or changes high-risk behavior under `AGENTS.md` section 2. | Planned. Use a plan file, Owner approval, a separate implementor and the plan and diff gates under `AGENTS.md` sections 2–3. A documented exemption applies only to its named stage. |

**Direct flow.** Main may proceed on an implementation request within the granted scope. A required formal program plan takes precedence and routes the task to planned flow. No separate plan document, routine approval pause or implementor session is required. Follow Loop 1, including self-review. Retain program records and close entries under `program-docs`. An explicit Owner or program requirement for planning, review, acceptance or delivery still applies. A requested review alone does not require a plan.

**Planned flow.** Follow Loop 0. Use the owning program's detail plan or evergreen initiative. A single-unit delivery program uses its root detail plan. Reshape a single-unit program before adding a second unit under `program-docs`. For work outside a program, resolve ownership before creating a required plan file.

**Reassess.** Ask only about unresolved decisions that affect scope, behavior, risk, acceptance or permissions. Resume the same flow if the answer leaves its conditions intact. If impact or recovery remains unclear, stop before the affected change and resolve it. If a direct task grows into planned work, report the change and meet its gates before continuing. Never bypass existing approvals or infer a Git, hosted or other separate grant from task size.

## Execution boundaries

- Codebase exploration may use subagents within the authorized scope. Main remains responsible for checking their evidence against the repository.
- An independent implementor or reviewer uses a separate session/thread whose transcript and behavior the Owner can inspect. A subagent does not replace that independent session. Self-review remains with the author under Self-review below.
- Role assignment, permissions and single-writer ownership stay in `AGENTS.md` sections 2–4; model and effort selection is owned by [agent-models.md](agent-models.md), and Claude API/session bindings stay in `.claude/rules.md` section 2. This execution choice grants no model override, worktree, parallel writer or additional action.
- If the required separate-session mechanism is unavailable, report the blocked role and the missing mechanism; do not silently substitute a subagent or another execution method.

## Loop 0: planning

- **Trigger:** planned flow, an explicit request for a plan (chat is sufficient for a direct task unless a file is requested), or a plan required by the owning program. Resolve material uncertainty during discovery before drafting.
- **Owner:** `planning`. Use its PR breakdown procedure when splitting or batching work. A planning-only request stops at the plan.
- **Report:** goal, scope, evidence, assumptions, open questions, dependencies, acceptance, verification and risks. Self-review before presenting the plan. Follow `planning` (Git and approval) for grants when proceeding.
- **Stop** before implementation if scope or acceptance is unresolved, required authority is missing, a hard stop applies or the request conflicts with the repo.

## Loop 1: checkpoint

- **Trigger:** an implementation task is done, before the turn ends. Owner: `git-pr-workflow` plus any domain skill touched.
- **Universal minimum review**, for every actual change: only the intended scope changed, no unrelated formatting (Prettier on a touched file is related: `git-pr-workflow`, Format the changed files), no secrets, debug code or conflict markers, claims match behavior, verification fits the risk, staged, unstaged and untracked content is known.
- **Verification timing:** run focused checks while implementing and verify the affected area at each checkpoint. After implementation and the whole-diff review corrections, complete the applicable final checks before reporting ready for review or delivery. Scope, commands, evidence reuse and repeat conditions belong to [test-quality-strategy, Verification stages](../.claude/skills/test-quality-strategy/SKILL.md#verification-stages); an intermediate checkpoint is not final verification.
- **Report:** briefly state the result, relevant changes, checks and outcomes, gaps (including manual QA), risks and Git/remote state. Group related files for direct work. For planned work include checkpoint evidence and deviations. Give a proposed English Conventional Commit message when awaiting commit, or the actual hash and message after committing.
- **Stop:** do not stage, commit, push, open a PR, merge, deploy or touch a remote service unless the Owner granted that action.

## Loop 2: review

- **Trigger:** the Owner asks to review a PR, branch, diff, commit range or checkpoint, or Main reviews an implementor's work. Owner: `code-review`.
- **Report:** scope reviewed, context read, findings by severity (`Critical`, `Required`, `Suggestion`, `Nit`, `FYI`; the first two block), test assessment, verdict. `Approved` is a review verdict only; it is not a merge or push grant (`AGENTS.md` section 4).
- **Stop:** read-only. Do not edit unless the Owner asked for fixes. Do not approve or merge on the Owner's behalf.

## Loop 3: PR and CI

- **Trigger:** the Owner asks to inspect PR or CI state, watch checks, open or update a PR, or fix CI. Owner: `git-pr-workflow`.
- **Mode:** the narrowest the Owner stated. `inspect` and `watch` change nothing; each other mode does only what its grant covers (`AGENTS.md` section 4).
- **Waiting:** when the Owner says to wait for CI, Main keeps the turn open and watches until every check is terminal (command in `pr-and-ci.md`, Watch CI), instead of ending the turn to wait for app events.
- **Stop** before any ungranted action, a fix that is not small and branch-caused, force-push, branch deletion or merge. Main makes at most two CI self-fix rounds; a third needs the Owner.

## Self-review

Review every plan, direct implementation and checkpoint, and cover the entire diff before independent review or delivery. A single pass can cover both checkpoint and final review only for the same unchanged candidate, scope and current evidence. Review corrections again and repeat until no `Critical` or `Required` finding remains.

At a checkpoint the order is: finish the work, self-review, fix and review again until a pass leaves no `Critical` or `Required`, and only then commit (when granted). A correction commit answers a finding from a review after the commit (Main, Codex, Owner QA, or the author's own pass over the whole diff), never the author's pre-commit pass.

The method (anchor on the real candidate, falsify, verify) and the finding format are owned by the `code-review` skill (Self-review). A finding that cannot be fixed goes to the Owner through the supported native question interface (`AGENTS.md` section 6) with a recommended resolution; an implementor returns it to Main instead of asking. Never stop silently or report the work as passed. Self-review does not replace a required Codex review or manual QA, and never widens permission.

Keep the review itself internal. Report findings briefly with their resolution or remaining impact. Omit a dedicated self-review section and pass-by-pass logs. Always disclose blockers, failed or missing checks and unresolved risks. Explicit review reports still follow Loop 2.

## Handoff

When the Owner asks for a handoff, or a long session must stop with work in flight, Main records the handoff using the authorized storage binding of its environment and gives the Owner a one-line prompt for the new session. Contents: the `program-docs` handoff template; Claude storage mechanics: `.claude/rules.md` section 7.

A handoff carries exactly one task, never another task's scope. The docs catch-up of a merged task counts as scope of the next task.

A handoff is tied to its task and is deleted with it. The task is complete when its PR is merged and the owning docs record every durable fact the handoff held; session facts (running processes, idle sessions, a branch to start from) expire with the task. Docs usually lag at a merge, and the Owner fixes them in a later PR:

- When the owning docs lag at the merge, Main does not fix them in that turn. It trims the handoff to the lagging doc items only, each naming the doc and the fact it must record, and adds no new task's scope. That task is not complete: its trimmed handoff is not deleted at the merge, and a session that finds the PR merged does not delete it.
- When the owning docs lag at the merge and the task has no handoff, Main writes one in that turn holding only the lagging doc items, each naming the doc and the fact it must record, so they do not live only in the chat. It is then handled as a trimmed handoff.
- When the Owner asks for a handoff for a new task, Main writes the new handoff with the catch-up as one scope item ("docs catch-up from PR n") and deletes the old handoff in the same turn. The catch-up ships in the new task's PR.
- The trimmed handoff is also deleted when its docs are updated.
- When the docs do not lag at the merge, the session that confirms the merge deletes the handoff in that turn, and a session that loads a handoff whose task is complete (check `git log origin/main` or the PR state) deletes it before any other work.
- A partly complete task before its merge: Main edits the handoff down to what is still open and not yet in a doc, and deletes it when nothing is left.
- A task the Owner cancels: delete the handoff, and record the reason in the owning doc if one needs it.
