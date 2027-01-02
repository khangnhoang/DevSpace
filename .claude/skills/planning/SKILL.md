---
name: planning
description: "Formal planning for DevSpace: discovery, Owner decisions, master and detail plans, PR splits and batches, acceptance, verification, QA matrices and implementor briefs. Use for planned flow, explicit planning requests, PR breakdown or an implementor handoff."
---

# Planning

## Use when / do not use when

Use for planned flow under `docs/agent-loops.md` (Sizing), an explicit planning request, writing or revising a plan, preparing an implementor brief or deciding PR splits or batches. For PR breakdown alone use the relevant procedure without changing the task's size.

Skip for routine direct implementation, including a Medium task's internal preparation, and for executing an approved plan with no new conflict. Analysis, inspection and planning requests alone grant no implementation.

Doc shape (master plan, detail plan, progress, problems) belongs to `program-docs`; read it before writing or reshaping plan files. Domain rules belong to `supabase-migration`, `server-actions`, `frontend-design` and `frontend-workflow`; read those that match and reconcile them before ordering work.

## Workflow

1. **Scan before writing.** Read `docs/backlog/` for entries in scope, and the owning program's plan (`plan.md`, or the charter `README.md` of an evergreen program), `progress.md` and `problems.md`. Pull a matching backlog entry into the plan, or move related entries into a program, instead of duplicating them.
2. **Understand the request.** Actor and goal, current and expected behavior, business rules, state transitions, permission-sensitive behavior, data needed, scope and exclusions, failure paths. Do not reduce a business task to its nearest UI.
3. **Inspect the real repository** before asking anything: entry point, validation and permission, business rule, mutation, persisted state, response, UI feedback. Confirm paths, payload shapes, nullable fields, statuses, RLS behavior and the verification commands that exist. Do not invent files, APIs, scripts or test tooling.
4. **Classify evidence.** Confirmed facts (code, docs, migrations, hosted metadata snapshot), assumptions, conflicts, open questions. Never present an assumption as a fact or hide a conflict inside the solution. Each material assumption names its evidence and what would invalidate it.
5. **Ask the Owner before the plan is written** (`AGENTS.md` section 6 owns the rule and the format): decisions the repo cannot answer and that change the Spec (product behavior, scope, permission, risk). Do not ask the Owner about repo facts or reversible implementation details.
6. **Write the plan** at the size the Sizing rules give. Keep three things apart:
   - **Spec** (binding): outcome, observable acceptance, scope and non-goals, Owner decisions, and only guardrails whose omission causes a concrete failure;
   - **facts** (frozen evidence with a baseline commit): only those that justify a Spec item;
   - **hypotheses**: likely files and wiring, which implementation may replace if the Spec holds. The Spec binds an exact mechanism only when an alternative would break the Spec.
