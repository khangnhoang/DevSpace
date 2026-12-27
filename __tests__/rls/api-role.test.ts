// Test plan
// Goal: devspace_api has only the reviewed privileges at each migration boundary.
// Layer: rls (a real login as the role, and catalog reads on the test stack).
// Subject: migration 20261108143215_devspace_api (TM-U3, ADR 0008 D7) and its rollback.
// Allowed paths: login, read across RLS, and use the grants enumerated below.
// Denied paths: unlisted reads and writes, CREATE TABLE and ALTER TABLE in public.
//   TM-U14 adds note reads, inserts and deletes and own-profile fields (API-R4, R13, R18–R20).
//   TM-U15 adds the quiz_answers table and the exercise columns of the quiz in migration
//   20261227182509_tm_u15_api_quiz_grading (API-R4, R13, R14, R21–R25). R24 and R25 commit rows of an owned fixture.
// Invariants: effective privileges read from the catalog for public, auth and storage; the rollback is replayed
//   inside a transaction that is rolled back, so the committed state never changes. The migration touches no object it
//   does not grant on (API-R9, API-R8) and stops on a privilege or an owned object it does not manage (API-R7, API-R10).
//   TM-U5 adds column grants on lessons, enrollments and exercises in migration 20261128110449_tm_u5_api_learn_read
//   (API-R14, API-R15); undoHomeGrants undoes them first.
//   TM-U13 adds column grants for enrollment, progress, the admin notifications and the dashboard in migration
//   20261208120314_tm_u13_api_enrollment_progress (API-R16, API-R17); undoHomeGrants undoes them before TM-U5's.
//   TM-U4 (first slice) adds column grants on courses and lessons in migration 20261109145730_tm_u4_api_home_course_read
//   (API-R11, API-R12). The replays of the TM-U3 migration and rollback (API-R5 to API-R10) start from a state where
//   those grants are undone inside their own transaction (`undoHomeGrants`): replaying TM-U3 on top of them would stop
//   on the new grants, and its rollback's DROP ROLE would refuse, so a "stops" row could pass for the wrong reason.
// Known bugs: none.
import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import {
  API_ROLE,
  API_ROLE_LOCAL_PASSWORD,
  apiDatabaseUrl,
} from "../helpers/api-role";
import { admitted } from "../helpers/fixture-ownership";
import {
  admin,
  anon,
  expectDenied,
  finishFixtureScope,
  fixtures,
  fixtureScope,
  IDS,
  must,
  ownedInsert,
  startFixtureScope,
  student,
  withPg,
} from "./helpers";

const stack = inject("localStack");
const migration = "20261108143215_devspace_api";
const homeMigration = "20261109145730_tm_u4_api_home_course_read";
const detailMigration = "20261110101429_tm_u4_api_course_detail_reviews";
const learnMigration = "20261128110449_tm_u5_api_learn_read";
const progressMigration = "20261208120314_tm_u13_api_enrollment_progress";
const notesMigration = "20261212171746_tm_u14_api_notes_profile";
const closeMigration = "20261225095001_tm_u14_close_notes_profile_doors";
const quizMigration = "20261227182509_tm_u15_api_quiz_grading";
const noteInsert = [
  "content",
  "lesson_id",
  "request_id",
  "timestamp",
  "user_id",
];
const profileRead = ["avatar_url", "dob", "gender", "province"];
const profileUpdate = [...profileRead, "full_name"];

const HOME_COURSE_COLUMNS = [
  "description",
  "id",
  "image_url",
  "name",
  "price",
  "slug",
];
const HOME_LESSON_COLUMNS = ["course_id", "id", "slug"];
const DETAIL_COLUMNS = {
  chapters: ["course_id", "id", "order_index", "title"],
  courses: ["instructor_id"],
  instructors: ["bio", "id", "job_title", "user_id"],
  lessons: ["chapter_id", "has_video", "title", "word_count"],
  profile_cards: ["avatar_url", "full_name", "id"],
  reviews: ["content", "course_id", "created_at", "id", "rating", "user_id"],
};

// TM-U5 (AC7): exactly these columns, and nothing else on these three tables.
const LEARN_COLUMNS = {
  enrollments: ["course_id", "user_id"],
  exercises: ["lesson_id"],
  lessons: ["content", "created_at", "order_index", "video_url"],
};

// TM-U13 (AC11): exactly these columns are added. SELECT and INSERT are listed apart, because the rows below assert
// each privilege kind on its own; no UPDATE, DELETE or table privilege is granted.
const PROGRESS_SELECT = {
  enrollments: ["created_at"],
  profiles: ["full_name"],
  user_progress: ["completed_at", "lesson_id", "user_id"],
};
const PROGRESS_INSERT = {
  enrollments: ["course_id", "user_id"],
  notifications: [
    "actor_id",
    "link",
    "message",
    "receiver_id",
    "title",
    "type",
  ],
  user_progress: ["lesson_id", "user_id"],
};

// TM-U15 (AC10): the quiz columns of exercises (explanation is granted to nobody new) and what the grading upsert names.
const QUIZ_EXERCISE_COLUMNS = [
  "correct_answer",
  "id",
  "option_a",
  "option_b",
  "option_c",
  "option_d",
  "question",
];
const QUIZ_SELECT = {
  exercises: QUIZ_EXERCISE_COLUMNS,
  quiz_answers: ["attempts", "exercise_id", "solved_at", "user_id"],
};
const QUIZ_INSERT = ["exercise_id", "last_answer", "solved_at", "user_id"];
const QUIZ_UPDATE = ["attempts", "last_answer", "solved_at", "updated_at"];

const qualified = (columns: Record<string, string[]>, prefix = "") =>
  Object.entries(columns)
    .flatMap(([table, names]) =>
      names.map((name) => `${prefix}${table}.${name}`),
    )
    .sort();

// Functions of public, auth and storage that devspace_api can execute through PUBLIC, recorded on the local stack
// (CLI 2.121.0 images). A difference is a change of effective privilege: read it before editing this list.
const EXECUTABLE_THROUGH_PUBLIC = [
  "auth.email()",
  "auth.jwt()",
  "auth.role()",
  "auth.uid()",
  "public.is_admin()",
  "public.prevent_role_escalation()",
  "public.update_updated_at_column()",
  "storage.allow_any_operation(expected_operations text[])",
  "storage.allow_only_operation(expected_operation text)",
  "storage.can_insert_object(bucketid text, name text, owner uuid, metadata jsonb)",
  "storage.enforce_bucket_lifecycle_service_role()",
  "storage.enforce_bucket_name_length()",
  "storage.enforce_versioning_status_transition()",
  "storage.extension(name text)",
  "storage.filename(name text)",
  "storage.foldername(name text)",
  "storage.get_common_prefix(p_key text, p_prefix text, p_delimiter text)",
  "storage.get_size_by_bucket(noncurrent_versions text, delete_markers text)",
  "storage.list_multipart_uploads_with_delimiter(bucket_id text, prefix_param text, delimiter_param text, max_keys integer, next_key_token text, next_upload_token text, raw_prefix_param text)",
  "storage.list_objects_with_delimiter(_bucket_id text, prefix_param text, delimiter_param text, max_keys integer, start_after text, next_token text, sort_order text, noncurrent_versions text, delete_markers text, next_token_archived_at timestamp with time zone, next_token_version text)",
  "storage.operation()",
  "storage.protect_bucket_control_columns()",
  "storage.protect_delete()",
  "storage.search(prefix text, bucketname text, limits integer, levels integer, offsets integer, search text, sortcolumn text, sortorder text, noncurrent_versions text, delete_markers text)",
  "storage.search_by_timestamp(p_prefix text, p_bucket_id text, p_limit integer, p_level integer, p_start_after text, p_sort_order text, p_sort_column text, p_sort_column_after text, noncurrent_versions text, delete_markers text, p_start_after_version text)",
  "storage.search_v2(prefix text, bucket_name text, limits integer, levels integer, start_after text, sort_order text, sort_column text, sort_column_after text, noncurrent_versions text, delete_markers text, start_after_archived_at timestamp with time zone, start_after_version text, start_after_is_continuation boolean)",
  "storage.update_updated_at_column()",
];

