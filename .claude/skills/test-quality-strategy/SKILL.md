---
name: test-quality-strategy
description: "Test selection and quality for DevSpace: map behavior and invariants to unit, local integration and browser E2E, plan safe test data and residual manual QA, handle known bugs and report evidence. Use when planning or verifying behavior changes, writing or reviewing Vitest or Playwright tests, choosing automated versus manual checks, or reporting test results."
---

# Test quality strategy

## Use when / do not use when

Use when planning or verifying a behavior change, choosing automated versus manual checks, writing, changing or reviewing a test under `__tests__/`, or reporting test results. This skill owns test selection and test-data requirements; consumers own their execution procedures.

Manual browser mechanics belong to `frontend-workflow`, migration writing to `supabase-migration`, and plan structure to `planning`. Coverage is only what the actual assertions prove; a missing existing row is not a reason to default to manual-only verification.

## Select checks from the contract

Before choosing commands, identify the observable behavior, persisted invariants, relevant edges and failures, actors/permissions and competing operations. For each applicable guarantee, record the layer, assertion, existing or new test file/row and prerequisites. Omit irrelevant dimensions rather than manufacture boilerplate cases.

Choose the smallest sufficient layer: pure transformations and validation use unit tests; the logic of one client component (field errors and `aria-invalid`, an error clearing after a fix, no save for an invalid form, a disabled state, the duplicate-submit guard) uses a component test; real policies, constraints and persistence use local database/API integration; browser wiring, interaction and state use E2E where needed. Local integration uses the existing Vitest `api` and `rls` projects or Playwright API/action fixtures, not a new `test:integration` command. Endpoint authorization and RLS can protect different entry points: test both applicable boundaries without repeating every assertion in every layer.

Reuse or extend relevant rows. A non-payment action, new flow or missing fixture is not a coverage ceiling: plan the bounded helper/worker/data extension needed within the feature's approved scope, with tests shipping alongside the behavior. If that cannot be done safely or within scope, record the concrete blocker, missing guarantee and resolution before proceeding; do not claim an untested action is covered or silently postpone its tests. General validation changes need tests with the change. A schema in `lib/schemas/` gets unit tests with the payloads the UI sends and each rejected case in the `__tests__/unit/` file of its schema file (for example `action-schemas.test.ts` for the action schemas), and a submit helper that takes its call as a parameter is unit-tested with the call faked (`__tests__/unit/auth-outcomes.test.ts`); an action that parses gets action-level unit tests at its boundaries (`__tests__/unit/action-parse.test.ts`: the Gemini SDK, the auth helpers and the Supabase clients mocked, asserting what is not called after a failed parse) and an endpoint row for each refusal an actor can post (`__tests__/e2e/action-validation.spec.ts`).

