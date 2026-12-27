// Test plan
// Goal: the quiz is read without its answers and graded by the API, which alone stores answers and completes the lesson
//   (TM-U15 AC1 to AC4, G1 to G3).
// Layer: api (the production build as a process on the test stack, under the network guard).
// Subject: GET /api/learn/quiz (its questions and state) and POST /api/learn/quiz/answer.
// Data: minted users (a learner and another learner enrolled in the fixture course, a user enrolled nowhere, an admin)
//   and owned fixtures: a course with two lessons that have questions, whose texts and explanations are unique to the
//   run, and a second course the learners are not enrolled in. Every row that grades uses its own lesson, so no row
//   depends on another's writes; the answers and the completion it may cause are reserved before the request.
// Invariants: no response, error or log carries a key or an explanation; a refusal writes nothing; a completion exists
//   only once every question of the lesson is solved, and nothing removes it.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { afterAllCleanup } from "../helpers/api-timeout-note";
import {
  apiTestEnv,
  startApi,
  startApiThroughProxy,
  type RunningApi,
} from "../helpers/api-process";
import { POOL_MAX } from "../../backend/src/db/pool";
import {
  apiSessions,
  bearer,
  type MintedSession,
} from "../helpers/api-session";

const stack = inject("apiStack");
const sessions = apiSessions(stack);
const { scope } = sessions;

type Lesson = { id: number; slug: string; questions: number[] };

let api: RunningApi;
let learner: MintedSession;
let other: MintedSession;
let plain: MintedSession;
let admin: MintedSession;
let course: { id: number; slug: string };
let foreign: { id: number; slug: string };

async function insert(table: string, row: Record<string, unknown>) {
  const { data, error } = await scope.db
    .from(table)
    .insert(row)
    .select("id")
    .single();
  if (error) throw new Error(`fixture insert into ${table}: ${error.message}`);
  return (data as { id: number }).id;
}

// Unique texts, so finding one in a response or a log can only mean that the row leaked.
const text = (label: string, part: string) => `${part} ${label} ${scope.tag}`;

async function addQuestion(lessonId: number, label: string, key: string) {
  const question = text(label, "Question");
  await scope.reserve("exercises", { question });
  const id = await insert("exercises", {
    lesson_id: lessonId,
    question,
    option_a: text(label, "OptionA"),
    option_b: text(label, "OptionB"),
    option_c: text(label, "OptionC"),
    option_d: text(label, "OptionD"),
    correct_answer: key,
    explanation: text(label, "Explanation"),
  });
  // Every answer a request below can store is owned before it is sent.
  for (const user of [learner, other, plain, admin])
    await scope.reserve("quiz_answers", {
      user_id: user.userId,
      exercise_id: id,
    });
  return id;
}

async function addLesson(
  label: string,
  keys: string[],
  courseId = course.id,
): Promise<Lesson> {
  const title = scope.label(`TM-U15 lesson ${label}`);
  const slug = `tm-u15-${label}-${scope.tag}`;
  await scope.reserve("lessons", { title });
  const id = await insert("lessons", {
    title,
    slug,
    course_id: courseId,
    content: "TM-U15 fixture",
  });
  for (const user of [learner, other, plain, admin])
    await scope.reserve("user_progress", {
      user_id: user.userId,
      lesson_id: id,
    });
  const questions: number[] = [];
  for (const [index, key] of keys.entries())
    questions.push(await addQuestion(id, `${label}-${index + 1}`, key));
  return { id, slug, questions };
}

