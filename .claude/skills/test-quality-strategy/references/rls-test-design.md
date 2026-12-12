# RLS test design

Read this when you write or review an rls test, change the seed for one, or debug a flaky run. Skip it for a unit test.

## Actors and requests

- Send the request under test as the actor, through the local API with `@supabase/supabase-js`: `anon` (no session), `learner`, `student`, `admin` from `__tests__/rls/helpers.ts`. Each actor signs in once per run in the global setup (the local Auth limit is 30 sign-ins per 5 minutes); a test never signs in again.
- A sign-up test, which is the one case that needs a client without a shared session, uses `newAnonClient()`: `signUp` keeps the new session in memory even with sessions off, and a shared client would then send that user's token. Delete the user afterwards, even on failure.
- A function that returns `trigger` cannot be called through the API; read the catalog through `withPg` (for example `has_function_privilege`).

## The service role

`fixtures` (service role) bypasses RLS. Use it only to prepare fixtures, to read state back and prove a write did or did not happen, and to clean up. It never sends the request under test; a test that passes because the service role did the work tests nothing. Wrap fixture queries in `must(...)` so a failed setup, read-back or cleanup fails the test.

## Reading results

- A denied write asserts `expectDenied(error)`, which requires code `42501` (RLS or privilege), then reads the table back through `fixtures` to prove nothing was written. A constraint error (`23505`, `23503`) never counts as a denial: PostgreSQL evaluates applicable `WITH CHECK` expressions before constraints. A constraint failure does not prove a permission denial.
- For a policy-filtered `update` or `delete`, assert no error. Expect `data` to equal `[]` only when requesting a list of returned rows with `.select()`. With or without returned rows, verify through `fixtures` that the target existed before the write and remains unchanged afterwards.
- Distinguish a missing column grant (`42501`) from a missing column. Assert the error for the actual query: selecting an undefined column in SQL yields `42703`, while a missing column in the PostgREST `columns` parameter yields `PGRST204`.
- A select that must return nothing first proves, through `fixtures`, that the hidden rows exist. Otherwise an empty seed passes for the wrong reason.
- Add `.select()` to a write only when the actor may read the row back. PostgREST reports a denied read-back of the new row as an insert error (`42501`), which looks like a denied insert. When the actor cannot read the row, insert without returning and verify through `fixtures`.

## Data and cleanup

- Apply [Test data](../SKILL.md#test-data) before writes, cleanup or reset. Start/finish a fixture scope around each mutable test. `ownedInsert` reserves its exact selector before invoking the actor request and adopts IDs through service-role read-back, even without returning. Shared `rls-test` text is never a cleanup selector by itself.
- Restore changed seed rows and remove owned additions even on failure; restore a changed seed row before removing additions so cleanup cannot delete it. New/changed tests track owned IDs or run-scoped resources and verify unrelated rows survive; never delete solely by the shared `rls-test` marker. Never delete or reuse a seed id except to restore it.
- A table whose id is `GENERATED ALWAYS AS IDENTITY` (read the baseline and the migrations under `supabase/migrations/` for which) takes explicit seed ids only with `overriding system value`; move the sequence past the seed ids. A table that is unique on user and course turns a seeded duplicate row into a `23505` instead of the policy result under test.
- Before changing a seed field, acquire only the affected fields with its required baseline check; cleanup restores and verifies the captured values. A probe that must delete uses an owned temporary row and checks that the seed row's identity and timestamp stay unchanged. After a killed run the next `npm test` stops the dead run's writers and resets the test database (Test stack in the strategy skill). A second-run failure or the end-of-run audit can expose residue, but a green run does not prove isolation.
- Comment UPDATE always advances `updated_at`; mutable comment cases use owned temporary comments and assert the full seed comment stays unchanged. A field-restoration probe uses an owned comment with a stable creation selector, since restoring content cannot restore the trigger timestamp.

## Adding a test for a policy or grant change

1. Name the actor, the command (select, insert, update, delete) and the applicable policy predicates or grants.
2. Test allowed and denied paths for each changed command wherever those paths exist. Distinguish anon, unenrolled and enrolled learners, owner, other user and admin where their access differs. If all affected actors are denied, explain why no positive case exists for that command and verify each distinct denial. Check any retained access separately.
3. Choose stable invented seed data or temporary owned fixtures under Test data, then run the affected tests through `npm test` under [Verification stages](../SKILL.md#verification-stages). The command resets the test stack when the migrations or seed changed; select any repeated run under [Repeatability checks](../SKILL.md#repeatability-checks), not automatically because an rls test changed.
4. Check the test fails when the policy is broken, for example by loosening it in the migration under test and restoring it afterwards; the changed migration hash makes the next `npm test` reset the test stack, so no manual SQL on a stack is needed.
