// Test plan
// Goal: per-user data (enrollments, payments, notes, progress, notifications) is visible and writable only by
//   its owner, and payments and notifications cannot be forged by a learner. Since TM-U13 AC12 a client enrolls and
//   records progress only through the API: anon and authenticated hold no privilege on user_progress, and
//   authenticated reads only enrollments.user_id and course_id, which the exercises, reviews and comments policies
//   need (content.test.ts C4/C5, community.test.ts R1/R2 and R26/R28 run those policies after the restriction).
// Layer: rls (local Supabase stack, requests through the API as each actor).
// Subject: baseline policies on enrollments, payments, notes, user_progress and notifications.
// Allowed paths: a student reads their own enrollment pairs; a student reads and edits their own rows; an admin
//   inserts a notification.
// Denied paths: any direct enrollment (free, paid or for someone else); any direct read, insert or delete of
//   progress, the caller's own included, refused with a permission error; reading another user's rows; inserting a
//   payment or a notification as a learner; writing a note for another user; changing another user's notification.
// Known bugs: none.
// Invariants: only acquired seed fields are restored; inserted IDs are cleaned through the service role.
//   The progress-delete row uses a temporary owned row and preserves the seed identity/timestamp. The privilege rows
//   read effective privileges (has_table_privilege and has_column_privilege, so PUBLIC and role membership count); the
//   rollback is replayed inside a transaction that is rolled back, so the committed state never changes.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  admin,
  anon,
  expectDenied,
  fixtures,
  IDS,
  learner,
  must,
  student,
  startFixtureScope,
  finishFixtureScope,
  fixtureScope,
  ownedInsert,
  withPg,
} from "./helpers";

const MARKER = `rls-test-${randomUUID()}`;
const SEED_NOTE = "Nhớ phân biệt let và const.";

beforeEach(() => {
  startFixtureScope();
});
afterEach(finishFixtureScope);

describe("enrollments", () => {
  it("[E1] a learner's direct enrollment in the free course is refused (TM-U13 AC12)", async () => {
    expect(
      must(await fixtures.from("courses").select("price").eq("id", 1).single()),
    ).toEqual({ price: 0 });

    const { error } = await ownedInsert(
      "enrollments",
      { user_id: IDS.learner, course_id: 1 },
      (ownedValues) => learner.from("enrollments").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("enrollments")
          .select("id")
          .eq("user_id", IDS.learner),
      ),
    ).toEqual([]);
  });

  it("[E2] a learner cannot enroll themself in the paid course", async () => {
    const { error } = await ownedInsert(
      "enrollments",
      { user_id: IDS.learner, course_id: 2 },
      (ownedValues) => learner.from("enrollments").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("enrollments")
          .select("id")
          .eq("user_id", IDS.learner),
      ),
    ).toEqual([]);
  });

  it("[E3] a learner cannot enroll the student in the free course", async () => {
    expect(
      must(
        await fixtures
          .from("enrollments")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("course_id", 1),
      ),
    ).toEqual([]);

    const { error } = await ownedInsert(
      "enrollments",
      { user_id: IDS.student, course_id: 1 },
      (ownedValues) => learner.from("enrollments").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("enrollments")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("course_id", 1),
      ),
    ).toEqual([]);
  });

  it("[E4] a learner reads no enrollment pairs", async () => {
    expect(must(await fixtures.from("enrollments").select("id"))).toHaveLength(
      1,
    );

    const { data, error } = await learner
      .from("enrollments")
      .select("user_id, course_id");
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("[E4] a student reads only their own enrollment pairs", async () => {
    must(
      await ownedInsert(
        "enrollments",
        { user_id: IDS.learner, course_id: 1 },
        (ownedValues) => fixtures.from("enrollments").insert(ownedValues),
      ),
    );
    expect(
      must(await fixtures.from("enrollments").select("user_id")),
    ).toHaveLength(2);

    const { data, error } = await student
      .from("enrollments")
      .select("user_id, course_id");
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: IDS.student, course_id: 2 }]);
  });

  it.each(["id", "created_at"])(
    "[E4] a student cannot read their own enrollments.%s (TM-U13 AC12)",
    async (column) => {
      const { error } = await student.from("enrollments").select(column);
      expectDenied(error);
    },
  );
});