beforeAll(async () => {
  learner = await sessions.mint("quiz-learner");
  other = await sessions.mint("quiz-other");
  plain = await sessions.mint("quiz-plain");
  admin = await sessions.mint("quiz-admin");
  await scope.acquire("profiles", admin.userId, ["role"], { role: "user" });
  const promoted = await scope.db
    .from("profiles")
    .update({ role: "admin" })
    .eq("id", admin.userId);
  if (promoted.error) throw new Error(promoted.error.message);

  const addCourse = async (key: string) => {
    const name = scope.label(`TM-U15 course ${key}`);
    const slug = `tm-u15-${key}-${scope.tag}`;
    await scope.reserve("courses", { name });
    return { id: await insert("courses", { name, slug, price: 0 }), slug };
  };
  course = await addCourse("course");
  foreign = await addCourse("foreign");
  for (const user of [learner, other]) {
    await scope.reserve("enrollments", {
      user_id: user.userId,
      course_id: course.id,
    });
    await insert("enrollments", { user_id: user.userId, course_id: course.id });
  }
  api = await startApi(apiTestEnv(stack));
});

afterAll(
  afterAllCleanup("quiz", () => [() => api?.stop(), () => sessions.cleanup()]),
);

const readQuiz = (
  lesson: Lesson,
  session?: MintedSession,
  slug = course.slug,
) =>
  fetch(
    `${api.url}/api/learn/quiz?course=${encodeURIComponent(slug)}&lesson=${encodeURIComponent(lesson.slug)}`,
    { headers: session ? bearer(session) : {} },
  );

const send = (
  body: unknown,
  headers: Record<string, string>,
  target = api.url,
) =>
  fetch(`${target}/api/learn/quiz/answer`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const answer = (session: MintedSession, exerciseId: number, option: string) =>
  send({ exerciseId, answer: option }, bearer(session));

async function graded(session: MintedSession, id: number, option: string) {
  const response = await answer(session, id, option);
  expect(response.status).toBe(200);
  return (await response.json()) as { correct: boolean; completed: boolean };
}

async function answersOf(lesson: Lesson) {
  const { data, error } = await scope.db
    .from("quiz_answers")
    .select("user_id, exercise_id, last_answer, attempts, solved_at")
    .in("exercise_id", lesson.questions)
    .order("exercise_id");
  if (error) throw new Error(error.message);
  return data as {
    user_id: string;
    exercise_id: number;
    last_answer: string;
    attempts: number;
    solved_at: string | null;
  }[];
}

async function completionsOf(lesson: Lesson) {
  const { data, error } = await scope.db
    .from("user_progress")
    .select("user_id, completed_at")
    .eq("lesson_id", lesson.id);
  if (error) throw new Error(error.message);
  return data as { user_id: string; completed_at: string }[];
}

async function expectNothingStored(lesson: Lesson) {
  expect(await answersOf(lesson)).toEqual([]);
  expect(await completionsOf(lesson)).toEqual([]);
}

// The texts of every fixture row start with one of these words and end with the scope's tag.
const LEAK = new RegExp(
  `(Question|Option[ABCD]|Explanation) \\S+ ${scope.tag}`,
);

describe("GET /api/learn/quiz: the questions and the caller's own state (AC1)", () => {
  let lesson: Lesson;
  let second: Lesson;

  beforeAll(async () => {
    lesson = await addLesson("read", ["a", "b", "c"]);
    second = await addLesson("read-second", ["d"]);
    // The learner solved the first question and missed the second; the other learner solved the second and third and
    // completed the lesson, which would change the learner's answer if their rows leaked.
    const row = (
      user: MintedSession,
      exercise: number,
      last: string,
      solved: boolean,
    ) =>
      insert("quiz_answers", {
        user_id: user.userId,
        exercise_id: exercise,
        last_answer: last,
        solved_at: solved ? new Date().toISOString() : null,
      });
    await row(learner, lesson.questions[0], "a", true);
    await row(learner, lesson.questions[1], "a", false);
    await row(other, lesson.questions[1], "b", true);
    await row(other, lesson.questions[2], "c", true);
    await insert("user_progress", {
      user_id: other.userId,
      lesson_id: lesson.id,
    });
  });

  const expected = (label: string, id: number, solved: boolean) => ({
    id,
    question: text(label, "Question"),
    options: ["OptionA", "OptionB", "OptionC", "OptionD"].map((part) =>
      text(label, part),
    ),
    solved,
  });

  it("[AC1] gives an enrolled learner this lesson's questions in order with exactly these keys, their own solved questions and their own completion", async () => {
    const read = async (session: MintedSession) => {
      const response = await readQuiz(lesson, session);
      expect(response.status).toBe(200);
      const raw = await response.text();
      expect(raw).not.toMatch(/correct|explanation|attempts|last_answer/i);
      return JSON.parse(raw);
    };
    const questions = (solved: boolean[]) =>
      solved.map((value, index) =>
        expected(`read-${index + 1}`, lesson.questions[index], value),
      );
    // An exact compare: a further key in a question fails it.
    const mine = await read(learner);
    expect(mine.questions).toEqual(questions([true, false, false]));
    expect(mine.completed).toBe(false);
    const theirs = await read(other);
    expect(theirs.questions).toEqual(questions([false, true, true]));
    expect(theirs.completed).toBe(true);
    // An admin who is not enrolled reads the same questions with nothing solved.
    const admins = await read(admin);
    expect(admins.questions).toEqual(questions([false, false, false]));
    expect(admins.completed).toBe(false);
  });

  it("[AC1] another lesson of the course gives its own question only", async () => {
    const body = await (await readQuiz(second, learner)).json();
    expect(body.questions).toEqual([
      expected("read-second-1", second.questions[0], false),
    ]);
  });

  it("[AC1] a caller without a session or without access gets no question", async () => {
    for (const [session, status] of [
      [undefined, 401],
      [plain, 403],
    ] as const) {
      const response = await readQuiz(lesson, session);
      expect(response.status).toBe(status);
      const raw = await response.text();
      expect(raw).not.toMatch(LEAK);
      expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
        "message",
        "statusCode",
      ]);
    }
  });
});

