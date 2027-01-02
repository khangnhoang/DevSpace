import { readFile } from "node:fs/promises";
import type pg from "pg";
import { expect } from "vitest";
import { IDS, withPg } from "./helpers";

// TM-U15 AC11: the restriction on exercises, its inverse and its snapshot guard, each replayed in a transaction that
// is rolled back.

const name = "20270102133833_tm_u15_close_exercise_access";

async function sql(path: string) {
  const text = await readFile(
    new URL(`../../supabase/${path}`, import.meta.url),
    "utf8",
  );
  return text.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
}
const up = () => sql(`migrations/${name}.sql`);
const down = () => sql(`rollbacks/${name}.down.sql`);

async function run(client: pg.Client, text: string) {
  await client.query(text);
  // The migration empties search_path for its own transaction; the catalog reads below need the session's again.
  await client.query("reset search_path");
}

async function state(client: pg.Client) {
  const security = await client.query(
    `select relrowsecurity as enabled, relforcerowsecurity as forced, pg_get_userbyid(relowner) as owner
     from pg_class where oid = 'public.exercises'::regclass`,
  );
  const policies = await client.query(
    `select policyname, permissive, roles::text, cmd, regexp_replace(qual, '\\s+', ' ', 'g') as qual,
            regexp_replace(with_check, '\\s+', ' ', 'g') as with_check
     from pg_policies where schemaname = 'public' and tablename = 'exercises' order by policyname collate "C"`,
  );
  const acls = await client.query(
    `select c.relname as key, array(select a::text from unnest(c.relacl) a order by a::text collate "C") as acl
       from pg_class c where c.oid in ('public.exercises'::regclass, 'public.exercises_id_seq'::regclass)
     union all
     select 'exercises.' || attname, array(select a::text from unnest(attacl) a order by a::text collate "C")
       from pg_attribute where attrelid = 'public.exercises'::regclass and attacl is not null`,
  );
  return {
    security: security.rows,
    policies: policies.rows,
    acls: Object.fromEntries(acls.rows.map((row) => [row.key, row.acl])),
  };
}

const ADMIN_ROW =
  "(auth.uid() IN ( SELECT profiles.id FROM profiles WHERE (profiles.role = 'admin'::text)))";
const policy = (
  policyname: string,
  cmd: string,
  qual: string | null,
  with_check: string | null = null,
) => ({
  policyname,
  permissive: "PERMISSIVE",
  roles: "{authenticated}",
  cmd,
  qual,
  with_check,
});
const expected = (
  select: ReturnType<typeof policy>,
  clients: { table: string[]; sequence: string[] },
) => ({
  security: [{ enabled: true, forced: false, owner: "postgres" }],
  policies: [
    policy("Admins can delete exercises", "DELETE", ADMIN_ROW),
    policy("Admins can insert exercises", "INSERT", null, ADMIN_ROW),
    policy("Admins can update exercises", "UPDATE", ADMIN_ROW),
    select,
  ],
  acls: {
    exercises: [
      ...clients.table,
      "postgres=arwdDxtm/postgres",
      "service_role=arwdDxtm/postgres",
    ],
    exercises_id_seq: [
      ...clients.sequence,
      "postgres=rwU/postgres",
      "service_role=rwU/postgres",
    ],
    ...Object.fromEntries(
      [
        "id",
        "lesson_id",
        "question",
        "option_a",
        "option_b",
        "option_c",
        "option_d",
        "correct_answer",
      ].map((column) => [`exercises.${column}`, ["devspace_api=r/postgres"]]),
    ),
  },
});
const RESTRICTED = expected(
  policy("exercises_select_admin", "SELECT", "is_admin()"),
  { table: ["authenticated=arwd/postgres"], sequence: [] },
);
// As read from hosted before this migration.
const OPEN = expected(
  policy(
    "exercises_select_enrolled_or_admin",
    "SELECT",
    "(is_admin() OR (EXISTS ( SELECT 1 FROM (lessons l JOIN enrollments e ON ((e.course_id = l.course_id))) WHERE ((l.id = exercises.lesson_id) AND (e.user_id = ( SELECT auth.uid() AS uid))))))",
  ),
  {
    table: ["anon=arwdDxtm/postgres", "authenticated=arwdDxtm/postgres"],
    sequence: ["anon=rwU/postgres", "authenticated=rwU/postgres"],
  },
);