describe("payments", () => {
  it("[E5] a learner reads no payments", async () => {
    expect(must(await fixtures.from("payments").select("id"))).toHaveLength(1);

    const { data, error } = await learner.from("payments").select("id");
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("[E5] a student reads only their own payment", async () => {
    const { data, error } = await student
      .from("payments")
      .select("id, user_id, status");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: 1, user_id: IDS.student, status: "success" }]);
  });

  it("[E6] a learner cannot insert a payment", async () => {
    const { error } = await ownedInsert(
      "payments",
      {
        user_id: IDS.learner,
        course_id: 2,
        amount: 199000,
        status: "approved",
      },
      (ownedValues) => learner.from("payments").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures.from("payments").select("id").eq("user_id", IDS.learner),
      ),
    ).toEqual([]);
  });
});

describe("notes, progress and notifications", () => {
  it.each(["notes", "notifications"] as const)(
    "[N1] a learner reads none of the student's %s",
    async (table) => {
      const owner = table === "notifications" ? "receiver_id" : "user_id";
      expect(
        must(await fixtures.from(table).select("id").eq(owner, IDS.student)),
      ).toHaveLength(1);

      const { data, error } = await learner
        .from(table)
        .select("id")
        .eq(owner, IDS.student);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    },
  );

  it("[N2] a learner cannot insert a note for the student", async () => {
    const { error } = await ownedInsert(
      "notes",
      { user_id: IDS.student, lesson_id: 4, content: `${MARKER} note` },
      (ownedValues) => learner.from("notes").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures.from("notes").select("id").like("content", `${MARKER}%`),
      ),
    ).toEqual([]);
  });

  it.each([
    ["a learner", learner, IDS.student],
    ["the student", student, IDS.student],
  ] as const)(
    "[N1] %s's direct read of the student's progress is refused (TM-U13 AC12)",
    async (_actor, client, owner) => {
      expect(
        must(
          await fixtures
            .from("user_progress")
            .select("id")
            .eq("user_id", owner),
        ),
      ).toHaveLength(1);

      const { error } = await client
        .from("user_progress")
        .select("id")
        .eq("user_id", owner);
      expectDenied(error);
    },
  );

  it("[N2] the student's direct insert of their own progress row is refused (TM-U13 AC12)", async () => {
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("lesson_id", 4),
      ),
    ).toEqual([]);

    const { error } = await ownedInsert(
      "user_progress",
      { user_id: IDS.student, lesson_id: 4 },
      (ownedValues) => student.from("user_progress").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("lesson_id", 4),
      ),
    ).toEqual([]);
  });

  it("[N2] a learner cannot insert a progress row for the student", async () => {
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("lesson_id", 4),
      ),
    ).toEqual([]);

    const { error } = await ownedInsert(
      "user_progress",
      { user_id: IDS.student, lesson_id: 4 },
      (ownedValues) => learner.from("user_progress").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id")
          .eq("user_id", IDS.student)
          .eq("lesson_id", 4),
      ),
    ).toEqual([]);
  });

  it("[N3] a student updates their own note", async () => {
    await fixtureScope().acquire("notes", 1, ["content"], {
      content: SEED_NOTE,
    });
    const { data, error } = await student
      .from("notes")
      .update({ content: `${MARKER} edited` })
      .eq("id", 1)
      .select("content");
    expect(error).toBeNull();
    expect(data).toEqual([{ content: `${MARKER} edited` }]);
  });

  // TM-U13 removed the learner's own progress reset (AC13): the delete is refused and the row stays.
  it("[N3] the student's direct delete of their own progress row is refused (TM-U13 AC12)", async () => {
    const seed = must(
      await fixtures
        .from("user_progress")
        .select("id,user_id,lesson_id,completed_at")
        .eq("id", 1)
        .single(),
    );
    const values = { user_id: IDS.student, lesson_id: 4 };
    const { id } = must(
      await ownedInsert("user_progress", values, (ownedValues) =>
        fixtures
          .from("user_progress")
          .insert(ownedValues)
          .select("id")
          .single(),
      ),
    );
    const { error } = await student.from("user_progress").delete().eq("id", id);
    expectDenied(error);
    expect(
      must(await fixtures.from("user_progress").select("id").eq("id", id)),
    ).toEqual([{ id }]);
    expect(
      must(
        await fixtures
          .from("user_progress")
          .select("id,user_id,lesson_id,completed_at")
          .eq("id", 1)
          .single(),
      ),
    ).toEqual(seed);
  });

  it("[N4] a learner cannot insert a notification", async () => {
    const { error } = await ownedInsert(
      "notifications",
      { receiver_id: IDS.learner, title: `${MARKER} learner`, type: "system" },
      (ownedValues) => learner.from("notifications").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("notifications")
          .select("id")
          .like("title", `${MARKER}%`),
      ),
    ).toEqual([]);
  });

  it("[N4] an anon client cannot insert a notification", async () => {
    const { error } = await ownedInsert(
      "notifications",
      { receiver_id: IDS.learner, title: `${MARKER} anon`, type: "system" },
      (ownedValues) => anon.from("notifications").insert(ownedValues),
    );
    expectDenied(error);
    expect(
      must(
        await fixtures
          .from("notifications")
          .select("id")
          .like("title", `${MARKER}%`),
      ),
    ).toEqual([]);
  });

  it("[N4] an admin inserts a notification", async () => {
    // No returning clause: the admin has no SELECT policy for the learner's notification, and PostgREST
    // would report the denied read-back of the new row as an insert error.
    const { error } = await ownedInsert(
      "notifications",
      {
        receiver_id: IDS.learner,
        actor_id: IDS.admin,
        title: `${MARKER} admin`,
        type: "system",
      },
      (ownedValues) => admin.from("notifications").insert(ownedValues),
    );
    expect(error).toBeNull();
    expect(
      must(
        await fixtures
          .from("notifications")
          .select("receiver_id")
          .like("title", `${MARKER}%`),
      ),
    ).toEqual([{ receiver_id: IDS.learner }]);
  });

  it("[N5] a learner updates no rows of the student's notification", async () => {
    await fixtureScope().acquire("notifications", 1, ["is_read"], {
      is_read: false,
    });
    const { data, error } = await learner
      .from("notifications")
      .update({ is_read: true })
      .eq("id", 1)
      .select("id");
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(
      must(
        await fixtures
          .from("notifications")
          .select("is_read")
          .eq("id", 1)
          .single(),
      ),
    ).toEqual({ is_read: false });
  });
});