describe("POST /api/learn/quiz/answer: the refusals (AC2)", () => {
  let lesson: Lesson;
  let closed: Lesson;

  beforeAll(async () => {
    lesson = await addLesson("refuse", ["a"]);
    closed = await addLesson("refuse-foreign", ["a"], foreign.id);
  });

  it("[AC2] no session is 401 and stores nothing", async () => {
    const response = await send(
      { exerciseId: lesson.questions[0], answer: "a" },
      {},
    );
    expect(response.status).toBe(401);
    await expectNothingStored(lesson);
  });

  it("[AC2] a cross-site request with the session cookie is 403 and stores nothing", async () => {
    const body = { exerciseId: lesson.questions[0], answer: "a" };
    const response = await send(body, {
      cookie: learner.cookie,
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    });
    expect(response.status).toBe(403);
    await expectNothingStored(lesson);
  });

  it("[AC2] a malformed body is 400 and stores nothing", async () => {
    const exerciseId = lesson.questions[0];
    for (const body of [
      {},
      { exerciseId },
      { answer: "a" },
      { exerciseId, answer: "e" },
      { exerciseId, answer: "A" },
      { exerciseId, answer: null },
      { exerciseId: exerciseId + 0.5, answer: "a" },
      { exerciseId: String(exerciseId), answer: "a" },
      { exerciseId: 0, answer: "a" },
    ]) {
      const response = await send(body, bearer(learner));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toMatchObject({
        message: "Dữ liệu không hợp lệ.",
      });
    }
    await expectNothingStored(lesson);
  });

  it("[AC2] an unknown question is 404", async () => {
    const response = await answer(learner, 2_000_000_000, "a");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      message: "Not Found",
      statusCode: 404,
    });
  });

  it("[AC2] a caller without access to the question's own course is 403, learns nothing about the answer and stores nothing", async () => {
    // The learner is enrolled in the first course only; naming it, its lesson or another user changes nothing.
    for (const [session, target] of [
      [plain, lesson],
      [learner, closed],
    ] as const)
      for (const option of ["a", "b"]) {
        const response = await send(
          {
            exerciseId: target.questions[0],
            answer: option,
            lessonId: lesson.id,
            courseId: course.id,
            userId: other.userId,
          },
          bearer(session),
        );
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
          message: "Forbidden",
          statusCode: 403,
        });
      }
    await expectNothingStored(lesson);
    await expectNothingStored(closed);
  });

  it("[AC2] an admin who is not enrolled is graded, for their own account only", async () => {
    const own = await addLesson("admin", ["a"]);
    const response = await send(
      { exerciseId: own.questions[0], answer: "a", userId: learner.userId },
      bearer(admin),
    );
    expect(await response.json()).toEqual({ correct: true, completed: true });
    expect((await answersOf(own)).map((row) => row.user_id)).toEqual([
      admin.userId,
    ]);
    expect((await completionsOf(own)).map((row) => row.user_id)).toEqual([
      admin.userId,
    ]);
  });
});