7. **Dependencies and PR split.** Order by the real dependency graph (migration, then types and contract, then action, then UI, then QA), not by numbering; the parts of one item always follow that order. One coherent, reviewable, verifiable outcome per PR, with one exception, a batch: small independent items (different files, verified separately, neither affects the other) may share one PR, each with its own commits and its own verification in the PR body. An item that needs the Codex gate or a hosted step does not join a batch. Inside a batch, the items run the easiest to verify first. A batch may hold an item of another program or of the backlog; how each part is recorded and closed in its own records follows `program-docs` (Lifecycle, index and ADRs; Problems and future features; Backlog). Read [pr-breakdown-and-brief.md](references/pr-breakdown-and-brief.md) when the work needs a split, parallel streams or an implementor brief.
8. **Acceptance** as actor + action + condition + expected result ("A learner cannot read paid lesson content without enrolling"), never "the feature works".
9. **Verification and manual QA.** Allocate observable guarantees to assertions, layers, existing/new test locations and prerequisites under [test-quality-strategy](../test-quality-strategy/SKILL.md#select-checks-from-the-contract); use only current commands from its [command table](../test-quality-strategy/SKILL.md#which-command-for-which-change). Name bounded fixture/helper extensions or concrete blockers with their resolution. Plan residual manual scenarios with individual reasons (`frontend-workflow`), retaining explicit Owner QA and approved feature minima. When the plan has a hosted rollout, keep Main's simulated-role SQL postflight (`supabase-migration`); a policy/grant change plans RLS tests. Name what cannot be checked. For data/role-dependent verification, read [qa-matrix.md](references/qa-matrix.md) and write the allocation and residual QA matrix.
10. **Risks** with impact, mitigation and the earliest checkpoint that exposes them. Expose high-risk assumptions early within a valid order. Each material feasibility assumption has its check and the observation that settles it before any work that depends on it starts: the smallest trial on the intended execution path when the risk sits at an integration boundary (a tool, a session, a hosted or cross-process step). A trial that has not run stays pending and names the work that waits for it. A failed or blocked prerequisite is reported at once with what waits and the smallest condition to resume.
11. **Self-review** the plan (method in `code-review`). Report findings under `docs/agent-loops.md` (Self-review). See `AGENTS.md` sections 2 and 3 for the plan gate and migration review requirements by environment.

## Git and approval

- No git action on a plan unless the Owner asked for it. By default a plan is not committed at all.
- If the Owner granted a commit, commit the plan only after its review passes (self-review, plus Codex PASS when the work is gated or requested). Review rounds run on the uncommitted file; give Codex the working-tree file and a `git diff` against the last committed revision. Keep fixes uncommitted until the pass.
- For formal plans, plan approval and implementation permission are separate Owner grants, and so are the git, remote and hosted grants owned by `AGENTS.md` section 4. A review verdict grants none of them (`docs/agent-loops.md`, Precedence). A clear current instruction may state the behavior and grant implementation in one turn.
- For planned execution, after self-review and any required Codex PASS, Main summarizes the plan in chat (Plan summary), then asks for missing grants in this order: approve the plan, commit the plan (only when the plan is a file), implement, following `AGENTS.md` section 6 (Asking decisions).
- A PR split is an approval boundary, not a git operation.

## Plan summary

Every chat summary of a plan, after its review or when the Owner asks for one, uses these four headings in this order:

1. **Yêu cầu**: the problem today, the outcome, the Owner decisions and what is out of scope.
2. **Phương án**: how it will work and what changes, from the binding Spec.
3. **Thứ tự**: the PRs or steps in order, with who does what and each point that waits for the Owner.
4. **Những thứ nên biết**: risks, accepted trade-offs, what cannot be undone, and what is not verified yet.

Keep it short and in plain words, link the plan file, and put any question to the Owner after the fourth part.

## Planning a program

The shape of a new program, delivery or evergreen, and the reshape of a single-unit program that gains a second unit belong to `program-docs` (File roles and the migration procedure). For a multi-unit program, read [master-plan-workflow.md](references/master-plan-workflow.md).

## Resources

| Resource | Read when | Skip when |
| --- | --- | --- |
| [master-plan-workflow.md](references/master-plan-workflow.md) | writing or materially revising a master plan | one detail plan or a chat plan |
| [pr-breakdown-and-brief.md](references/pr-breakdown-and-brief.md) | splitting into PRs or checkpoints, deciding parallel work, or writing the implementor brief | one coherent delivery boundary and no handoff |
| [qa-matrix.md](references/qa-matrix.md) | verification depends on data, roles or hosted state | no data/role-dependent verification |

## Red flags

Implementation starting during discovery; paths or contracts proposed before inspection; assumptions stated as facts; hidden conflicts; PR order by number; missing scope, exclusions or verification; invented tooling; file count used as a size rule; dependent items, or an item with the Codex gate or a hosted step, batched into one PR; a batched item without its own commits or verification; a bug fix with neither a planned regression test nor a concrete blocker/resolution; missing verification allocation or reasons for residual manual QA; approved acceptance checks omitted; progress marked done before verification; a plan committed before it passed review.

## Final check

- [ ] backlog and the program's docs were read; instructions and skills that match were read
- [ ] facts, assumptions, conflicts and questions are separate; Spec, facts and hypotheses are separate
- [ ] only Owner-controlled decisions were put to the Owner, before writing
- [ ] scope, exclusions, dependency order, acceptance, verification, manual QA and risks are explicit
- [ ] work that `AGENTS.md` sections 2 and 3 gate is marked as gated
- [ ] self-review done; no git action beyond what the Owner granted