describe("direct privileges on enrollments and user_progress (TM-U13 AC12)", () => {
  const closeMigration = "20261209113843_tm_u13_close_learner_progress_doors";
  const KINDS = [
    "SELECT",
    "INSERT",
    "UPDATE",
    "REFERENCES",
    "SELECT WITH GRANT OPTION",
    "INSERT WITH GRANT OPTION",
    "UPDATE WITH GRANT OPTION",
    "REFERENCES WITH GRANT OPTION",
  ];
  const TABLE_KINDS =
    "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN";
  // The baseline grants ALL on both tables to these four roles; on PostgreSQL 17 ALL includes MAINTAIN.
  const ALL = [
    "DELETE",
    "INSERT",
    "MAINTAIN",
    "REFERENCES",
    "SELECT",
    "TRIGGER",
    "TRUNCATE",
    "UPDATE",
  ];

  const body = async (folder: "migrations" | "rollbacks", file: string) =>
    (
      await readFile(
        new URL(`../../supabase/${folder}/${file}`, import.meta.url),
        "utf8",
      )
    )
      .replace(/^begin;\s*$/m, "")
      .replace(/^commit;\s*$/m, "");

  // Effective privileges, so a grant through PUBLIC or a role membership counts as well as a direct one.
  async function effective(client: pg.Client) {
    const tables = await client.query(
      `select r.rolname || '.' || c.relname as relation
       from pg_roles r cross join pg_class c
       where r.rolname in ('anon', 'authenticated') and c.oid in ('public.enrollments'::regclass, 'public.user_progress'::regclass)
         and has_table_privilege(r.rolname, c.oid, $1)
       order by 1`,
      [TABLE_KINDS],
    );
    const columns = await client.query(
      `select r.rolname || '.' || c.relname || '.' || a.attname || ' ' || k.kind as privilege
       from pg_roles r cross join pg_class c join pg_attribute a on a.attrelid = c.oid cross join unnest($1::text[]) as k(kind)
       where r.rolname in ('anon', 'authenticated') and c.oid in ('public.enrollments'::regclass, 'public.user_progress'::regclass)
         and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.rolname, c.oid, a.attnum, k.kind)
       order by 1`,
      [KINDS],
    );
    return {
      tables: tables.rows.map((row) => row.relation),
      columns: columns.rows.map((row) => row.privilege),
    };
  }

  // The direct ACLs as stored: table entries by grantee, and the column entries of every grantee.
  async function direct(client: pg.Client) {
    const tables = await client.query(
      `select c.relname || ' ' || coalesce(g.rolname, 'PUBLIC') as entry, array_agg(x.privilege_type order by x.privilege_type) as kinds
       from pg_class c cross join aclexplode(c.relacl) x left join pg_roles g on g.oid = x.grantee
       where c.oid in ('public.enrollments'::regclass, 'public.user_progress'::regclass)
       group by 1 order by 1`,
    );
    const columns = await client.query(
      `select distinct c.relname || '.' || a.attname || ' ' || coalesce(g.rolname, 'PUBLIC') || ' ' || x.privilege_type as entry
       from pg_attribute a join pg_class c on c.oid = a.attrelid cross join aclexplode(a.attacl) x left join pg_roles g on g.oid = x.grantee
       where c.oid in ('public.enrollments'::regclass, 'public.user_progress'::regclass) and g.rolname is distinct from 'devspace_api'
       order by 1`,
    );
    return {
      tables: Object.fromEntries(
        tables.rows.map((row) => [row.entry, row.kinds]),
      ),
      columns: columns.rows.map((row) => row.entry),
    };
  }

  async function published(client: pg.Client) {
    expect(
      (
        await client.query(
          "select 1 from pg_publication where pubname = 'supabase_realtime'",
        )
      ).rows,
      "the publication exists",
    ).toHaveLength(1);
    return (
      await client.query(
        `select tablename from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('enrollments', 'user_progress')
         order by 1`,
      )
    ).rows.map((row) => row.tablename as string);
  }

  it("[D1] anon holds nothing and authenticated only SELECT (user_id, course_id) on enrollments", async () => {
    await withPg(async (client) => {
      expect(await effective(client)).toEqual({
        tables: [],
        columns: [
          "authenticated.enrollments.course_id SELECT",
          "authenticated.enrollments.user_id SELECT",
        ],
      });
    });
  });

  it("[D2] user_progress is not in the supabase_realtime publication", async () => {
    await withPg(async (client) => {
      expect(await published(client)).toEqual([]);
    });
  });

  it("[D3] the rollback restores the baseline ACLs and publication, replayed in a transaction that is rolled back", async () => {
    const baselineTables = {
      "enrollments anon": ALL,
      "enrollments authenticated": ALL,
      "enrollments postgres": ALL,
      "enrollments service_role": ALL,
      "user_progress anon": ALL,
      "user_progress authenticated": ALL,
      "user_progress postgres": ALL,
      "user_progress service_role": ALL,
    };
    await withPg(async (client) => {
      const committed = await direct(client);
      expect(
        committed.tables["enrollments anon"],
        "the committed state is the restricted one",
      ).toBeUndefined();
      await client.query("begin");
      try {
        await client.query(
          await body("rollbacks", `${closeMigration}.down.sql`),
        );
        expect(await direct(client)).toEqual({
          tables: baselineTables,
          columns: [],
        });
        expect(await published(client)).toEqual(["user_progress"]);
        expect((await effective(client)).tables).toEqual([
          "anon.enrollments",
          "anon.user_progress",
          "authenticated.enrollments",
          "authenticated.user_progress",
        ]);

        await client.query(await body("migrations", `${closeMigration}.sql`));
        expect(
          await direct(client),
          "the migration replays onto the restored state",
        ).toEqual(committed);
        expect(await published(client)).toEqual([]);
      } finally {
        await client.query("rollback");
      }
      expect(await direct(client), "the committed state is unchanged").toEqual(
        committed,
      );
    });
  });
});
