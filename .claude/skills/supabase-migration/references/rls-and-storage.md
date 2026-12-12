# RLS, grants and Storage

Read this when changing or reviewing a policy, a permission helper, a grant, a bucket or Storage access. The core rules are in `SKILL.md`.

## RLS

- Inspect the existing policies and helpers first (`public.is_admin()` and others in the snapshot); reuse a helper that expresses the same boundary. Use the real definitions, not assumed names.
- For each [policy command](https://www.postgresql.org/docs/17/sql-createpolicy.html), use only `USING` for `SELECT` and `DELETE` (existing rows), only `WITH CHECK` for `INSERT` (new rows), and write both explicitly for `UPDATE` and `ALL`. For `UPDATE` and `ALL`, omitting `WITH CHECK` reuses `USING` for the new row, so an UPDATE policy with `USING (auth.uid() = user_id or admin)` and no `with_check` stops a regular user from handing the row to someone else, but still lets them change other columns (for example a comment could move to another `lesson_id`) and lets an admin change `user_id`. Add an immutability trigger for columns that must never change.
- An INSERT policy that checks only a related fact (enrollment) without `user_id = auth.uid()` lets a user write as someone else.
- Permissive policies on the same command are OR-ed. Replacing a policy means dropping the old one by exact name.
- Test an allowed and a denied actor for each command. Consider anon, a learner who has not enrolled, an enrolled learner, the owner of the row, another user and admin.
- Do not make a policy broader than the contract. Public data exposed through a view or column grant must be named and justified.

## Grants

- Grants are a second boundary under RLS. Check table-level and column-level grants for `anon` and `authenticated` in the snapshot before relying on a policy.
- Column-level restriction: revoke the table-level privilege, then grant the allowed columns (a column revoke does nothing while the table grant exists). Writes keep working only if their grants are untouched, so say so in the migration.
- New views and functions start with default privileges that include writes; revoke first, grant explicitly. See the traps in `SKILL.md`.

## Storage

- Inspect the bucket's policies and the upload code before changing access. Keep owner and admin checks.
- Public read only when the product needs public URLs. Do not trust a client-sent bucket name or path; prefer server-generated paths for sensitive uploads. A policy that lets any signed-in user write any path is a gap: tie a non-admin's writes to a folder named by their own user id, and test a denied path.

## Verification details

For each RLS or grant change: allowed role, denied role, allowed and denied path per command including the applicable predicates, ownership and admin cases, and private or removed rows where relevant. Write them as RLS tests in `__tests__/rls` (`test-quality-strategy`) and run `npm test` on the test stack before any hosted step. Main's hosted postflight stays: simulated-role SQL or REST calls on the hosted database after approval, `pending` until then.