describe("POST /api/learn/quiz/answer: grading, storage and completion (AC2 to AC4)", () => {
  it("[AC2] [BL-010] a key stored with another case and spaces accepts its option and refuses the others", async () => {
    const lesson = await addLesson("legacy", [" B "]);
    expect(await graded(learner, lesson.questions[0], "a")).toEqual({
      correct: false,
      completed: false,
    });
    expect(await graded(learner, lesson.questions[0], "b")).toEqual({
      correct: true,
      completed: true,
    });
  });

  it("[AC3] wrong, right, then wrong again keeps one row: the last answer and the count change, the first solved time does not", async () => {
    const lesson = await addLesson("store", ["b", "a"]);
    const [id] = lesson.questions;
    const own = async () => {
      const rows = await answersOf(lesson);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        user_id: learner.userId,
        exercise_id: id,
      });
      return rows[0];
    };
    expect((await graded(learner, id, "a")).correct).toBe(false);
    expect(await own()).toMatchObject({
      last_answer: "a",
      attempts: 1,
      solved_at: null,
    });
    expect((await graded(learner, id, "b")).correct).toBe(true);
    const solved = await own();
    expect(solved).toMatchObject({ last_answer: "b", attempts: 2 });
    expect(solved.solved_at).not.toBeNull();
    expect((await graded(learner, id, "d")).correct).toBe(false);
    expect(await own()).toMatchObject({
      last_answer: "d",
      attempts: 3,
      solved_at: solved.solved_at,
    });
    expect((await graded(learner, id, "b")).correct).toBe(true);
    expect(await own()).toMatchObject({
      last_answer: "b",
      attempts: 4,
      solved_at: solved.solved_at,
    });
    const body = await (await readQuiz(lesson, learner)).json();
    expect(
      body.questions.map((question: { solved: boolean }) => question.solved),
    ).toEqual([true, false]);
  });

  it("[AC4] the lesson is completed by the right answer to its last unsolved question, in any order, and never by a wrong one", async () => {
    const lesson = await addLesson("complete", ["a", "b", "c"]);
    const [first, second, third] = lesson.questions;
    // Another learner's solved question counts for them alone.
    await graded(other, second, "b");
    expect(await graded(learner, third, "c")).toEqual({
      correct: true,
      completed: false,
    });
    expect(await graded(learner, first, "a")).toEqual({
      correct: true,
      completed: false,
    });
    expect(await graded(learner, second, "a")).toEqual({
      correct: false,
      completed: false,
    });
    expect(await completionsOf(lesson)).toEqual([]);
    expect(await graded(learner, second, "b")).toEqual({
      correct: true,
      completed: true,
    });
    expect((await completionsOf(lesson)).map((row) => row.user_id)).toEqual([
      learner.userId,
    ]);
  });

  it("[AC4] a redo and a question added later leave the completion as it was, and grading still reports it", async () => {
    const lesson = await addLesson("keep", ["a"]);
    await graded(learner, lesson.questions[0], "a");
    const before = await completionsOf(lesson);
    expect(before).toHaveLength(1);
    // A wrong answer in a redo.
    expect(await graded(learner, lesson.questions[0], "b")).toEqual({
      correct: false,
      completed: true,
    });
    lesson.questions.push(await addQuestion(lesson.id, "keep-added", "c"));
    expect(await graded(learner, lesson.questions[1], "a")).toEqual({
      correct: false,
      completed: true,
    });
    expect(await completionsOf(lesson)).toEqual(before);
    const body = await (await readQuiz(lesson, learner)).json();
    expect(body.completed).toBe(true);
    expect(
      body.questions.map((question: { solved: boolean }) => question.solved),
    ).toEqual([true, false]);
  });

  it("[AC4] when the last unsolved question was deleted, a right answer to a solved one completes the lesson and a wrong one does not", async () => {
    const lesson = await addLesson("reopen", ["a", "b"]);
    await graded(learner, lesson.questions[0], "a");
    const removed = await scope.db
      .from("exercises")
      .delete()
      .eq("id", lesson.questions[1]);
    expect(removed.error).toBeNull();
    expect(await graded(learner, lesson.questions[0], "b")).toEqual({
      correct: false,
      completed: false,
    });
    expect(await completionsOf(lesson)).toEqual([]);
    expect(await graded(learner, lesson.questions[0], "a")).toEqual({
      correct: true,
      completed: true,
    });
    expect(await completionsOf(lesson)).toHaveLength(1);
  });
});