Allocate manual QA per remaining scenario, with a reason: perceptual/design judgment, exploration or genuinely live external-provider verification. Reuse automated assertions instead of mechanically repeating them by hand. A missing/expired Gemini key does not prevent automating applicable application behavior at controlled external boundaries, but real provider quality remains unverified. Explicit Owner QA and approved program-specific minima (in the program's plan) remain binding, or an approved plan exception. Automated-first selection never waives an acceptance check or its permission gate.

## What exists

| Layer | Where | Command | Needs |
| --- | --- | --- | --- |
| `unit` | `__tests__/unit/**/*.test.ts` | `npm run test:unit` | nothing (no Docker) |
| `components` | `__tests__/unit/components/**/*.test.tsx` (jsdom, Testing Library) | `npm run test:unit` (runs `unit` and `components`) | nothing (no Docker) |
| `api` | `__tests__/api/**/*.test.ts` (Vitest, node; a real API process per file) | `npm test` (runs every project) | Docker Desktop; the command builds the API (`dist` and `dist-e2e`), then starts the test stack if needed and resets it under the reset rules of Test stack |
| `rls` | `__tests__/rls/**/*.test.ts` | `npm test` (runs every project) | Docker Desktop; the command starts the test stack if needed and resets it under the reset rules of Test stack |
| `e2e` | `__tests__/e2e/*.spec.ts` (Playwright, Chromium) | `npm run test:e2e` | Docker Desktop, and Chromium (`npx playwright install chromium`, about 180 MB, once per machine); the command starts the test stack if needed and resets it under the reset rules of Test stack |

- `vitest.config.mts` defines the projects, turns env-file loading off and runs the `rls` files one at a time. Shared helpers: `__tests__/helpers` (the local-stack host check, `knownBug` and its runner-neutral core, the server action reader) and `__tests__/rls/helpers.ts` (actor clients).
- The `rls` global setup reads the API URL, database URL and keys from `npx supabase status -o json` of the test stack only (`scripts/test-stack/read.mjs`, after the Docker identity check of the test project), refuses a host other than `127.0.0.1` or `localhost`, and signs in the seed users once. It refuses to run outside `npm test`, which holds the lock. A test never reads `.env*` or a hosted URL.
- The seed users (`supabase/seed.sql`, invented): `learner` (enrolled nowhere), `student` (enrolled and paid in course 2), `admin`.
- Under an agent environment Vitest uses its `minimal` reporter and hides the `known bug <id>` lines; run `npm test -- --reporter=default` to see them. The CI jobs, their reporter and failure reading: [pr-and-ci.md](../git-pr-workflow/references/pr-and-ci.md).

## API tests (`api`)

Read [API tests](references/api-tests.md) for API and through-Next test design, implementation, review or debugging, including process isolation, guard mutations and request records.

## End-to-end (`e2e`)

Read [Browser E2E tests](references/e2e-tests.md) for browser or action test design, implementation, review or debugging. Keep the network guard active and use only owned fixtures. The run overwrites `.next`: rebuild before `npm start`.

## Component tests (`components`)

Read [Component tests](references/component-tests.md) when choosing, writing, reviewing or debugging jsdom coverage, including its limits and how to prove a test detects a fault.

## E2E rule

An e2e row exists for an integration boundary that needs real verification: persistence, a refusal by the server, the database or Auth, a failed real request, permission, upload, redirect, or layout in a real browser. A form keeps a successful e2e row and one row for each boundary it has. An assertion that is only client logic goes to a component test. A row is deleted only after its replacement fails under a mutation of the logic it covers and the mapping is recorded in the plan or progress of the unit that moves the row. When a row moves, reuse focused component tests by behavior; do not write a test that replays the whole e2e row only to make the mapping convenient when its behaviors are already proven. Keep a multi-step test when the sequence itself is the requirement (for example wrong input, error, fix, error gone, successful submit).

## Server action rows (`payment-learner.spec.ts`, `payment-admin.spec.ts`)

Read [Server action rows](references/server-action-rows.md) for action or payment tests and E2E server, mail or known-bug fixtures.

## Core rules

1. Test user intent and system guarantees, not implementation. Assert inputs, outputs, permissions and persisted state.
2. Select the smallest sufficient layer by Select checks from the contract; distinguish separate trust boundaries from duplicate assertions.
3. Never mock the behavior under test. A database guarantee needs the real database; a mocked client proves nothing about RLS.
4. A security or permission change adds denied-path tests: the wrong actor is refused and nothing is written.
5. A bug fix gets a regression test when practical (Regression).
6. A hostile or broken client is a normal case at every server boundary: another user's id, a forbidden role or owner field, no session.
7. A test that cannot fail is worthless: prove the data it depends on exists before asserting that nothing is returned.
8. Keep each test small and independent; one behavior per test.

## Coverage model

For each subject, ask which of these apply and cover them:

- intended use: the actor does the normal thing and sees the right result;
- user mistakes: invalid or missing input, a duplicate;
- hostile client: another user's id, role or owner fields, no session;
- boundaries and transitions: the first and last allowed state, a state change that must be refused;
- resilience: no mutation after a failed check, a retry that changes nothing;
- permission: unauthenticated, wrong role, wrong owner, rows the policy hides.
- relevant races: name the shared resource, contenders and final persisted invariant; distinguish sequential retry, stale-tab interaction and genuinely competing requests. Use independent requests/connections and controlled synchronization where needed; `Promise.all` alone does not prove overlap.

## Naming and placement

- Name states actor, condition and expected outcome: `it("denies a learner enrolling in a paid course")`, never `it("calls insert")`.
- An rls test that covers a row of a matrix starts with its ID in brackets, for example `[E2]`. A known bug starts with its problem ID, for example `<ID> [K1]`.
- One rls file per area under `__tests__/rls/`. Each starts with a test-plan header; read [test-plan-and-known-bugs.md](references/test-plan-and-known-bugs.md) for it.

## Test stack

Use only the managed test commands for `devspace-test`. Never bypass the lock, writer checks, Docker target verification or cleanup audit. Read [Test stack](references/test-stack.md) before managing or diagnosing the stack, changing its tooling, or relying on reset, mailbox, lock, writer or cleanup behavior. A nonempty retained mailbox blocks reset, even with `--reset`.

## Test data

- Tests write only to the test stack (Test stack); the tooling verifies the target through Docker before any write, cleanup or reset, never by port alone. If the target is uncertain, block mutation and report the missing prerequisite; never fall back to the dev stack or hosted. A reset of the test database is routine and needs no approval; a reset or bulk delete on the dev stack needs the Owner's request.
- Distinguish stable invented baseline data (`supabase/seed.sql`) from temporary scenario fixtures. Seed additions use `.test` addresses and explicit ids, never hosted data; assert baseline facts a test needs. Choose seed only when it belongs in that shared stable baseline, not automatically for every missing scenario. Temporary data must be minimal, deterministic and owned by the run; a shared `E2E-` or `rls-test` marker alone proves no ownership.
- New/changed tests plan creation tracking (owned IDs or run-scoped resources), setup failure and test failure cleanup, dependency order, error checks and read-back proving owned residue is gone and unrelated rows survive. A preflight failure must not trigger destructive cleanup of unowned data. Restore only owned changes, never depend on another file's writes/order, and reuse or extend shared helpers within approved feature scope rather than duplicate unsafe cleanup.
- Plan failure cleanup. The next test command stops a dead run's writers and resets the test database after preflight. For a nonempty retained mailbox, follow Test stack. Never use a reset of the dev stack as a recovery shortcut.
- Use `FixtureScope` (`__tests__/helpers/fixture-ownership.ts`, records in memory per process) to reserve an empty exact selector or acquire specific fields after required baseline checks; a selector already held by another open scope, or occupied by a row, refuses and is reported. RLS `ownedInsert` records intent before invoking the actor request and adopts IDs before subsequent updates; a no-returning/failed-response path remains attributable. Cleanup resolves exact IDs, attempts independent resources, verifies absence/restoration and keeps unresolved evidence. Remaining application foreign-key dependents block parent/account deletion so cascades cannot change another scope; remove the dependent scope first, then retry. Auth reconciliation reads IDs by the exact reserved email in local SQL, then deletes/verifies those IDs through Auth; it never infers ownership from a page of users. Original test errors and cleanup errors remain visible together.
- A failed cleanup, a timed-out test or residue found at a reservation marks the run unclean in the shared run state, and every later scope of the run, in any worker process, refuses to open and names the cause. A late write under a selector that is never reserved again is caught by the end-of-run audit (Test stack). Both detect residue and require a reset after the next preflight passes.
- Seed changes keep `npm test` and `npm run test:e2e` green; the seed hash makes the next command reset the test stack. Service role remains setup/read-back/cleanup only; requests under test use the actor (Mocking).

## Mocking

Mock only boundaries outside the subject: email, Gemini, browser APIs, and in a component test the modules the component calls (Component tests). Never mock the database, RLS or a permission check when it is the subject. The service role bypasses RLS: use it only to prepare fixtures, read state back and clean up, never for the request under test (see [rls-test-design.md](references/rls-test-design.md)).

## Regression

Reproduce the bug first when practical, then write a focused test tied to the observable behavior that was wrong, in the smallest sufficient layer. Plan bounded missing fixture/helper support with the fix under Select checks from the contract and Test data; existing seed/session/catalog limits are not automatic grounds for manual-only QA. Existing seed actors have saved E2E sessions; other actor needs must be planned. When no test is practical, the plan and report name the concrete blocker and resolution. A bug known but not fixed in this change uses the known-bug pattern; never encode unknown surprising behavior as expected, report it to Main so it is recorded as a problem.

## Verification stages

Use the same final checks for direct and planned work with the same risk and impact. Reassess after the last correction. CI and stricter Owner, program and approved plan requirements still apply.

**Mutation checks.** For each new or changed test of a guard, limit, gate, authorization rule or RLS policy, and for each replacement for a removed E2E row, break the protected behavior locally, observe the expected failure and restore the change. Use only isolated test inputs and unpublished changes. Never edit a published migration or weaken a live control. For ordinary tests, demonstrate sensitivity with a failing pre-fix case, contrasting inputs with distinct expected results or a targeted mutation. No separate mutation run per ordinary test is required.

| Stage | Checks |
| --- | --- |
| Implementation | Add or extend regression tests with the behavior, and run the affected files/rows at the smallest sufficient layer. Include callers, shared dependencies, actors and persisted invariants affected by the change, not only files whose names match the diff. |
| Checkpoint | Verify the whole affected area and the applicable static checks before reporting the checkpoint. Widen early for shared auth, schemas, fixtures, test-stack tooling or configuration whose impact is broad or uncertain. A checkpoint does not automatically require every suite. |
| Final regression | For bounded, low-risk changes, run the affected checks from the command table, including callers and relevant failure paths. Run a full regression for large or high-risk changes, broad or uncertain impact, or an explicit requirement. Apply the prose-only and Prettier-only exceptions below. |
| Correction after verification | Rerun checks the correction could invalidate. Reuse passing evidence only with a concrete dependency-based reason. Broad or uncertain changes require full regression. A later prose-only correction does not invalidate application results. |
| Docs-only | Run `npm run docs:check`; run `npm run docs:check:test` when the checker changed. Application suites, typecheck and build are not required locally for prose-only changes. CI still follows its own workflow. |

Full regression means unfiltered `npm test` and `npm run test:e2e`, root typecheck, lint and build, plus applicable API checks below. Run `npm run docs:check` whenever its inputs change. For bounded changes, keep static checks, build affected outputs when compilation, bundling, route generation or deployment artifacts are at issue, and explain why the selected tests cover the impact. If that boundary cannot be justified, run full regression.

A focused run may satisfy final verification only within the bounded case. State its scope and any omitted suites. Required checks must have current passing evidence before reporting readiness. Missing prerequisites and failures stay visible. Never waive Owner QA, approved acceptance or independent review.

Use the existing npm entry points with file/name/project filters for focused runs; `npm test` and `npm run test:e2e` retain their lock, target checks, writer settlement and audit even with filters. Do not invoke database Vitest or Playwright directly to avoid startup work. Automatic import-based selection alone does not cover route wiring, database policies or fixtures; select those from the affected contract.

### Prettier-only updates

An update that changes only the `prettier` version and its lockfile resolution uses `npm run format:check -- <paths>` on a bounded set of representative tracked files, without reformatting the repository. This is a local exception: application test suites, typecheck, lint and build are not required solely for that version update. If other dependencies, application/test code or executable configuration also change, apply their normal verification requirements. CI still follows its own workflow.

## Repeatability checks

When full regression is required, one passing run per suite is the default. Neither a writing test nor an automatic reset alone requires a second full run. The end-of-run audit already detects residue in the tables and columns it includes (Test stack).

- When changing fixture ownership/cleanup, seed/reset behavior or the test-stack lifecycle, verify the affected writing tests after a reset and again on the retained stack, without a forced reset between runs. Keep the commands' reset/no-reset and cleanup/audit outcomes. A second run that resets again does not prove retained-state repeatability; report that gap rather than claim it passed. Use focused repeats when the affected scope is bounded, and full repeats when it is shared or uncertain.
- Repeat for any additional acceptance check only with a named risk, scope and expected evidence. Audit-excluded sign-in/access timestamps are not evidence of a defect by themselves; if a changed contract depends on state outside the audit, assert that state directly rather than rely on another green run.
- To investigate an intermittent failure, preserve the first failure's log/trace and repeat the relevant scenario or suite under the suspected conditions. A rerun that passes does not erase the failure or establish its cause. Two green runs do not prove isolation or resolve a flake.

## Which command for which change

Use each applicable row. The Verification stages section determines whether to filter to affected cases or run full suites. Keep the root checks (`npx tsc --noEmit`, `npm run lint` with 0 problems) for any code change. They exclude `backend/`. For changes affecting the API, including shared schemas and build inputs, also run `npm run typecheck:api` and `npm run lint:api` (0 problems), and include `npm run build:api` in final regression. "Docker" means Docker Desktop running (the test commands start the test stack and reset it under Test stack themselves); "Chromium" means `npx playwright install chromium`.

| Change | Run | Needs |
| --- | --- | --- |
| Pure helper (`lib`, `__tests__/helpers`) | `npm run test:unit` | nothing |
| Client component logic (`app/**/_components`, `app/components`) | component test under `__tests__/unit/components/`; `npm run test:unit` | nothing |
| API route or guard (`backend/`) | an `api` row under `__tests__/api/` for each applicable guarantee, mutation checks under Verification stages, and a through-Next row in `api-topology.spec.ts` when the browser path matters; `npm test`, plus `npm run test:e2e` for affected browser or through-Next behavior | Docker, Chromium for E2E |
| Server action (`app/action`) | unit tests for pure logic; add/extend actor endpoint tests for applicable validation, permission and persistence guarantees, using the existing Playwright action/API fixture with scoped extensions as needed; `npm run test:e2e`; add `npm test` for distinct database boundaries | Docker, Chromium for E2E |
| RLS policy, grant or migration | `npm test`; the migration hash resets the test stack; use Repeatability checks for any repeat | Docker |
| Seed (`supabase/seed.sql`) | `npm test`, `npm run test:e2e` | Docker, Chromium |
| Page or UI flow | run affected tests by contract. Add or extend and run `npm run test:e2e` rows for integration or browser behavior that requires them. For isolated copy or styling, check the affected screen under `frontend-design`; justify residual manual checks (`frontend-workflow`) and preserve approved minima | Docker and Chromium when running E2E |
| E2E helper, fixture or env map (`__tests__/e2e`, `__tests__/helpers/e2e-env.ts`, `scripts/e2e`) | `npm run test:unit`, `npm run test:e2e` | Docker, Chromium |
| Dependency (`package.json`, `package-lock.json`); procedure per update type: [dependency-updates](../dependency-updates/SKILL.md) | keep static checks, build affected outputs and follow package-specific requirements. Run affected suites for demonstrably isolated updates and full regression for shared runtime or tooling impact. See Prettier-only updates above | Depends on affected suites |
| Docs only (`docs/`, `.claude/`, `AGENTS.md`, `CLAUDE.md`, `README.md`) | `npm run docs:check`; `npm run docs:check:test` when the checker changed | nothing |

## Running and reporting

- During implementation run the narrowest command that can detect the change, and say why when you run wider; complete Verification stages before final delivery. A targeted run is never called a full-suite run.
- For RLS prerequisites, see What exists. For resets and interrupted runs, see Test stack. Select repeats under Repeatability checks.
- The report separates automated results (command, files, test counts), applicable static and build checks, manual QA, and what is pending or limited by the environment. Never claim a check that did not run, and never report a skipped test as passed.
- Test files are type-checked by `next build` and `tsc`: run `npx tsc --noEmit`. New files add no lint problems. A session file or report under `__tests__/e2e/.auth/`, `test-results/` or `playwright-report/` is never committed.

## Resources

| Resource | Read when | Skip when |
| --- | --- | --- |
| [test-plan-and-known-bugs.md](references/test-plan-and-known-bugs.md) | starting an rls file, recording a known bug, or turning one into a normal test | a unit test of a pure function |
| [rls-test-design.md](references/rls-test-design.md) | writing or reviewing an rls test, changing the seed for one, or debugging a flaky run | a unit test |

## Checklist

- [ ] applicable guarantees map to assertions, layers, files and prerequisites; distinct boundaries covered without duplicate matrices
- [ ] final verification scope is justified, reused results remain valid, and repeats name their risk and reset/no-reset evidence
- [ ] applicable allowed and denied paths covered; hidden rows proven to exist before an empty result
- [ ] names state actor, condition and outcome; matrix IDs and known-bug IDs follow the naming rule
- [ ] safe target (test stack, not dev), owned data, failure cleanup and the unclean/audit outcome verified; detection limits stated
- [ ] residual manual checks have reasons; Owner acceptance and approved feature minima retained
- [ ] the report states exactly which commands ran and which checks did not