const PAYMENT_FUNCTIONS = [
  "create_pending_payment",
  "apply_payment_coupon",
  "close_pending_payment",
  "approve_payment",
];

async function asApi<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({
    connectionString: apiDatabaseUrl(stack.dbUrl),
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function refused(client: pg.Client, sql: string) {
  const error = await client.query(sql).then(
    () => null,
    (caught: { code?: string; message?: string }) => caught,
  );
  expect(error, `${sql} should be refused`).not.toBeNull();
  expect(error?.code, `${sql}: ${error?.message}`).toBe("42501");
}

function withoutTransaction(sql: string) {
  return sql.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
}

async function readBody(folder: "migrations" | "rollbacks", name: string) {
  return withoutTransaction(
    await readFile(
      new URL(`../../supabase/${folder}/${name}`, import.meta.url),
      "utf8",
    ),
  );
}

const homeUp = () => readBody("migrations", `${homeMigration}.sql`);
const homeDown = () => readBody("rollbacks", `${homeMigration}.down.sql`);
const detailUp = () => readBody("migrations", `${detailMigration}.sql`);
const detailDown = () => readBody("rollbacks", `${detailMigration}.down.sql`);
const learnUp = () => readBody("migrations", `${learnMigration}.sql`);
const learnDown = () => readBody("rollbacks", `${learnMigration}.down.sql`);
const progressUp = () => readBody("migrations", `${progressMigration}.sql`);
const progressDown = () =>
  readBody("rollbacks", `${progressMigration}.down.sql`);
const notesDown = () => readBody("rollbacks", `${notesMigration}.down.sql`);
const notesUp = () => readBody("migrations", `${notesMigration}.sql`);
const quizDown = () => readBody("rollbacks", `${quizMigration}.down.sql`);
const quizUp = () => readBody("migrations", `${quizMigration}.sql`);
const closeDown = () => readBody("rollbacks", `${closeMigration}.down.sql`);

async function homeColumns(owner: pg.Client) {
  return (
    await owner.query(
      `select c.relname || '.' || a.attname as column
       from pg_attribute a join pg_class c on c.oid = a.attrelid
       where c.relnamespace = 'public'::regnamespace and c.relname in ('courses', 'lessons')
         and a.attnum > 0 and not a.attisdropped
         and has_column_privilege($1, c.oid, a.attnum, 'SELECT,INSERT,UPDATE,REFERENCES')
       order by 1`,
      [API_ROLE],
    )
  ).rows.map((row) => row.column as string);
}

// The state the TM-U3 migration was written for: TM-U4's column grants are undone, in the caller's transaction. It
// checks both ends, so a rollback that stopped working or a committed state that lost the grants fails here, not in
// a replay that would then prove something else.
async function undoHomeGrants(owner: pg.Client) {
  await owner.query(await quizDown());
  await owner.query(await notesDown());
  await owner.query(await progressDown());
  await owner.query(await learnDown());
  await owner.query(await detailDown());
  expect(
    (await homeColumns(owner)).length,
    "the committed state holds the TM-U4 grants before they are undone",
  ).toBe(HOME_COURSE_COLUMNS.length + HOME_LESSON_COLUMNS.length);
  await owner.query(await homeDown());
  expect(
    await homeColumns(owner),
    "no grant on courses or lessons remains once TM-U4's rollback ran",
  ).toEqual([]);
}

describe("devspace_api role", () => {
  it("[API-R1] has the reviewed attributes, no membership, and can log in with the local seed password", async () => {
    await withPg(async (owner) => {
      const attributes = await owner.query(
        `select rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
         from pg_roles where rolname = $1`,
        [API_ROLE],
      );
      expect(attributes.rows).toEqual([
        {
          rolcanlogin: true,
          rolsuper: false,
          rolbypassrls: true,
          rolcreaterole: false,
          rolcreatedb: false,
          rolreplication: false,
        },
      ]);
      const memberships = await owner.query(
        "select count(*)::int as n from pg_auth_members where member = $1::regrole",
        [API_ROLE],
      );
      expect(memberships.rows[0].n).toBe(0);
    });
    await asApi(async (client) => {
      expect(
        (await client.query("select current_user as name")).rows[0].name,
      ).toBe(API_ROLE);
    });
  });

  it("[API-R2] reads profiles.id and profiles.role of every row regardless of RLS", async () => {
    const hiddenFromRlsRoles = await withPg(async (owner) => {
      await owner.query("begin");
      try {
        // authenticated without claims is the control: RLS hides every profile from a role that does not bypass it.
        await owner.query("set local role authenticated");
        return (
          await owner.query("select count(*)::int as n from public.profiles")
        ).rows[0].n as number;
      } finally {
        await owner.query("rollback");
      }
    });
    const total = await withPg(
      async (owner) =>
        (await owner.query("select count(*)::int as n from public.profiles"))
          .rows[0].n as number,
    );
    expect(
      total,
      "the seed holds profiles, so an empty answer cannot pass",
    ).toBeGreaterThanOrEqual(3);
    expect(
      hiddenFromRlsRoles,
      "RLS should hide the profiles from a non-bypass role",
    ).toBe(0);

    await asApi(async (client) => {
      const rows = (await client.query("select id, role from public.profiles"))
        .rows;
      expect(rows).toHaveLength(total);
      expect(
        rows.every(
          (row) =>
            typeof row.id === "string" && ["user", "admin"].includes(row.role),
        ),
      ).toBe(true);
    });
  });

  it("[API-R3] is refused on private columns, unrelated tables, protected writes and DDL in public", async () => {
    await asApi(async (client) => {
      await refused(client, "select email from public.profiles");
      await refused(client, "select * from public.profiles");
      await refused(client, "select id from public.enrollments");
      await refused(client, "select * from public.enrollments");
      await refused(client, "select id from public.payments");
      await refused(client, "select id from auth.users");
      await refused(client, "select id from storage.objects");
      await refused(client, "update public.profiles set role = 'admin'");
      await refused(
        client,
        "insert into public.profiles (id) values (gen_random_uuid())",
      );
      await refused(client, "delete from public.profiles");
      await refused(client, "truncate public.profiles");
      await refused(client, "create table public.devspace_api_probe (id int)");
      await refused(
        client,
        "alter table public.profiles add column devspace_api_probe int",
      );
      await refused(
        client,
        "create function public.devspace_api_probe() returns int language sql as 'select 1'",
      );
    });
  });

  it("[API-R4] holds no other privilege in the catalog: columns, tables, sequences, schemas, database, payment functions", async () => {
    await withPg(async (owner) => {
      const columns = await owner.query(
        `select n.nspname || '.' || c.relname || '.' || a.attname as column
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'v', 'm', 'p', 'f')
           and a.attnum > 0 and not a.attisdropped
           and has_column_privilege($1, c.oid, a.attnum, 'SELECT')
         order by 1`,
        [API_ROLE],
      );
      expect(columns.rows.map((row) => row.column)).toEqual(
        [
          ...HOME_COURSE_COLUMNS.map((column) => `public.courses.${column}`),
          ...HOME_LESSON_COLUMNS.map((column) => `public.lessons.${column}`),
          ...Object.entries(DETAIL_COLUMNS).flatMap(([table, names]) =>
            names.map((name) => `public.${table}.${name}`),
          ),
          ...Object.entries(LEARN_COLUMNS).flatMap(([table, names]) =>
            names.map((name) => `public.${table}.${name}`),
          ),
          ...qualified(PROGRESS_SELECT, "public."),
          ...qualified(QUIZ_SELECT, "public."),
          ...qualified(
            { notes: ["id", ...noteInsert], profiles: profileRead },
            "public.",
          ),
          "public.profiles.id",
          "public.profiles.role",
        ].sort(),
      );
      const columnInserts = await owner.query(
        `select n.nspname || '.' || c.relname || '.' || a.attname as column
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'v', 'm', 'p', 'f')
           and a.attnum > 0 and not a.attisdropped
           and has_column_privilege($1, c.oid, a.attnum, 'INSERT')
         order by 1`,
        [API_ROLE],
      );
      expect(columnInserts.rows.map((row) => row.column)).toEqual(
        qualified(
          {
            ...PROGRESS_INSERT,
            notes: noteInsert,
            quiz_answers: QUIZ_INSERT,
          },
          "public.",
        ),
      );
      const columnWrites = await owner.query(
        `select c.relname, a.attname, has_column_privilege($1, c.oid, a.attnum,
          'REFERENCES,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION') as extra
         from pg_attribute a join pg_class c on c.oid = a.attrelid
         where c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)
           and c.relkind in ('r', 'v', 'm', 'p', 'f')
           and a.attnum > 0 and not a.attisdropped
           and has_column_privilege($1, c.oid, a.attnum, 'UPDATE,REFERENCES,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION')
           order by c.relname, a.attname`,
        [API_ROLE],
      );
      expect(columnWrites.rows).toEqual([
        ...[...profileUpdate]
          .sort()
          .map((attname) => ({ relname: "profiles", attname, extra: false })),
        ...QUIZ_UPDATE.map((attname) => ({
          relname: "quiz_answers",
          attname,
          extra: false,
        })),
      ]);

      const tables = await owner.query(
        `select n.nspname || '.' || c.relname as relation,
                has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE WITH GRANT OPTION,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') as extra
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'v', 'm', 'p', 'f')
           and has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')`,
        [API_ROLE],
      );
      expect(tables.rows).toEqual([{ relation: "public.notes", extra: false }]);

      const sequences = await owner.query(
        `select n.nspname || '.' || c.relname as relation
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'auth', 'storage')
           and case when c.relkind = 'S'
                    then has_sequence_privilege($1, c.oid, 'USAGE,SELECT,UPDATE')
                    else false end`,
        [API_ROLE],
      );
      expect(sequences.rows).toEqual([]);

      const schemas = await owner.query(
        `select s.nspname, has_schema_privilege($1, s.oid, 'CREATE') as can_create,
                has_schema_privilege($1, s.oid, 'USAGE') as can_use
         from pg_namespace s where s.nspname in ('public', 'auth', 'storage') order by 1`,
        [API_ROLE],
      );
      expect(schemas.rows.map((row) => row.can_create)).toEqual([
        false,
        false,
        false,
      ]);
      expect(
        schemas.rows.find((row) => row.nspname === "public")?.can_use,
      ).toBe(true);
      // TEMP through PUBLIC is unchanged and is not DDL on a schema of the application.
      expect(
        (
          await owner.query(
            "select has_database_privilege($1, current_database(), 'CREATE') as can_create",
            [API_ROLE],
          )
        ).rows[0].can_create,
      ).toBe(false);

      const functions = await owner.query(
        `select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signature
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname in ('public', 'auth', 'storage') and has_function_privilege($1, p.oid, 'EXECUTE')
         order by 1`,
        [API_ROLE],
      );
      const signatures = functions.rows.map((row) => row.signature as string);
      expect(signatures).toEqual(EXECUTABLE_THROUGH_PUBLIC);
      for (const name of PAYMENT_FUNCTIONS) {
        expect(
          signatures.some((signature) => signature.includes(`.${name}(`)),
        ).toBe(false);
      }
    });
  });

  it("[API-R5] the rollback removes the role and its grants, replayed in a transaction that is rolled back", async () => {
    const down = await readFile(
      new URL(
        `../../supabase/rollbacks/${migration}.down.sql`,
        import.meta.url,
      ),
      "utf8",
    );
    const body = withoutTransaction(down);
    expect(
      body,
      "the rollback should be wrapped in begin and commit",
    ).not.toEqual(down);
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await undoHomeGrants(owner);
        await owner.query(body);
        expect(
          (
            await owner.query(
              "select count(*)::int as n from pg_roles where rolname = $1",
              [API_ROLE],
            )
          ).rows[0].n,
        ).toBe(0);
      } finally {
        await owner.query("rollback");
      }
      expect(
        (
          await owner.query(
            "select count(*)::int as n from pg_roles where rolname = $1",
            [API_ROLE],
          )
        ).rows[0].n,
      ).toBe(1);
    });
  });

  it("[API-R6] the migration pins the attributes again on a role that already exists, and the rollback state returns", async () => {
    const up = await readFile(
      new URL(`../../supabase/migrations/${migration}.sql`, import.meta.url),
      "utf8",
    );
    const body = withoutTransaction(up);
    expect(body).not.toEqual(up);
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await undoHomeGrants(owner);
        await owner.query(body);
        const after = await owner.query(
          "select rolcanlogin, rolbypassrls from pg_roles where rolname = $1",
          [API_ROLE],
        );
        // The migration pins NOLOGIN again; the committed state (LOGIN from the seed) is back after the rollback below.
        expect(after.rows).toEqual([
          { rolcanlogin: false, rolbypassrls: true },
        ]);
      } finally {
        await owner.query("rollback");
      }
      expect(
        (
          await owner.query(
            "select rolcanlogin from pg_roles where rolname = $1",
            [API_ROLE],
          )
        ).rows[0].rolcanlogin,
      ).toBe(true);
    });
  });
  // The migration replayed on the committed state inside a transaction that is rolled back. `prepare` runs first in the
  // transaction and each case ends with a rollback, so nothing a case does is kept.
  async function replayUp(
    prepare: (owner: pg.Client) => Promise<void>,
    check: (
      owner: pg.Client,
      error: { message?: string; code?: string } | null,
    ) => Promise<void>,
  ) {
    const up = withoutTransaction(
      await readFile(
        new URL(`../../supabase/migrations/${migration}.sql`, import.meta.url),
        "utf8",
      ),
    );
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await undoHomeGrants(owner);
        await prepare(owner);
        await owner.query("savepoint replay");
        const error = await owner.query(up).then(
          () => null,
          (caught: { message?: string; code?: string }) => caught,
        );
        if (error) await owner.query("rollback to savepoint replay");
        await check(owner, error);
      } finally {
        await owner.query("rollback");
      }
    });
  }

  it.each([
    [
      "another column of profiles",
      "grant select (email) on public.profiles to devspace_api",
      "column email of table profiles",
    ],
    [
      "another table",
      "grant select on public.payments to devspace_api",
      "table payments",
    ],
    [
      "a function",
      "grant execute on function public.is_admin() to devspace_api",
      "function is_admin()",
    ],
    [
      "another schema",
      "grant usage on schema api_r7_schema to devspace_api",
      "schema api_r7_schema",
    ],
  ])(
    "[API-R7] stops, naming the object, when an existing role holds a direct privilege on %s",
    async (_label, grant, object) => {
      await replayUp(
        async (owner) => {
          await owner.query("create schema api_r7_schema");
          await owner.query(grant);
        },
        async (_owner, error) => {
          expect(error, "the migration should stop").not.toBeNull();
          expect(error?.code).toBe("P0001");
          expect(error?.message).toContain(object);
          expect(error?.message).not.toContain(API_ROLE_LOCAL_PASSWORD);
        },
      );
    },
  );

  // A table in public that another role owns, as when an extension or a dashboard user created it. The migration's own
  // role is no member of the owner afterwards, so it holds no right on the table.
  async function foreignOwnedTable(owner: pg.Client, grantToApi: boolean) {
    await owner.query("create role api_r8_owner nologin");
    await owner.query("grant create on schema public to api_r8_owner");
    await owner.query("grant api_r8_owner to current_user");
    await owner.query("create table public.api_r8_table (id int)");
    await owner.query("alter table public.api_r8_table owner to api_r8_owner");
    if (grantToApi) {
      await owner.query("set local role api_r8_owner");
      await owner.query("grant select on public.api_r8_table to devspace_api");
      await owner.query("reset role");
    }
    await owner.query("revoke api_r8_owner from current_user");
  }

  it("[API-R8] does not fail on a table another role owns, and gives the role nothing on it", async () => {
    await replayUp(
      (owner) => foreignOwnedTable(owner, false),
      async (owner, error) => {
        expect(error, error?.message).toBeNull();
        expect(
          (
            await owner.query(
              "select has_table_privilege($1, 'public.api_r8_table', 'SELECT,INSERT,UPDATE,DELETE') as any",
              [API_ROLE],
            )
          ).rows[0].any,
        ).toBe(false);
      },
    );
  });

  it("[API-R8] stops, naming the table, when another role granted the API role a privilege that this migration could not revoke", async () => {
    await replayUp(
      (owner) => foreignOwnedTable(owner, true),
      async (_owner, error) => {
        expect(error, "the migration should stop").not.toBeNull();
        expect(error?.code).toBe("P0001");
        expect(error?.message).toContain("table api_r8_table");
      },
    );
  });

  // What the catalogs of a single object kind do not show: a privilege on the database itself, an object the role owns
  // whose ACL is NULL (so there is nothing to list in any ACL column), and a default privilege.
  it.each([
    [
      "a CREATE privilege on the database",
      async (owner: pg.Client) => {
        await owner.query(
          "do $$ begin execute format('grant create on database %I to devspace_api', current_database()); end $$",
        );
      },
      "database postgres",
    ],
    [
      "a table it owns with a NULL ACL",
      async (owner: pg.Client) => {
        await owner.query("grant create on schema public to devspace_api");
        await owner.query("grant devspace_api to current_user");
        // Created by the role itself, so the table is owned by it and, with no GRANT ever made, has a NULL ACL.
        await owner.query("set local role devspace_api");
        await owner.query("create table public.api_r10_owned (id int)");
        await owner.query("reset role");
        await owner.query("revoke devspace_api from current_user");
        const state = await owner.query(
          `select c.relacl is null as acl_is_null, r.rolname as owner
           from pg_class c join pg_roles r on r.oid = c.relowner
           where c.oid = 'public.api_r10_owned'::regclass`,
        );
        expect(
          state.rows,
          "the precondition: owned by the API role, ACL NULL",
        ).toEqual([{ acl_is_null: true, owner: API_ROLE }]);
      },
      "table api_r10_owned",
    ],
    [
      "a default privilege",
      async (owner: pg.Client) => {
        await owner.query(
          "alter default privileges in schema public grant select on tables to devspace_api",
        );
      },
      "default",
    ],
  ])(
    "[API-R10] stops when an existing role holds %s",
    async (_label, prepare, object) => {
      await replayUp(prepare, async (_owner, error) => {
        expect(error, "the migration should stop").not.toBeNull();
        expect(error?.code).toBe("P0001");
        expect(error?.message).toContain(object);
      });
    },
  );

  it("[API-R9] a new role changes only the ACL of schema public and of profiles.id and profiles.role", async () => {
    const down = withoutTransaction(
      await readFile(
        new URL(
          `../../supabase/rollbacks/${migration}.down.sql`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const up = withoutTransaction(
      await readFile(
        new URL(`../../supabase/migrations/${migration}.sql`, import.meta.url),
        "utf8",
      ),
    );
    const snapshot = async (owner: pg.Client) =>
      new Map(
        (
          await owner.query(
            `select key, acl from (
               select 'class ' || c.relnamespace::regnamespace || '.' || c.relname as key, c.relacl::text as acl from pg_class c
               union all select 'column ' || c2.relnamespace::regnamespace || '.' || c2.relname || '.' || t.attname, t.attacl::text
                 from pg_attribute t join pg_class c2 on c2.oid = t.attrelid where t.attacl is not null
               union all select 'function ' || p.oid, p.proacl::text from pg_proc p
               union all select 'schema ' || n.nspname, n.nspacl::text from pg_namespace n
               union all select 'default ' || d.oid, d.defaclacl::text from pg_default_acl d
               union all select 'database ' || datname, datacl::text from pg_database
             ) s`,
          )
        ).rows.map((row) => [row.key as string, row.acl as string | null]),
      );
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        // The state the migration starts from on hosted: the role does not exist.
        await undoHomeGrants(owner);
        await owner.query(down);
        const before = await snapshot(owner);
        await owner.query(up);
        const after = await snapshot(owner);
        const changed = [...after.entries()]
          .filter(([key, acl]) => before.get(key) !== acl)
          .map(([key]) => key)
          .sort();
        expect(changed).toEqual([
          "column public.profiles.id",
          "column public.profiles.role",
          "schema public",
        ]);
        expect(
          [...before.keys()].filter((key) => !after.has(key)),
          "no object disappeared",
        ).toEqual([]);
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R11] replaying the TM-U3 migration on the state that holds TM-U4's grants stops, naming both tables", async () => {
    // Why the replays above undo the grants first: without that, the stop below is all they would see.
    const up = await readBody("migrations", `${migration}.sql`);
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        expect(await homeColumns(owner)).not.toEqual([]);
        const error = await owner.query(up).then(
          () => null,
          (caught: { message?: string; code?: string }) => caught,
        );
        expect(error, "the migration should stop").not.toBeNull();
        expect(error?.code).toBe("P0001");
        expect(error?.message).toContain("table courses");
        expect(error?.message).toContain("table lessons");
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R12] reads the allowed course columns and refuses private lesson data and writes", async () => {
    const counts = await withPg(async (owner) => ({
      courses: (
        await owner.query("select count(*)::int as n from public.courses")
      ).rows[0].n as number,
      lessons: (
        await owner.query("select count(*)::int as n from public.lessons")
      ).rows[0].n as number,
    }));
    expect(counts.courses, "the seed holds courses").toBeGreaterThanOrEqual(2);
    expect(counts.lessons, "the seed holds lessons").toBeGreaterThanOrEqual(4);
    await asApi(async (client) => {
      const courses = await client.query(
        `select ${HOME_COURSE_COLUMNS.join(", ")} from public.courses`,
      );
      expect(courses.rows).toHaveLength(counts.courses);
      const lessons = await client.query(
        `select ${HOME_LESSON_COLUMNS.join(", ")} from public.lessons`,
      );
      expect(lessons.rows).toHaveLength(counts.lessons);

      await refused(client, "select created_at from public.courses");
      await refused(client, "select * from public.courses");
      await refused(client, "update public.courses set price = 0");
      await refused(client, "update public.lessons set slug = 'x'");
      await refused(client, "update public.courses set id = id");
      await refused(
        client,
        "insert into public.courses (name, slug) values ('x', 'x')",
      );
      await refused(
        client,
        "insert into public.lessons (title, slug, course_id) values ('x', 'x', 1)",
      );
      await refused(client, "delete from public.courses");
      await refused(client, "delete from public.lessons");
      await refused(client, "truncate public.courses");
      await refused(client, "truncate public.lessons");
      for (const [table, columns] of Object.entries(DETAIL_COLUMNS)) {
        await client.query(
          `select ${columns.join(", ")} from public.${table} limit 1`,
        );
      }
      await refused(client, "select role from public.profile_cards");
      await refused(client, "select * from public.exercises");
      await refused(client, "update public.reviews set rating = 1");
      await refused(client, "update public.profile_cards set full_name = 'x'");
    });
  });

  it("[API-R13] [AC5] TM-U4's rollback restores the TM-U3 grants exactly, and its migration restores its own", async () => {
    const snapshot = async (owner: pg.Client) =>
      new Map(
        (
          await owner.query(
            // Entries sorted, because a revoke and re-grant moves a grantee to the end of an ACL shared with another
            // grantee (enrollments.user_id and course_id hold devspace_api and, since TM-U13 AC12, authenticated).
            // A null ACL (default privileges) stays null and an explicit empty one reads `{}`, so a change between them
            // is still seen.
            `select 'column ' || c.relnamespace::regnamespace || '.' || c.relname || '.' || t.attname as key,
                    case when t.attacl is null then null else '{' || array_to_string(array(select e::text from unnest(t.attacl) e order by 1), ',') || '}' end as acl
             from pg_attribute t join pg_class c on c.oid = t.attrelid
             where t.attacl is not null and c.relnamespace = 'public'::regnamespace
             union all select 'class ' || c.relname, case when c.relacl is null then null else '{' || array_to_string(array(select e::text from unnest(c.relacl) e order by 1), ',') || '}' end
               from pg_class c where c.relnamespace = 'public'::regnamespace
             union all select 'schema ' || n.nspname, case when n.nspacl is null then null else '{' || array_to_string(array(select e::text from unnest(n.nspacl) e order by 1), ',') || '}' end
               from pg_namespace n`,
          )
        ).rows.map((row) => [row.key as string, row.acl as string | null]),
      );
    const differing = (
      a: Map<string, string | null>,
      b: Map<string, string | null>,
    ) =>
      [...new Set([...a.keys(), ...b.keys()])]
        .filter((key) => (a.get(key) ?? null) !== (b.get(key) ?? null))
        .sort();
    const expectedChanged = [
      ...HOME_COURSE_COLUMNS.map((column) => `column public.courses.${column}`),
      ...HOME_LESSON_COLUMNS.map((column) => `column public.lessons.${column}`),
    ].sort();
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        const committed = await snapshot(owner);
        await owner.query(await quizDown());
        const beforeQuiz = await snapshot(owner);
        // The table's own objects disappear with it; on exercises only the quiz columns change.
        expect(differing(committed, beforeQuiz)).toEqual(
          [
            "class quiz_answers",
            "class quiz_answers_id_seq",
            ...qualified(
              {
                exercises: QUIZ_EXERCISE_COLUMNS,
                quiz_answers: [
                  ...new Set([
                    ...QUIZ_SELECT.quiz_answers,
                    ...QUIZ_INSERT,
                    ...QUIZ_UPDATE,
                  ]),
                ],
              },
              "column public.",
            ),
          ].sort(),
        );
        await owner.query(await notesDown());
        const beforeNotes = await snapshot(owner);
        expect(differing(beforeQuiz, beforeNotes)).toEqual(
          [
            "class notes",
            ...qualified(
              { notes: ["id", ...noteInsert], profiles: profileUpdate },
              "column public.",
            ),
          ].sort(),
        );
        await owner.query(await progressDown());
        const beforeProgress = await snapshot(owner);
        expect(differing(beforeNotes, beforeProgress)).toEqual(
          [
            ...new Set([
              ...qualified(PROGRESS_SELECT, "column public."),
              ...qualified(PROGRESS_INSERT, "column public."),
            ]),
          ].sort(),
        );
        await owner.query(await learnDown());
        const beforeLearn = await snapshot(owner);
        expect(differing(beforeProgress, beforeLearn)).toEqual(
          Object.entries(LEARN_COLUMNS)
            .flatMap(([table, columns]) =>
              columns.map((column) => `column public.${table}.${column}`),
            )
            .sort(),
        );
        await owner.query(await detailDown());
        const beforeDetail = await snapshot(owner);
        expect(differing(beforeLearn, beforeDetail)).toEqual(
          Object.entries(DETAIL_COLUMNS)
            .flatMap(([table, columns]) =>
              columns.map((column) => `column public.${table}.${column}`),
            )
            .sort(),
        );
        await owner.query(await homeDown());
        const afterDown = await snapshot(owner);
        expect(differing(beforeDetail, afterDown)).toEqual(expectedChanged);
        expect(await homeColumns(owner)).toEqual([]);
        const tm3 = await owner.query(
          `select a.attname from pg_attribute a
           where a.attrelid = 'public.profiles'::regclass and a.attnum > 0
             and has_column_privilege($1, a.attrelid, a.attnum, 'SELECT') order by 1`,
          [API_ROLE],
        );
        expect(tm3.rows.map((row) => row.attname)).toEqual(["id", "role"]);
        expect(
          (
            await owner.query(
              "select has_schema_privilege($1, 'public', 'USAGE') as usage",
              [API_ROLE],
            )
          ).rows[0].usage,
        ).toBe(true);

        await owner.query(await homeUp());
        expect(differing(beforeDetail, await snapshot(owner))).toEqual([]);
        await owner.query(await detailUp());
        expect(differing(beforeLearn, await snapshot(owner))).toEqual([]);
        await owner.query(await learnUp());
        expect(differing(beforeProgress, await snapshot(owner))).toEqual([]);
        await owner.query(await progressUp());
        expect(differing(beforeNotes, await snapshot(owner))).toEqual([]);
        await owner.query(await notesUp());
        expect(differing(beforeQuiz, await snapshot(owner))).toEqual([]);
        await owner.query(await quizUp());
        expect(
          differing(committed, await snapshot(owner)),
          "the migration puts back exactly what the rollback took",
        ).toEqual([]);
      } finally {
        await owner.query("rollback");
      }
    });
  });
  it("[API-R14] [AC7] reads the learn columns and refuses every other column of those tables and every write", async () => {
    const counts = await withPg(async (owner) => ({
      lessons: (
        await owner.query(
          "select count(*)::int as n from public.lessons where content is not null and content <> ''",
        )
      ).rows[0].n as number,
      enrollments: (
        await owner.query("select count(*)::int as n from public.enrollments")
      ).rows[0].n as number,
      exercises: (
        await owner.query("select count(*)::int as n from public.exercises")
      ).rows[0].n as number,
    }));
    expect(
      counts.lessons,
      "the seed holds lessons with content",
    ).toBeGreaterThan(0);
    expect(counts.enrollments, "the seed holds enrollments").toBeGreaterThan(0);
    expect(counts.exercises, "the seed holds exercises").toBeGreaterThan(0);
    await asApi(async (client) => {
      const lessons = await client.query(
        "select content, video_url, order_index, created_at from public.lessons where content is not null and content <> ''",
      );
      expect(lessons.rows).toHaveLength(counts.lessons);
      const enrollments = await client.query(
        "select user_id, course_id from public.enrollments",
      );
      expect(enrollments.rows).toHaveLength(counts.enrollments);
      const exercises = await client.query(
        "select lesson_id from public.exercises",
      );
      expect(exercises.rows).toHaveLength(counts.exercises);

      // The grant names columns, so every other column of these tables stays refused even next to a granted one.
      await refused(client, "select user_id, id from public.enrollments");
      // TM-U15 grants the other quiz columns; the explanation stays private.
      await refused(
        client,
        "select lesson_id, explanation from public.exercises",
      );
      await refused(client, "update public.lessons set content = 'x'");
      await refused(client, "update public.lessons set video_url = 'x'");
      await refused(client, "update public.enrollments set course_id = 1");
      // TM-U13 grants insert (user_id, course_id); any other column of a new row stays refused (API-R16).
      await refused(
        client,
        "insert into public.enrollments (user_id, course_id, created_at) values (gen_random_uuid(), 1, now())",
      );
      await refused(client, "delete from public.enrollments");
      await refused(client, "update public.exercises set lesson_id = 1");
      await refused(client, "delete from public.exercises");
      await refused(client, "truncate public.exercises");
    });
  });

  it("[API-R15] [AC7] the TM-U5 rollback removes exactly its grants, and its migration puts them back", async () => {
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        const columns = async () =>
          (
            await owner.query(
              `select c.relname || '.' || a.attname as column
               from pg_attribute a join pg_class c on c.oid = a.attrelid
               where c.relnamespace = 'public'::regnamespace
                 and c.relname in ('lessons', 'enrollments', 'exercises')
                 and a.attnum > 0 and not a.attisdropped
                 and has_column_privilege($1, c.oid, a.attnum, 'SELECT,INSERT,UPDATE,REFERENCES')
               order by 1`,
              [API_ROLE],
            )
          ).rows.map((row) => row.column as string);
        // TM-U5 on its own: the later grants on exercises and enrollments are undone first, inside this transaction.
        await owner.query(await quizDown());
        await owner.query(await progressDown());
        const before = await columns();
        await owner.query(await learnDown());
        const after = await columns();
        expect(before.filter((column) => !after.includes(column))).toEqual(
          Object.entries(LEARN_COLUMNS)
            .flatMap(([table, names]) => names.map((n) => `${table}.${n}`))
            .sort(),
        );
        // What stays is the TM-U4 grants on lessons, and nothing on enrollments or exercises.
        expect(after.some((column) => column.startsWith("enrollments."))).toBe(
          false,
        );
        expect(after.some((column) => column.startsWith("exercises."))).toBe(
          false,
        );
        await owner.query(await learnUp());
        expect(await columns()).toEqual(before);
      } finally {
        await owner.query("rollback");
      }
    });
  });

  // The early trial of TM-U13 (plan, section 3) and AC11: each write the routes make, as the role itself, inside a
  // transaction that is rolled back, so the committed state never changes. The learner is enrolled nowhere and has no
  // progress in the seed, so the first insert of each pair must return a row and the repeat none.
  it("[API-R16] [AC11] writes a free enrollment, progress and notifications with no sequence privilege, conflicts on the duplicate unique pairs, and is refused everything else", async () => {
    const before = await withPg(async (owner) => ({
      enrollments: (
        await owner.query(
          "select count(*)::int as n from public.enrollments where user_id = $1",
          [IDS.learner],
        )
      ).rows[0].n as number,
      progress: (
        await owner.query(
          "select count(*)::int as n from public.user_progress where user_id = $1",
          [IDS.learner],
        )
      ).rows[0].n as number,
      uniques: (
        await owner.query(
          `select conrelid::regclass::text as rel, count(*)::int as n from pg_constraint
           where contype = 'u' and conrelid in ('public.enrollments'::regclass, 'public.user_progress'::regclass)
           group by 1 order by 1`,
        )
      ).rows,
    }));
    expect(before.enrollments, "the learner is enrolled nowhere").toBe(0);
    expect(before.progress, "the learner has no progress").toBe(0);
    expect(
      before.uniques,
      "the conflicts below run against both duplicate unique constraints of each table",
    ).toEqual([
      { rel: "enrollments", n: 2 },
      { rel: "user_progress", n: 2 },
    ]);

    await asApi(async (client) => {
      await client.query("begin");
      try {
        const enrollment = `insert into public.enrollments (user_id, course_id) values ($1, 1)
           on conflict (user_id, course_id) do nothing returning user_id, course_id, created_at`;
        expect(
          (await client.query(enrollment, [IDS.learner])).rows,
        ).toHaveLength(1);
        expect(
          (await client.query(enrollment, [IDS.learner])).rows,
          "a repeat conflicts and inserts nothing",
        ).toHaveLength(0);

        const progress = `insert into public.user_progress (user_id, lesson_id) values ($1, 1)
           on conflict (user_id, lesson_id) do nothing returning user_id, lesson_id, completed_at`;
        expect((await client.query(progress, [IDS.learner])).rows).toHaveLength(
          1,
        );
        expect(
          (await client.query(progress, [IDS.learner])).rows,
          "a repeat conflicts and inserts nothing",
        ).toHaveLength(0);

        const notified = await client.query(
          `insert into public.notifications (receiver_id, actor_id, title, message, link, type)
           values ($1, $2, 'api-r16', 'api-r16', '/admin', 'enrollment')`,
          [IDS.admin, IDS.learner],
        );
        expect(notified.rowCount).toBe(1);

        const read = await client.query(
          `select e.created_at, p.full_name, up.completed_at
           from public.enrollments e
           join public.profiles p on p.id = e.user_id
           join public.user_progress up on up.user_id = e.user_id
           where e.user_id = $1`,
          [IDS.learner],
        );
        expect(read.rows).toHaveLength(1);

        // Every failed statement aborts the transaction, so each runs under its own savepoint.
        const refusedHere = async (sql: string) => {
          await client.query("savepoint probe");
          await refused(client, sql);
          await client.query("rollback to savepoint probe");
        };
        await refusedHere(
          "insert into public.enrollments (user_id, course_id) values (gen_random_uuid(), 1) returning id",
        );
        await refusedHere(
          "insert into public.user_progress (id, user_id, lesson_id) values (999, gen_random_uuid(), 1)",
        );
        await refusedHere(
          "insert into public.user_progress (user_id, lesson_id) values (gen_random_uuid(), 1) returning id",
        );
        await refusedHere(
          "insert into public.notifications (receiver_id, title, is_read) values (gen_random_uuid(), 'x', true)",
        );
        await refusedHere(
          "insert into public.notifications (receiver_id, title) values (gen_random_uuid(), 'x') returning id",
        );
        await refusedHere("select id from public.notifications");
        await refusedHere("select id from public.user_progress");
        await refusedHere("select email from public.profiles");
        await refusedHere(
          `insert into public.user_progress (user_id, lesson_id) values ('${IDS.learner}', 1)
           on conflict (user_id, lesson_id) do update set completed_at = now()`,
        );
        await refusedHere("update public.user_progress set lesson_id = 1");
        await refusedHere("update public.notifications set is_read = true");
        await refusedHere("update public.profiles set phone = 'x'");
        await refusedHere("delete from public.user_progress");
        await refusedHere("delete from public.notifications");
        await refusedHere("delete from public.enrollments");
        await refusedHere("truncate public.user_progress");
        await refusedHere("truncate public.notifications");
        await refusedHere("select nextval('public.user_progress_id_seq')");
      } finally {
        await client.query("rollback");
      }
    });

    const after = await withPg(async (owner) => ({
      enrollments: (
        await owner.query(
          "select count(*)::int as n from public.enrollments where user_id = $1",
          [IDS.learner],
        )
      ).rows[0].n as number,
      progress: (
        await owner.query(
          "select count(*)::int as n from public.user_progress where user_id = $1",
          [IDS.learner],
        )
      ).rows[0].n as number,
      notifications: (
        await owner.query(
          "select count(*)::int as n from public.notifications where title = 'api-r16'",
        )
      ).rows[0].n as number,
    }));
    expect(after, "the trial was rolled back").toEqual({
      enrollments: 0,
      progress: 0,
      notifications: 0,
    });
  });

  it("[API-R17] [AC11] the TM-U13 rollback removes exactly its grants and keeps TM-U5's enrollment read, and its migration puts them back", async () => {
    const columns = async (owner: pg.Client, privilege: "SELECT" | "INSERT") =>
      (
        await owner.query(
          `select c.relname || '.' || a.attname as column
           from pg_attribute a join pg_class c on c.oid = a.attrelid
           where c.relnamespace = 'public'::regnamespace
             and c.relname in ('enrollments', 'user_progress', 'notifications', 'profiles')
             and a.attnum > 0 and not a.attisdropped
             and has_column_privilege($1, c.oid, a.attnum, $2)
           order by 1`,
          [API_ROLE, privilege],
        )
      ).rows.map((row) => row.column as string);
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await owner.query(await notesDown());
        const selects = await columns(owner, "SELECT");
        const inserts = await columns(owner, "INSERT");
        await owner.query(await progressDown());
        const selectsAfter = await columns(owner, "SELECT");
        expect(
          selects.filter((column) => !selectsAfter.includes(column)),
        ).toEqual(qualified(PROGRESS_SELECT));
        expect(selectsAfter).toEqual([
          "enrollments.course_id",
          "enrollments.user_id",
          "profiles.id",
          "profiles.role",
        ]);
        expect(inserts).toEqual(qualified(PROGRESS_INSERT));
        expect(await columns(owner, "INSERT")).toEqual([]);
        await owner.query(await progressUp());
        expect(await columns(owner, "SELECT")).toEqual(selects);
        expect(await columns(owner, "INSERT")).toEqual(inserts);
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R18] [AC10] generates a note identity, deduplicates a retry, deletes only the target and updates the five profile fields", async () => {
    await asApi(async (client) => {
      await client.query("begin");
      try {
        const key = crypto.randomUUID();
        const insert = `insert into public.notes (user_id,lesson_id,content,"timestamp",request_id)
          values ($1,3,'api-r18',12,$2) on conflict (user_id,request_id) do nothing
          returning id,user_id,lesson_id,content,"timestamp",request_id`;
        const args = [IDS.student, key];
        const first = await client.query(insert, args);
        expect(first.rows).toEqual([
          {
            id: expect.stringMatching(/^[1-9]\d*$/),
            user_id: IDS.student,
            lesson_id: "3",
            content: "api-r18",
            timestamp: 12,
            request_id: key,
          },
        ]);
        expect((await client.query(insert, args)).rows).toEqual([]);
        expect(
          (
            await client.query(
              `select id,user_id,lesson_id,content,"timestamp",request_id from public.notes
          where user_id=$1 and request_id=$2 and lesson_id=3`,
              args,
            )
          ).rows,
        ).toEqual(first.rows);
        expect((await client.query(insert, [IDS.admin, key])).rowCount).toBe(1);
        expect(
          (
            await client.query(
              `delete from public.notes where user_id=$1 and lesson_id=3 and id=$2 returning id`,
              [IDS.student, first.rows[0].id],
            )
          ).rows,
        ).toEqual([{ id: first.rows[0].id }]);
        expect(
          (
            await client.query(
              "select user_id from public.notes where request_id=$1",
              [key],
            )
          ).rows,
        ).toEqual([{ user_id: IDS.admin }]);
        expect(
          (
            await client.query(
              `update public.profiles set full_name='api-r18', avatar_url=null, gender=null,
          dob='2000-02-29',province=null where id=$1 returning full_name,avatar_url,gender,dob::text,province`,
              [IDS.student],
            )
          ).rows,
        ).toEqual([
          {
            full_name: "api-r18",
            avatar_url: null,
            gender: null,
            dob: "2000-02-29",
            province: null,
          },
        ]);
        await refused(
          client,
          "update public.notes set content='changed' where id=1",
        );
      } finally {
        await client.query("rollback");
      }
    });
  });

  it("[API-R19] [AC10] preserves legacy inserts and restores pre-TM-U14 access without losing legacy rows", async () => {
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        // The additive migration ran while clients still wrote notes directly, so the later restriction is undone first.
        await owner.query(await closeDown());
        await owner.query("set local role authenticated");
        await owner.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: IDS.student, role: "authenticated" }),
        ]);
        const legacy = await owner.query(
          `insert into public.notes (user_id,lesson_id,content,"timestamp")
          values ($1,3,'legacy',0),($1,3,'legacy',0) returning id,request_id`,
          [IDS.student],
        );
        expect(legacy.rows.map((row) => row.request_id)).toEqual([null, null]);
        await owner.query("reset role");
        await owner.query(await notesDown());
        expect(
          (
            await owner.query(`select attname from pg_attribute where attrelid='public.notes'::regclass
          and not attisdropped and attname='request_id'`)
          ).rows,
        ).toEqual([]);
        expect(
          (
            await owner.query(
              `select has_table_privilege($1,'public.notes','DELETE') as del,
          has_any_column_privilege($1,'public.notes','SELECT,INSERT,UPDATE,REFERENCES') as notes,
          has_any_column_privilege($1,'public.profiles','UPDATE') as edit`,
              [API_ROLE],
            )
          ).rows,
        ).toEqual([{ del: false, notes: false, edit: false }]);
        expect(
          (
            await owner.query(
              `select attname from pg_attribute where attrelid='public.profiles'::regclass
          and attnum>0 and not attisdropped and has_column_privilege($1,attrelid,attnum,'SELECT') order by 1`,
              [API_ROLE],
            )
          ).rows.map((row) => row.attname),
        ).toEqual(["full_name", "id", "role"]);
        await owner.query(await notesUp());
        expect(
          (
            await owner.query(
              `select id,request_id from public.notes where id=any($1::bigint[]) and content='legacy' order by id`,
              [legacy.rows.map((row) => row.id)],
            )
          ).rows,
        ).toEqual(legacy.rows);
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R20] refuses the destructive inverse while a request key exists", async () => {
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await owner.query(
          "insert into public.notes (user_id,lesson_id,content,request_id) values ($1,3,'api-r20',gen_random_uuid())",
          [IDS.student],
        );
        await expect(owner.query(await notesDown())).rejects.toMatchObject({
          code: "P0001",
          message: "TM-U14 cannot discard note request keys",
        });
      } finally {
        await owner.query("rollback");
      }
    });
  });
});

