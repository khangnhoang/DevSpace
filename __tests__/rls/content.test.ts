// Test plan
// Goal: course content is public except the private lesson columns and the exercises, and only an admin writes it.
// Layer: rls (local Supabase stack, requests through the API as each actor).
// Subject: policies and column grants on courses, chapters, lessons and exercises (H2-1b, baseline policies), and the
//   TM-U15 restriction of exercises with its rollback and snapshot guard.
// Allowed paths: anyone reads courses, chapters and the granted lesson columns; an admin reads all exercises and
//   writes content, exercises included.
// Denied paths: anon and learner read lessons.content or video_url; anon holds no privilege on exercises or
//   its sequence; a learner, enrolled or not, reads and writes no exercise; a learner inserts, updates or deletes
//   courses, chapters and lessons.
// Known bugs: none.
// Invariants: the seed rows (courses 1 and 2, chapters 1 and 2, lessons 1 to 4) are never write targets; rows a
//   test inserts, including the [C7] update and delete targets, have recorded intents/IDs and are deleted
//   afterwards through the service role without sweeping other markers.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EXERCISE_DRIFTS,
  exercisePrivileges,
  proveExerciseAccessRefuses,
  proveExerciseAccessRollback,
} from "./exercise-access-probe";
import {
  admin,
  anon,
  expectDenied,
  fixtures,
  fixtureScope,
  IDS,
  learner,
  must,
  student,
  startFixtureScope,
  finishFixtureScope,
  ownedInsert,
} from "./helpers";

const MARKER = `rls-test-${randomUUID()}`;
const LESSON_COLUMNS =
  "id, title, slug, course_id, chapter_id, order_index, created_at, has_video, word_count";

beforeEach(() => {
  startFixtureScope();
});
afterEach(finishFixtureScope);

const ids = (rows: { id: number }[] | null) =>
  (rows ?? []).map((row) => row.id).sort((a, b) => a - b);

describe("public reads", () => {
  it("[C1] anon reads the seed courses and chapters", async () => {
    const courses = await anon.from("courses").select("id");
    const chapters = await anon.from("chapters").select("id");
    expect(courses.error).toBeNull();
    expect(ids(courses.data)).toEqual([1, 2]);
    expect(chapters.error).toBeNull();
    expect(ids(chapters.data)).toEqual([1, 2]);
  });

  it("[C2] anon reads the four lessons through the granted columns", async () => {
    const { data, error } = await anon.from("lessons").select(LESSON_COLUMNS);
    expect(error).toBeNull();
    expect(ids(data)).toEqual([1, 2, 3, 4]);
  });
});

describe("private lesson columns", () => {
  const actors = { anon, learner };
  it.each([
    ["anon", "content"],
    ["anon", "video_url"],
    ["learner", "content"],
    ["learner", "video_url"],
  ] as const)("[C3] %s cannot select lessons.%s", async (actor, column) => {
    const { data, error } = await actors[actor].from("lessons").select(column);
    expect(data).toBeNull();
    expectDenied(error);
  });
});

