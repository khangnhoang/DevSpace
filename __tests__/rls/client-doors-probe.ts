import { expect } from "vitest";
import { IDS, withPg } from "./helpers";
import {
  clientDoorsSql,
  noteAcls,
  profileCatalog,
} from "./profile-write-probe";
import type pg from "pg";

// TM-U14 AC11: the restriction, its inverse and its snapshot guard, each replayed in a transaction that is rolled back.

const inTransaction = (sql: string) =>
  sql.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");

async function run(client: pg.Client, sql: string) {
  await client.query(inTransaction(sql));
  // The migration empties search_path for its own transaction; the catalog reads below need the session's again.
  await client.query("reset search_path");
}

async function state(client: pg.Client) {
  return {
    profiles: await profileCatalog(client),
    notes: await noteAcls(client),
  };
}

// Effective privileges, so a grant through PUBLIC or a role membership counts as well as a direct one.
async function noteAccess(client: pg.Client) {
  return (
    await client.query(`select r.rolname as role,
      has_table_privilege(r.oid, 'public.notes', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') as "table",
      has_any_column_privilege(r.oid, 'public.notes', 'SELECT,INSERT,UPDATE,REFERENCES') as "column",
      has_sequence_privilege(r.oid, 'public.notes_id_seq', 'USAGE,SELECT,UPDATE') as "sequence"
      from pg_roles r where r.rolname in ('anon', 'authenticated') order by 1`)
  ).rows;
}

// The rows a learner reads, and how many an update without a WHERE changes: such an update reads no column, so the
// SELECT policy does not apply and only the UPDATE policies hold it back.
async function learnerReach(client: pg.Client) {
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: IDS.learner, role: "authenticated" }),
  ]);
  const { rows } = await client.query("select id from public.profiles");
  const update = await client.query(
    "update public.profiles set full_name = 'must not persist'",
  );
  await client.query("reset role");
  return { read: rows.map((row) => row.id), updated: update.rowCount };
}

// The learner's own update no longer reaches the role trigger (H1) once the restriction is in place, so the trigger is
// probed with the restriction undone, and disabled once to prove that it is what refuses.
async function roleRaise(client: pg.Client) {
  await client.query("savepoint role_raise");
  try {
    await client.query("set local role authenticated");
    const { rowCount } = await client.query(
      "update public.profiles set role = 'admin' where id = $1",
      [IDS.learner],
    );
    return { updated: rowCount };
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    return { code, message };
  } finally {
    await client.query("rollback to savepoint role_raise");
  }
}

async function proveRoleTrigger(client: pg.Client) {
  expect(await roleRaise(client)).toEqual({
    code: "42501",
    message: "not allowed to change profiles.role",
  });
  await client.query("savepoint without_trigger");
  await client.query(
    "alter table public.profiles disable trigger prevent_role_escalation",
  );
  expect(await roleRaise(client)).toEqual({ updated: 1 });
  await client.query("rollback to savepoint without_trigger");
}

const access = (granted: boolean) =>
  ["anon", "authenticated"].map((role) => ({
    role,
    table: granted,
    column: granted,
    sequence: granted,
  }));

const names = (policies: unknown[], cmd: string) =>
  (policies as { policyname: string; cmd: string }[])
    .filter((policy) => policy.cmd === cmd)
    .map((policy) => policy.policyname);