// The grading statements of TM-U15 as the API role runs them. The lock, the upsert and the completion are three
// statements, because under read committed a statement's snapshot is taken before it waits.
const LOCK = `select pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 0))`;
const UPSERT = `insert into public.quiz_answers as q (user_id, exercise_id, last_answer, solved_at)
  values ($1, $2, $3, case when $4::boolean then now() end)
  on conflict (user_id, exercise_id) do update set
    last_answer = $3, attempts = q.attempts + 1, updated_at = now(),
    solved_at = case when $4::boolean then coalesce(q.solved_at, now()) else q.solved_at end`;
const COMPLETE = `insert into public.user_progress (user_id, lesson_id)
  select $1::uuid, $2::bigint where not exists (
    select from public.exercises e where e.lesson_id = $2 and not exists (
      select from public.quiz_answers q
      where q.exercise_id = e.id and q.user_id = $1 and q.solved_at is not null))
  on conflict (user_id, lesson_id) do nothing`;

describe("devspace_api quiz grading", () => {
  beforeEach(startFixtureScope);
  afterEach(finishFixtureScope);

  // An owned lesson with two questions, and the rows the seed learner's grading will write, reserved before any write.
  async function quizFixture() {
    const scope = fixtureScope();
    const slug = `api-quiz-${scope.tag}`;
    const { id: courseId } = must(
      await ownedInsert("courses", { name: slug, slug, price: 0 }, (values) =>
        fixtures.from("courses").insert(values).select("id").single(),
      ),
    );
    const { id: lessonId } = must(
      await ownedInsert(
        "lessons",
        { title: slug, slug, course_id: courseId },
        (values) =>
          fixtures.from("lessons").insert(values).select("id").single(),
      ),
    );
    const exerciseIds: number[] = [];
    for (const n of [1, 2]) {
      const question = scope.label(`question ${n}`);
      await scope.reserve("exercises", { question });
      const { id } = must(
        await fixtures
          .from("exercises")
          .insert({
            lesson_id: lessonId,
            question,
            option_a: "a",
            option_b: "b",
            option_c: "c",
            option_d: "d",
            correct_answer: "b",
          })
          .select("id")
          .single(),
      );
      exerciseIds.push(id);
      await scope.reserve("quiz_answers", {
        user_id: IDS.learner,
        exercise_id: id,
      });
    }
    await scope.reserve("user_progress", {
      user_id: IDS.learner,
      lesson_id: lessonId,
    });
    return { lessonId: lessonId as number, exerciseIds };
  }

  const stored = async (exerciseId: number) =>
    must(
      await fixtures
        .from("quiz_answers")
        .select("last_answer, attempts, solved_at, updated_at")
        .eq("user_id", IDS.learner)
        .eq("exercise_id", exerciseId)
        .single(),
    );

  it("[API-R21] [AC10] gives public, anon and authenticated nothing on quiz_answers or its sequence, with RLS on and no policy", async () => {
    await withPg(async (owner) => {
      // Every entry of the ACLs, so a grant to PUBLIC or to an unexpected role is seen as well.
      const grantees = await owner.query(
        `select a.object, array_agg(distinct coalesce(r.rolname::text, 'public') order by coalesce(r.rolname::text, 'public')) as roles from (
           select relname::text as object, (aclexplode(relacl)).grantee from pg_class
             where oid in ('public.quiz_answers'::regclass, 'public.quiz_answers_id_seq'::regclass)
           union all select 'columns', (aclexplode(attacl)).grantee from pg_attribute where attrelid = 'public.quiz_answers'::regclass
         ) a left join pg_roles r on r.oid = a.grantee group by 1 order by 1`,
      );
      expect(grantees.rows).toEqual([
        { object: "columns", roles: [API_ROLE] },
        { object: "quiz_answers", roles: ["postgres", "service_role"] },
        { object: "quiz_answers_id_seq", roles: ["postgres", "service_role"] },
      ]);
      const effective = await owner.query(
        `select r.rolname as role,
                has_table_privilege(r.oid, 'public.quiz_answers', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') as "table",
                has_any_column_privilege(r.oid, 'public.quiz_answers', 'SELECT,INSERT,UPDATE,REFERENCES') as "column",
                has_sequence_privilege(r.oid, 'public.quiz_answers_id_seq', 'USAGE,SELECT,UPDATE') as "sequence"
         from pg_roles r where r.rolname in ('anon', 'authenticated') order by 1`,
      );
      expect(effective.rows).toEqual(
        ["anon", "authenticated"].map((role) => ({
          role,
          table: false,
          column: false,
          sequence: false,
        })),
      );
      const security = await owner.query(
        `select c.relrowsecurity as rls,
                (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
         from pg_class c where c.oid = 'public.quiz_answers'::regclass`,
      );
      expect(security.rows).toEqual([{ rls: true, policies: 0 }]);
    });
    for (const actor of [anon, student, admin])
      expectDenied((await actor.from("quiz_answers").select("id")).error);
  });

  it("[API-R22] [AC10] the TM-U15 rollback restores the earlier catalog, and its migration puts its own back", async () => {
    // What the ACL snapshot of API-R13 does not show: the table's shape, and what its foreign keys leave on the parents.
    const catalog = async (owner: pg.Client) =>
      (
        await owner.query(
          `select 'relation ' || relname || ' ' || relkind::text || ' rls ' || relrowsecurity as line
             from pg_class where relnamespace = 'public'::regnamespace
           union all select 'column ' || attrelid::regclass || '.' || attname || ' ' || format_type(atttypid, atttypmod)
               || ' ' || attnotnull || ' ' || attidentity::text || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
             from pg_attribute left join pg_attrdef d on d.adrelid = attrelid and d.adnum = attnum
             where attrelid in ('public.exercises'::regclass, to_regclass('public.quiz_answers')) and attnum > 0
           union all select 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid)
             from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0
           union all select 'index ' || indexdef from pg_indexes where schemaname = 'public'
           union all select 'policy ' || tablename || ' ' || policyname from pg_policies where schemaname = 'public'
           union all select 'trigger ' || tgrelid::regclass || ' ' || c.conname || ' ' || tgfoid::regproc from pg_trigger
             join pg_constraint c on c.oid = tgconstraint
             where tgrelid in ('public.exercises'::regclass, 'auth.users'::regclass)
           order by 1`,
        )
      ).rows.map((row) => row.line as string);
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        const committed = await catalog(owner);
        await owner.query(await quizDown());
        // Everything that names the new table is gone and every other line is unchanged.
        const others = committed.filter(
          (line) => !line.includes("quiz_answers"),
        );
        expect(others.length).toBeLessThan(committed.length);
        expect(await catalog(owner)).toEqual(others);
        await owner.query(await quizUp());
        expect(await catalog(owner)).toEqual(committed);
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R23] [AC10] the TM-U15 rollback refuses while an answer is stored", async () => {
    await withPg(async (owner) => {
      await owner.query("begin");
      try {
        await owner.query(
          "insert into public.quiz_answers (user_id, exercise_id, last_answer) values ($1, 1, 'a')",
          [IDS.learner],
        );
        await expect(owner.query(await quizDown())).rejects.toMatchObject({
          code: "P0001",
          message: "TM-U15 cannot discard stored quiz answers",
        });
      } finally {
        await owner.query("rollback");
      }
    });
  });

  it("[API-R24] [AC3] [AC10] grades with exactly the granted columns: counts each submission, keeps the first solved time, and is refused everything else", async () => {
    const {
      exerciseIds: [exerciseId],
    } = await quizFixture();
    const { run } = fixtureScope();
    await asApi(async (client) => {
      const question = await client.query(
        `select ${["lesson_id", ...QUIZ_EXERCISE_COLUMNS].join(", ")} from public.exercises where id = $1`,
        [exerciseId],
      );
      expect(question.rows).toHaveLength(1);

      // Each submission is its own transaction, so now() differs between them and a rewritten solved_at would show.
      const submit = async (answer: string, right: boolean) => {
        await admitted(run, () =>
          client.query(UPSERT, [IDS.learner, exerciseId, answer, right]),
        );
        return stored(exerciseId);
      };
      expect(await submit("a", false)).toMatchObject({
        last_answer: "a",
        attempts: 1,
        solved_at: null,
      });
      const solved = await submit("b", true);
      expect(solved).toMatchObject({ last_answer: "b", attempts: 2 });
      expect(solved.solved_at).toBe(solved.updated_at);
      const wrongAfter = await submit("c", false);
      expect(wrongAfter).toMatchObject({
        last_answer: "c",
        attempts: 3,
        solved_at: solved.solved_at,
      });
      expect(wrongAfter.updated_at).not.toBe(solved.updated_at);
      expect(await submit("b", true)).toMatchObject({
        last_answer: "b",
        attempts: 4,
        solved_at: solved.solved_at,
      });

      // A refusal that stopped working must not change committed rows, so the probes run in one rolled-back transaction.
      await client.query("begin");
      try {
        for (const sql of [
          "select id from public.quiz_answers",
          "select last_answer from public.quiz_answers",
          "select updated_at from public.quiz_answers",
          `insert into public.quiz_answers (user_id, exercise_id, last_answer, attempts) values ('${IDS.student}', 1, 'a', 9)`,
          `insert into public.quiz_answers (user_id, exercise_id, last_answer, updated_at) values ('${IDS.student}', 1, 'a', now())`,
          // What the grading statement must not do: name a defaulted column, or read the answer back through
          // RETURNING or EXCLUDED, both of which need SELECT on the column.
          `insert into public.quiz_answers (user_id, exercise_id, last_answer, attempts) values ('${IDS.student}', 1, 'a', default)`,
          `insert into public.quiz_answers (user_id, exercise_id, last_answer) values ('${IDS.student}', 1, 'a') returning last_answer`,
          `insert into public.quiz_answers (user_id, exercise_id, last_answer) values ('${IDS.student}', 1, 'a') on conflict (user_id, exercise_id) do update set last_answer = excluded.last_answer`,
          `update public.quiz_answers set user_id = '${IDS.student}'`,
          "update public.quiz_answers set exercise_id = 1",
          "delete from public.quiz_answers",
          "truncate public.quiz_answers",
          "select nextval('public.quiz_answers_id_seq')",
          "select explanation from public.exercises",
          "update public.exercises set correct_answer = 'a'",
        ]) {
          await client.query("savepoint probe");
          await refused(client, sql);
          await client.query("rollback to savepoint probe");
        }
        await expect(
          client.query(UPSERT, [IDS.learner, exerciseId, "B", true]),
        ).rejects.toMatchObject({ code: "23514" });
      } finally {
        await client.query("rollback");
      }
    });
  });

  // One learner answers the last two questions in two overlapping transactions, on a fixed schedule: the first upserts
  // and stays open while the second starts. With the lock the second cannot go on before the first commits; without it
  // both check the completion before either commits, and each misses the other's row.
  it.each([
    [
      "records one completion when the second answer waits on the lock",
      true,
      1,
    ],
    [
      "loses the completion without the lock, so the lock is what keeps it",
      false,
      0,
    ],
  ])("[API-R25] [AC4] %s", async (_label, locked, completions) => {
    const { lessonId, exerciseIds } = await quizFixture();
    const { run } = fixtureScope();
    await asApi((first) =>
      asApi(async (second) => {
        const pid = async (client: pg.Client) =>
          (await client.query("select pg_backend_pid() as pid")).rows[0]
            .pid as number;
        const firstPid = await pid(first);
        const secondPid = await pid(second);
        const lock = (client: pg.Client) =>
          client.query(LOCK, [IDS.learner, lessonId]);
        const upsert = (client: pg.Client, exerciseId: number) =>
          client.query(UPSERT, [IDS.learner, exerciseId, "b", true]);
        const complete = async (client: pg.Client) =>
          (await client.query(COMPLETE, [IDS.learner, lessonId])).rowCount;
        const commit = (client: pg.Client) =>
          admitted(run, () => client.query("commit"));

        await first.query("begin");
        await second.query("begin");
        if (locked) await lock(first);
        await upsert(first, exerciseIds[0]);

        let waiting: Promise<unknown> = Promise.resolve();
        if (locked) {
          waiting = lock(second);
          // If an assertion below fails, closing the connection rejects this too; the assertion is the error to report.
          waiting.catch(() => {});
          await withPg(async (owner) => {
            await expect
              .poll(
                async () =>
                  (
                    await owner.query(
                      `select l.granted, pg_blocking_pids(l.pid) as blockers
                       from pg_locks l where l.pid = $1 and l.locktype = 'advisory'`,
                      [secondPid],
                    )
                  ).rows,
                { timeout: 5_000 },
              )
              .toEqual([{ granted: false, blockers: [firstPid] }]);
          });
        } else {
          await upsert(second, exerciseIds[1]);
        }

        const byFirst = await complete(first);
        if (locked) {
          await commit(first);
          await waiting;
          await upsert(second, exerciseIds[1]);
        }
        const bySecond = await complete(second);
        if (!locked) await commit(first);
        await commit(second);
        expect([byFirst, bySecond]).toEqual([0, completions]);
      }),
    );

    for (const exerciseId of exerciseIds)
      expect((await stored(exerciseId)).solved_at).not.toBeNull();
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id")
          .eq("user_id", IDS.learner)
          .eq("lesson_id", lessonId),
      ),
    ).toHaveLength(completions);
  });
});