// A connection of the test holds the grading lock of one learner and lesson, so the requests are known to have looked
// the question up and to wait, not assumed to overlap.
async function withHeldLock(
  user: MintedSession,
  lesson: Lesson,
  run: (lock: {
    waiters(count: number): Promise<number[]>;
    release(): Promise<void>;
  }) => Promise<void>,
) {
  const holder = new pg.Client({ connectionString: stack.dbUrl });
  await holder.connect();
  const key = [`${user.userId}:${lesson.id}`];
  try {
    await holder.query(
      "select pg_advisory_lock(hashtextextended($1::text, 0))",
      key,
    );
    await run({
      async waiters(count) {
        let pids: number[] = [];
        await expect
          .poll(
            async () => {
              const { rows } = await holder.query<{ pid: number }>(
                `select pid from pg_locks where locktype = 'advisory' and not granted
                 and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1::text, 0)`,
                key,
              );
              pids = rows.map((row) => row.pid);
              return pids.length;
            },
            { timeout: 10_000 },
          )
          .toBe(count);
        return pids;
      },
      async release() {
        await holder.query(
          "select pg_advisory_unlock(hashtextextended($1::text, 0))",
          key,
        );
      },
    });
  } finally {
    await holder.end();
  }
}

describe("grading that has to wait (AC2, AC4, G2)", () => {
  it("[AC4] two right answers to the last two questions, graded at the same time, complete the lesson once", async () => {
    const lesson = await addLesson("race", ["a", "b"]);
    await withHeldLock(learner, lesson, async ({ waiters, release }) => {
      const both = Promise.all([
        graded(learner, lesson.questions[0], "a"),
        graded(learner, lesson.questions[1], "b"),
      ]);
      await waiters(2);
      await release();
      const results = await both;
      expect(results.map((result) => result.correct)).toEqual([true, true]);
      // The one graded second reports the completion.
      expect(results.map((result) => result.completed).sort()).toEqual([
        false,
        true,
      ]);
    });
    expect((await completionsOf(lesson)).map((row) => row.user_id)).toEqual([
      learner.userId,
    ]);
  });

  it("[AC2] a question deleted while its grading waits is 404, not an outage, and stores nothing", async () => {
    const lesson = await addLesson("deleted", ["a"]);
    await withHeldLock(learner, lesson, async ({ waiters, release }) => {
      const pending = answer(learner, lesson.questions[0], "a");
      await waiters(1);
      const removed = await scope.db
        .from("exercises")
        .delete()
        .eq("id", lesson.questions[0]);
      expect(removed.error).toBeNull();
      await release();
      const response = await pending;
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: "Not Found",
        statusCode: 404,
      });
    });
    await expectNothingStored(lesson);
  });

  it("[AC1] [AC2] a grading whose connection the database ends is 503 with no detail, stores nothing, and the API keeps answering", async () => {
    const lesson = await addLesson("ended", ["a"]);
    await withHeldLock(learner, lesson, async ({ waiters, release }) => {
      const pending = answer(learner, lesson.questions[0], "a");
      const [pid] = await waiters(1);
      const killer = new pg.Client({ connectionString: stack.dbUrl });
      await killer.connect();
      try {
        await killer.query("select pg_terminate_backend($1)", [pid]);
      } finally {
        await killer.end();
      }
      const response = await pending;
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        message: "Service Unavailable",
        statusCode: 503,
      });
      await release();
    });
    // The first error, not the one of the rollback that failed after it.
    expect(api.output()).toContain("quiz answer read failed (57P01)");
    await expectNothingStored(lesson);
    expect(await graded(learner, lesson.questions[0], "a")).toEqual({
      correct: true,
      completed: true,
    });
  });

  it("[AC2] gradings whose connection ends as their transaction begins, more of them than the pool holds, leave the API serving", async () => {
    const lesson = await addLesson("begin", ["a"]);
    const proxied = await startApiThroughProxy(stack);
    const body = { exerciseId: lesson.questions[0], answer: "a" };
    const grade = () => send(body, bearer(learner), proxied.api.url);
    try {
      proxied.proxy.cutOn = /^begin/i;
      for (let n = 0; n <= POOL_MAX; n++)
        expect((await grade()).status).toBe(503);
      const begins = proxied.proxy.statements.filter((s) => /^begin/i.test(s));
      expect(begins, "every failure was at `begin`").toHaveLength(POOL_MAX + 1);
      await expectNothingStored(lesson);

      proxied.proxy.cutOn = null;
      const response = await grade();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ correct: true, completed: true });
    } finally {
      await proxied.stop();
    }
  });

  it("[AC2] a refusal whose rollback fails keeps its status, and its connection does not serve the next grading", async () => {
    const lesson = await addLesson("rollback", ["a"]);
    const proxied = await startApiThroughProxy(stack);
    const grade = (exerciseId: number) =>
      send({ exerciseId, answer: "a" }, bearer(learner), proxied.api.url);
    try {
      proxied.proxy.misspell = "rollback";
      expect((await grade(2_000_000_000)).status).toBe(404);
      proxied.proxy.misspell = null;
      expect((await grade(lesson.questions[0])).status).toBe(200);
    } finally {
      await proxied.stop();
    }
  });
});

describe("what the API writes to its log (AC1, G3)", () => {
  it("[AC1] after a wrong answer, a 404 and a failed grading, the output holds no question, option or explanation", async () => {
    const lesson = await addLesson("log", ["a"]);
    await graded(learner, lesson.questions[0], "b");
    expect((await answer(learner, 2_000_000_000, "a")).status).toBe(404);
    await withHeldLock(learner, lesson, async ({ waiters, release }) => {
      const pending = answer(learner, lesson.questions[0], "a");
      const [pid] = await waiters(1);
      const killer = new pg.Client({ connectionString: stack.dbUrl });
      await killer.connect();
      try {
        await killer.query("select pg_cancel_backend($1)", [pid]);
      } finally {
        await killer.end();
      }
      expect((await pending).status).toBe(503);
      await release();
    });
    const output = api.output();
    // The failure was logged by its PostgreSQL code (57014, a cancelled query), so the output is the one to search.
    expect(output).toContain("quiz answer read failed (57014)");
    expect(output).not.toMatch(LEAK);
    expect(output).not.toMatch(/correct_answer|correctAnswer/);
    expect(output).not.toContain(learner.userId);
  });
});