export async function proveClientDoorsRollback() {
  const { up, down } = await clientDoorsSql();
  await withPg(async (client) => {
    const committed = await state(client);
    expect(await noteAccess(client)).toEqual(access(false));
    expect(names(committed.profiles.policies, "ALL")).toEqual([]);
    expect(names(committed.profiles.policies, "SELECT")).toEqual([
      "profiles_select_admin",
    ]);
    expect(names(committed.profiles.policies, "UPDATE")).toEqual([
      "Admins can update any profile",
    ]);
    await client.query("begin");
    try {
      expect(await learnerReach(client)).toEqual({ read: [], updated: 0 });
      await run(client, down);
      const previous = await state(client);
      expect(await noteAccess(client)).toEqual(access(true));
      expect(await learnerReach(client)).toEqual({
        read: [IDS.learner],
        updated: 1,
      });
      await proveRoleTrigger(client);
      // The exact policies recorded from hosted before this migration.
      expect(
        (previous.profiles.policies as { policyname: string }[]).filter(
          ({ policyname }) =>
            [
              "Users can update own profile or Admin",
              "profiles_select_self_or_admin",
            ].includes(policyname),
        ),
      ).toEqual([
        {
          policyname: "Users can update own profile or Admin",
          permissive: "PERMISSIVE",
          roles: "{public}",
          cmd: "UPDATE",
          qual: "((auth.uid() = id) OR is_admin())",
          with_check: null,
        },
        {
          policyname: "profiles_select_self_or_admin",
          permissive: "PERMISSIVE",
          roles: "{authenticated}",
          cmd: "SELECT",
          qual: "((id = auth.uid()) OR is_admin())",
          with_check: null,
        },
      ]);
      const changed = [
        "Users can update own profile or Admin",
        "profiles_select_admin",
        "profiles_select_self_or_admin",
      ];
      const unrelated = (policies: unknown[]) =>
        (policies as { policyname: string }[]).filter(
          ({ policyname }) => !changed.includes(policyname),
        );
      expect({
        ...previous.profiles,
        policies: unrelated(previous.profiles.policies),
      }).toEqual({
        ...committed.profiles,
        policies: unrelated(committed.profiles.policies),
      });
      expect(previous.notes).toEqual({
        ...committed.notes,
        notes: [
          "anon=arwdDxtm/postgres",
          "authenticated=arwdDxtm/postgres",
          ...committed.notes.notes,
        ].sort(),
        notes_id_seq: [
          "anon=rwU/postgres",
          "authenticated=rwU/postgres",
          ...committed.notes.notes_id_seq,
        ].sort(),
      });
      await run(client, up);
      expect(await state(client)).toEqual(committed);
    } finally {
      await client.query("rollback");
    }
    expect(await state(client)).toEqual(committed);
  });
}

const POLICY = "TM-U14 profile policies differ from the reviewed snapshot";
const GRANT = "TM-U14 note privileges differ from the reviewed snapshot";
export const CLIENT_DOOR_DRIFTS: [string, string, string][] = [
  [
    "an extra SELECT policy",
    "create policy drift on public.profiles for select using (true)",
    POLICY,
  ],
  [
    "an extra policy for ALL",
    "create policy drift on public.profiles for all using (true)",
    POLICY,
  ],
  [
    "an extra UPDATE policy",
    "create policy drift on public.profiles for update using (true)",
    POLICY,
  ],
  [
    "a widened admin UPDATE policy",
    `alter policy "Admins can update any profile" on public.profiles using (true)`,
    POLICY,
  ],
  [
    "row security switched off on profiles",
    "alter table public.profiles disable row level security",
    POLICY,
  ],
  [
    "a changed self policy",
    `alter policy "profiles_select_self_or_admin" on public.profiles using (true)`,
    POLICY,
  ],
  ["a changed note grant", "revoke delete on public.notes from anon", GRANT],
  ["a note grant to PUBLIC", "grant select on public.notes to public", GRANT],
  [
    "a note column grant to a client role",
    "grant select (content) on public.notes to authenticated",
    GRANT,
  ],
];

export async function proveClientDoorsRefuse(drift: string, message: string) {
  const { up, down } = await clientDoorsSql();
  await withPg(async (client) => {
    await client.query("begin");
    try {
      await run(client, down);
      await client.query(drift);
      await expect(client.query(inTransaction(up))).rejects.toMatchObject({
        code: "P0001",
        message,
      });
    } finally {
      await client.query("rollback");
    }
  });
}