// Effective privileges, so a grant through PUBLIC or a role membership counts as well as a direct one.
export async function exercisePrivileges() {
  return withPg(
    async (client) =>
      (
        await client.query(`select r.rolname as role,
      array(select p from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
            where has_table_privilege(r.oid, 'public.exercises', p)) as "table",
      has_any_column_privilege(r.oid, 'public.exercises', 'SELECT,INSERT,UPDATE,REFERENCES') as "column",
      has_sequence_privilege(r.oid, 'public.exercises_id_seq', 'USAGE,SELECT,UPDATE') as "sequence"
      from pg_roles r where r.rolname in ('anon', 'authenticated') order by 1`)
      ).rows,
  );
}

async function studentReads(client: pg.Client) {
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: IDS.student, role: "authenticated" }),
  ]);
  const { rows } = await client.query(
    "select id::int from public.exercises order by id",
  );
  await client.query("reset role");
  return rows.map((row) => row.id);
}

export async function proveExerciseAccessRollback() {
  await withPg(async (client) => {
    expect(await state(client)).toEqual(RESTRICTED);
    await client.query("begin");
    try {
      expect(await studentReads(client)).toEqual([]);
      await run(client, await down());
      expect(await state(client)).toEqual(OPEN);
      expect(await studentReads(client)).toEqual([1, 2]);
      await run(client, await up());
      expect(await state(client)).toEqual(RESTRICTED);
      expect(await studentReads(client)).toEqual([]);
    } finally {
      await client.query("rollback");
    }
    expect(await state(client)).toEqual(RESTRICTED);
  });
}

const POLICY = "TM-U15 exercise policies differ from the reviewed snapshot";
const GRANT = "TM-U15 exercise privileges differ from the reviewed snapshot";
export const EXERCISE_DRIFTS: [string, string, string][] = [
  [
    "an extra SELECT policy",
    "create policy drift on public.exercises for select using (true)",
    POLICY,
  ],
  [
    "a changed select policy",
    `alter policy "exercises_select_enrolled_or_admin" on public.exercises using (true)`,
    POLICY,
  ],
  [
    "a widened admin insert policy",
    `alter policy "Admins can insert exercises" on public.exercises with check (true)`,
    POLICY,
  ],
  [
    "an admin update policy open to PUBLIC",
    `alter policy "Admins can update exercises" on public.exercises to public`,
    POLICY,
  ],
  [
    "a missing admin delete policy",
    `drop policy "Admins can delete exercises" on public.exercises`,
    POLICY,
  ],
  [
    "row security switched off",
    "alter table public.exercises disable row level security",
    POLICY,
  ],
  [
    "row security forced",
    "alter table public.exercises force row level security",
    POLICY,
  ],
  [
    "a changed table grant",
    "revoke delete on public.exercises from anon",
    GRANT,
  ],
  [
    "a table grant to PUBLIC",
    "grant select on public.exercises to public",
    GRANT,
  ],
  [
    "a column grant to a client role",
    "grant select (correct_answer) on public.exercises to authenticated",
    GRANT,
  ],
  [
    "a wider API column grant",
    "grant select (explanation) on public.exercises to devspace_api",
    GRANT,
  ],
  [
    "a changed sequence grant",
    "revoke usage on sequence public.exercises_id_seq from authenticated",
    GRANT,
  ],
];

export async function proveExerciseAccessRefuses(
  drift: string,
  message: string,
) {
  await withPg(async (client) => {
    await client.query("begin");
    try {
      await run(client, await down());
      await client.query(drift);
      await expect(client.query(await up())).rejects.toMatchObject({
        code: "P0001",
        message,
      });
    } finally {
      await client.query("rollback");
    }
  });
}