describe("exercises", () => {
  const question = (label: string) => ({
    lesson_id: 3,
    question: fixtureScope().label(label),
    option_a: "a",
    option_b: "b",
    option_c: "c",
    option_d: "d",
    correct_answer: "a",
  });
  const stored = async (text: string) =>
    must(
      await fixtures
        .from("exercises")
        .select("id, question, correct_answer")
        .eq("question", text),
    );

  it("[C4] anon is refused on exercises, read and write", async () => {
    expect(must(await fixtures.from("exercises").select("id"))).toHaveLength(3);
    const values = question("anon question");
    await fixtureScope().reserve("exercises", { question: values.question });

    expectDenied((await anon.from("exercises").select("id")).error);
    expectDenied((await anon.from("exercises").insert(values)).error);
    expect(await stored(values.question)).toEqual([]);
  });

  it("[C4] a learner enrolled nowhere reads no exercises", async () => {
    expect(must(await fixtures.from("exercises").select("id"))).toHaveLength(3);

    const { data, error } = await learner.from("exercises").select("id");
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("[C5] a student reads no exercise of the course they are enrolled in", async () => {
    expect(
      must(
        await fixtures
          .from("enrollments")
          .select("id")
          .match({ user_id: IDS.student, course_id: 2 }),
      ),
    ).toHaveLength(1);
    expect(
      must(
        await fixtures.from("lessons").select("course_id").eq("id", 3).single(),
      ),
    ).toEqual({ course_id: 2 });
    expect(
      ids(
        must(await fixtures.from("exercises").select("id").eq("lesson_id", 3)),
      ),
    ).toEqual([1, 2]);

    for (const columns of ["id", "correct_answer"]) {
      const { data, error } = await student
        .from("exercises")
        .select(columns)
        .eq("lesson_id", 3);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
  });

  it("[C5] a student inserts, updates and deletes no exercise of their course", async () => {
    const values = question("student target");
    const refused = question("student question");
    for (const row of [values, refused])
      await fixtureScope().reserve("exercises", { question: row.question });
    const { id } = must(
      await fixtures.from("exercises").insert(values).select("id").single(),
    );

    expectDenied((await student.from("exercises").insert(refused)).error);
    expect(await stored(refused.question)).toEqual([]);
    expect(
      (
        await student
          .from("exercises")
          .update({ correct_answer: "b" })
          .eq("id", id)
      ).error,
    ).toBeNull();
    expect(
      (await student.from("exercises").delete().eq("id", id)).error,
    ).toBeNull();
    expect(await stored(values.question)).toEqual([
      { id, question: values.question, correct_answer: "a" },
    ]);
  });

  it("[C6] an admin reads all seed exercises", async () => {
    const { data, error } = await admin.from("exercises").select("id");
    expect(error).toBeNull();
    expect(ids(data)).toEqual([1, 2, 3]);
  });

  it("[C9] an admin adds questions in bulk, edits and deletes them, and reads each result back", async () => {
    const rows = [question("admin one"), question("admin two")];
    for (const row of rows)
      await fixtureScope().reserve("exercises", { question: row.question });

    // No id is sent: the identity default supplies it without a grant on the sequence.
    const created = await admin
      .from("exercises")
      .insert(rows)
      .select("id, question");
    expect(created.error).toBeNull();
    expect(created.data?.map((row) => row.question)).toEqual(
      rows.map((row) => row.question),
    );
    const id = created.data![0].id;

    const updated = await admin
      .from("exercises")
      .update({ correct_answer: "c" })
      .eq("id", id)
      .select("id, correct_answer");
    expect(updated.error).toBeNull();
    expect(updated.data).toEqual([{ id, correct_answer: "c" }]);

    const deleted = await admin
      .from("exercises")
      .delete()
      .eq("id", id)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual([{ id }]);
    expect(await stored(rows[0].question)).toEqual([]);
    expect(await stored(rows[1].question)).toHaveLength(1);
  });

  it("[C10] anon holds no privilege on exercises or its sequence, and authenticated only the four row commands", async () => {
    expect(await exercisePrivileges()).toEqual([
      { role: "anon", table: [], column: false, sequence: false },
      {
        role: "authenticated",
        table: ["SELECT", "INSERT", "UPDATE", "DELETE"],
        column: true,
        sequence: false,
      },
    ]);
  });

  it(
    "[C11] the TM-U15 restriction has the reviewed policies and ACLs, its rollback restores the earlier ones exactly, and it replays",
    proveExerciseAccessRollback,
  );

  it.each(EXERCISE_DRIFTS)(
    "[C12] the TM-U15 restriction refuses %s",
    async (_case, drift, message) => {
      await proveExerciseAccessRefuses(drift, message);
    },
  );
});

describe("a learner cannot write content", () => {
  const newRows = {
    courses: { name: `${MARKER} course`, slug: `${MARKER}-course`, price: 0 },
    chapters: { course_id: 1, title: `${MARKER} chapter`, order_index: 9 },
    lessons: {
      course_id: 1,
      chapter_id: 1,
      title: `${MARKER} lesson`,
      slug: `${MARKER}-lesson`,
      order_index: 9,
    },
  } as const;
  const targetRows = {
    courses: {
      name: `${MARKER} target course`,
      slug: `${MARKER}-target-course`,
      price: 0,
    },
    chapters: {
      course_id: 1,
      title: `${MARKER} target chapter`,
      order_index: 9,
    },
    lessons: {
      course_id: 1,
      chapter_id: 1,
      title: `${MARKER} target lesson`,
      slug: `${MARKER}-target-lesson`,
      order_index: 9,
    },
  } as const;
  // Cleanup has adopted the fixture ID before any update, including a regressed allowed update.
  const changes = {
    courses: { name: `${MARKER} changed by learner` },
    chapters: { title: `${MARKER} changed by learner` },
    lessons: { title: `${MARKER} changed by learner` },
  } as const;
  const unchangedColumn = {
    courses: "name",
    chapters: "title",
    lessons: "title",
  } as const;

  describe.each(["courses", "chapters", "lessons"] as const)("%s", (table) => {
    it(`[C7] cannot insert a valid row into ${table}`, async () => {
      const before = must(await fixtures.from(table).select("id")).length;

      const { data, error } = await ownedInsert(
        table,
        newRows[table],
        (ownedValues) =>
          learner
            .from(table)
            .insert<(typeof newRows)[typeof table]>(ownedValues)
            .select("id"),
      );
      expect(data).toBeNull();
      expectDenied(error);
      expect(must(await fixtures.from(table).select("id"))).toHaveLength(
        before,
      );
    });

    // The update and delete targets are marker rows made here, not seed rows: if a write policy regresses, only
    // rows that afterEach already removes are touched (a deleted seed course would cascade into its children).
    it(`[C7] updates no row of ${table}`, async () => {
      const column = unchangedColumn[table];
      const { id } = must(
        await ownedInsert(table, targetRows[table], (ownedValues) =>
          fixtures
            .from(table)
            .insert<(typeof targetRows)[typeof table]>(ownedValues)
            .select("id")
            .single(),
        ),
      );
      const before = must(
        await fixtures
          .from(table)
          .select(`id, ${column}`)
          .eq("id", id)
          .single(),
      );

      const { data, error } = await learner
        .from(table)
        .update(changes[table])
        .eq("id", id)
        .select("id");
      expect(error).toBeNull();
      expect(data).toEqual([]);
      expect(
        must(
          await fixtures
            .from(table)
            .select(`id, ${column}`)
            .eq("id", id)
            .single(),
        ),
      ).toEqual(before);
    });

    it(`[C7] deletes no row of ${table}`, async () => {
      const { id } = must(
        await ownedInsert(table, targetRows[table], (ownedValues) =>
          fixtures
            .from(table)
            .insert<(typeof targetRows)[typeof table]>(ownedValues)
            .select("id")
            .single(),
        ),
      );

      const { data, error } = await learner
        .from(table)
        .delete()
        .eq("id", id)
        .select("id");
      expect(error).toBeNull();
      expect(data).toEqual([]);
      expect(
        must(await fixtures.from(table).select("id").eq("id", id)),
      ).toHaveLength(1);
    });
  });
});

describe("admin content writes", () => {
  it("[C8] an admin inserts, updates and deletes a chapter", async () => {
    const created = await ownedInsert(
      "chapters",
      { course_id: 1, title: `${MARKER} chapter`, order_index: 9 },
      (ownedValues) =>
        admin.from("chapters").insert(ownedValues).select("id, title"),
    );
    expect(created.error).toBeNull();
    expect(created.data).toHaveLength(1);
    const id = created.data![0].id;

    const updated = await admin
      .from("chapters")
      .update({ title: `${MARKER} renamed` })
      .eq("id", id)
      .select("title");
    expect(updated.error).toBeNull();
    expect(updated.data).toEqual([{ title: `${MARKER} renamed` }]);

    const deleted = await admin
      .from("chapters")
      .delete()
      .eq("id", id)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual([{ id }]);
    expect(
      must(await fixtures.from("chapters").select("id").eq("id", id)),
    ).toEqual([]);
  });
});
