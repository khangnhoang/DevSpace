// Test plan
// Goal: the progress, course-state and dashboard routes answer from the session's own rows only, behind the same
//   verdicts as the lesson routes, and a progress write needs access to the lesson's own course (TM-U13 AC3, AC4,
//   unit decision 1, G1, G2; the api half of N1, N2 and E4).
// Layer: api (the production build as a process on the test stack, under the network guard).
// Subject: GET and POST /api/learn/progress, GET /api/courses/:id/me, GET /api/courses/:id/continue,
//   GET /api/profile/courses.
// Data: minted users (a learner, another learner enrolled in the same course with different progress, a user
//   enrolled nowhere, an admin) whose setup state the reads and the refusals depend on and no row changes, and one
//   writer per row that saves (a learner enrolled in P, or a second admin) whose state only that row changes, so no row
//   depends on another's writes or order; owned fixtures: course P with two ordered chapters, a lesson with an exercise, a
//   lesson filed under another course's chapter and a lesson with no chapter; course Q, whose lessons X and Z are
//   filed under P's chapters while their course_id is Q; course E with one lesson and no chapter; an empty course; a
//   paid course. Every enrollment and progress row of a minted user is reserved by user before anything writes it.
// Invariants: a refused write saves nothing; a write is saved for the session's user only; every read holds the
//   caller's rows only, also when another learner's rows in the same course would change the answer.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { afterAllCleanup } from "../helpers/api-timeout-note";
import { apiTestEnv, startApi, type RunningApi } from "../helpers/api-process";
import {
  apiSessions,
  bearer,
  type MintedSession,
} from "../helpers/api-session";

const stack = inject("apiStack");
const sessions = apiSessions(stack);
const { scope } = sessions;

let api: RunningApi;
let learner: MintedSession;
let other: MintedSession;
let plain: MintedSession;
let admin: MintedSession;
// Each starts with no progress. Only its own row writes; `exercise` is refused in both of its rows.
const writer = {} as Record<
  "exercise" | "repeat" | "named" | "sequence" | "admin",
  MintedSession
>;

type Fixture = { id: number; slug: string };
let questionId: number;
const course = {} as Record<"p" | "q" | "e" | "empty" | "paid", Fixture>;
const lesson = {} as Record<
  "l1" | "l2" | "l3" | "y" | "loose" | "x" | "z" | "q1" | "e1" | "r1",
  Fixture
>;

async function insert(table: string, row: Record<string, unknown>) {
  const { data, error } = await scope.db
    .from(table)
    .insert(row)
    .select("id")
    .single();
  if (error) throw new Error(`fixture insert into ${table}: ${error.message}`);
  return (data as { id: number }).id;
}

beforeAll(async () => {
  learner = await sessions.mint("progress-learner");
  other = await sessions.mint("progress-other");
  plain = await sessions.mint("progress-plain");
  admin = await sessions.mint("progress-admin");
  await scope.acquire("profiles", admin.userId, ["role"], { role: "user" });
  const promoted = await scope.db
    .from("profiles")
    .update({ role: "admin" })
    .eq("id", admin.userId);
  if (promoted.error) throw new Error(promoted.error.message);

  for (const [key, price] of [
    ["p", 0],
    ["q", 0],
    ["e", 0],
    ["empty", 0],
    ["paid", 90000],
  ] as const) {
    const name = scope.label(`TM-U13 progress course ${key}`);
    const slug = `tm-u13-progress-${key}-${scope.tag}`;
    await scope.reserve("courses", { name });
    course[key] = { id: await insert("courses", { name, slug, price }), slug };
  }
  const chapter = async (key: string, courseId: number, order: number) => {
    const title = scope.label(`TM-U13 chapter ${key}`);
    await scope.reserve("chapters", { title });
    return insert("chapters", {
      course_id: courseId,
      title,
      order_index: order,
    });
  };
  const p1 = await chapter("p1", course.p.id, 1);
  const p2 = await chapter("p2", course.p.id, 2);
  const q1 = await chapter("q1", course.q.id, 3);
  const add = async (
    key: keyof typeof lesson,
    courseId: number,
    chapterId: number | null,
    order: number | null,
  ) => {
    const title = scope.label(`TM-U13 lesson ${key}`);
    const slug = `tm-u13-${key}-${scope.tag}`;
    await scope.reserve("lessons", { title });
    lesson[key] = {
      id: await insert("lessons", {
        title,
        slug,
        course_id: courseId,
        chapter_id: chapterId,
        order_index: order,
      }),
      slug,
    };
  };
  // Inserted out of order: the answers below follow chapter and lesson order, not ids.
  await add("loose", course.p.id, null, 1);
  await add("l3", course.p.id, p2, 1);
  await add("l2", course.p.id, p1, 2);
  await add("l1", course.p.id, p1, 1);
  // Course P's own lesson under course Q's chapter, which comes after both of P's chapters.
  await add("y", course.p.id, q1, 1);
  // Course Q's lessons filed under P's chapters: X is in P's outline, Z is the target of a refused write.
  await add("x", course.q.id, p2, 2);
  await add("z", course.q.id, p1, 3);
  await add("q1", course.q.id, q1, 2);
  await add("e1", course.e.id, null, 1);
  await add("r1", course.paid.id, null, 1);
  const question = scope.label("TM-U13 question l1");
  await scope.reserve("exercises", { question });
  questionId = await insert("exercises", {
    lesson_id: lesson.l1.id,
    question,
    option_a: "a",
    option_b: "b",
    option_c: "c",
    option_d: "d",
    correct_answer: "a",
  });

  // Every enrollment and progress row written below or by a request, a refused one included, is owned by the scope.
  const own = async (
    table: string,
    user: MintedSession,
    column: string,
    ids: number[],
  ) => {
    for (const id of ids)
      await scope.reserve(table, { user_id: user.userId, [column]: id });
  };
  await own("enrollments", learner, "course_id", [course.p.id, course.e.id]);
  await own("enrollments", other, "course_id", [course.p.id]);
  await own(
    "user_progress",
    learner,
    "lesson_id",
    ids("x", "q1", "l2", "z", "r1"),
  );
  await own("user_progress", other, "lesson_id", ids("l1", "l2", "l3"));
  await own("user_progress", plain, "lesson_id", ids("l2"));

  for (const id of [course.p.id, course.e.id])
    await insert("enrollments", { user_id: learner.userId, course_id: id });
  await insert("enrollments", {
    user_id: other.userId,
    course_id: course.p.id,
  });
  // The learner completed X (filed in P, owned by Q) and Q1 (all Q's); the other learner completed P's first two
  // lessons, which would move the learner's allowed and continue lessons if their rows leaked.
  for (const id of [lesson.x.id, lesson.q1.id])
    await insert("user_progress", { user_id: learner.userId, lesson_id: id });
  for (const id of [lesson.l1.id, lesson.l2.id])
    await insert("user_progress", { user_id: other.userId, lesson_id: id });

  // The writers: learners enrolled in P with no progress, and an admin enrolled nowhere. Each reserves the progress
  // rows its row may write.
  const targets = {
    exercise: ids("l1", "l2"),
    repeat: ids("l2"),
    named: ids("l3"),
    sequence: ids("l1", "l2", "l3", "y"),
  } as const;
  for (const [key, lessons] of Object.entries(targets) as [
    keyof typeof targets,
    readonly number[],
  ][]) {
    writer[key] = await sessions.mint(`progress-writer-${key.toLowerCase()}`);
    await own("enrollments", writer[key], "course_id", [course.p.id]);
    await insert("enrollments", {
      user_id: writer[key].userId,
      course_id: course.p.id,
    });
    await own("user_progress", writer[key], "lesson_id", [...lessons]);
  }
  await scope.reserve("quiz_answers", {
    user_id: writer.sequence.userId,
    exercise_id: questionId,
  });
  writer.admin = await sessions.mint("progress-writer-admin");
  await scope.acquire("profiles", writer.admin.userId, ["role"], {
    role: "user",
  });
  const writerPromoted = await scope.db
    .from("profiles")
    .update({ role: "admin" })
    .eq("id", writer.admin.userId);
  if (writerPromoted.error) throw new Error(writerPromoted.error.message);
  await own("user_progress", writer.admin, "lesson_id", ids("l2"));
  api = await startApi(apiTestEnv(stack));
});

afterAll(
  afterAllCleanup("progress", () => [
    () => api?.stop(),
    () => sessions.cleanup(),
  ]),
);

const get = (path: string, session?: MintedSession) =>
  fetch(`${api.url}${path}`, { headers: session ? bearer(session) : {} });
const progressPath = (slug: string) =>
  `/api/learn/progress?course=${encodeURIComponent(slug)}`;
const write = (session: MintedSession | null, body: unknown) =>
  fetch(`${api.url}/api/learn/progress`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(session ? bearer(session) : {}),
    },
    body: JSON.stringify(body),
  });

const REFUSALS: Record<number, { message: string; statusCode: number }> = {
  401: { message: "Unauthorized", statusCode: 401 },
  403: { message: "Forbidden", statusCode: 403 },
  404: { message: "Not Found", statusCode: 404 },
};

async function expectRefusal(response: Response, status: 401 | 403 | 404) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(REFUSALS[status]);
}

async function expect400(response: Response, label: string) {
  expect(response.status, label).toBe(400);
  expect(await response.json()).toMatchObject({
    message: "Dữ liệu không hợp lệ.",
  });
}

async function progressOf(user: MintedSession) {
  const { data, error } = await scope.db
    .from("user_progress")
    .select("lesson_id")
    .eq("user_id", user.userId)
    .order("lesson_id");
  if (error) throw new Error(error.message);
  return (data as { lesson_id: number }[]).map((row) => row.lesson_id);
}

const ids = (...keys: (keyof typeof lesson)[]) =>
  keys.map((key) => lesson[key].id).sort((a, b) => a - b);
const pick = (key: keyof typeof lesson) => ({
  id: lesson[key].id,
  slug: lesson[key].slug,
});

describe("GET /api/learn/progress (AC4 verdicts, N1)", () => {
  it("[AC4] the refusals come in the order session (401), course (404), access (403)", async () => {
    await expectRefusal(await get(progressPath(course.p.slug)), 401);
    for (const session of [plain, learner, admin])
      await expectRefusal(
        await get(progressPath("no-such-course"), session),
        404,
      );
    await expectRefusal(await get(progressPath(course.p.slug), plain), 403);
    // Enrolled in P and E only: Q, where the learner has progress, is still refused.
    await expectRefusal(await get(progressPath(course.q.slug), learner), 403);
    await expect400(await get("/api/learn/progress", learner), "no course");
  });

  it("[N1] the completed ids are the caller's among the lessons of the course's outline and of its own course_id, and the allowed lesson is the first the caller has not completed", async () => {
    const response = await get(progressPath(course.p.slug), learner);
    expect(response.status).toBe(200);
    // X is Q's lesson filed under P's chapter and is marked; Q1 is Q's lesson elsewhere and is not.
    expect(await response.json()).toEqual({
      completedLessonIds: ids("x"),
      allowedLesson: pick("l1"),
    });
  });

  it("[N1] another learner in the same course gets their own answer, so neither reads the other's rows", async () => {
    expect(
      await (await get(progressPath(course.p.slug), other)).json(),
    ).toEqual({
      completedLessonIds: ids("l1", "l2"),
      allowedLesson: pick("l3"),
    });
  });

  it("[AC4] an admin not enrolled is answered with their own (empty) progress", async () => {
    expect(
      await (await get(progressPath(course.p.slug), admin)).json(),
    ).toEqual({
      completedLessonIds: [],
      allowedLesson: pick("l1"),
    });
  });

  it("[AC4] a course with no lesson under a chapter has no allowed lesson", async () => {
    expect(
      await (await get(progressPath(course.e.slug), learner)).json(),
    ).toEqual({
      completedLessonIds: [],
      allowedLesson: null,
    });
  });
});

describe("GET /api/courses/:id/me and /continue (E4, N1)", () => {
  const me = (id: number | string, session?: MintedSession) =>
    get(`/api/courses/${id}/me`, session);
  const next = (id: number | string, session?: MintedSession) =>
    get(`/api/courses/${id}/continue`, session);

  it("[E4] the course state answers from the caller's own enrollment", async () => {
    expect(await (await me(course.p.id, learner)).json()).toEqual({
      enrolled: true,
    });
    // Two learners are enrolled in P; the plain user is not, and neither is the admin.
    expect(await (await me(course.p.id, plain)).json()).toEqual({
      enrolled: false,
    });
    expect(await (await me(course.p.id, admin)).json()).toEqual({
      enrolled: false,
    });
    expect(await (await me(course.q.id, learner)).json()).toEqual({
      enrolled: false,
    });
    expect(await (await me(2_000_000_000, learner)).json()).toEqual({
      enrolled: false,
    });
  });

  it("[N1] the continue lesson comes from the caller's progress only, over every lesson of the course", async () => {
    expect(await (await next(course.p.id, learner)).json()).toEqual({
      lessonSlug: lesson.l1.slug,
    });
    expect(await (await next(course.p.id, other)).json()).toEqual({
      lessonSlug: lesson.l3.slug,
    });
    // A lesson with no chapter counts here, unlike the learning-order target.
    expect(await (await next(course.e.id, learner)).json()).toEqual({
      lessonSlug: lesson.e1.slug,
    });
    expect(await (await next(course.empty.id, learner)).json()).toEqual({
      lessonSlug: null,
    });
  });

  it("[AC4] both routes need a session and a positive integer id", async () => {
    for (const route of ["me", "continue"]) {
      await expectRefusal(
        await get(`/api/courses/${course.p.id}/${route}`),
        401,
      );
      for (const id of ["0", "-1", "abc", "1.5", "01"])
        await expect400(
          await get(`/api/courses/${id}/${route}`, learner),
          `${route} ${id}`,
        );
    }
  });
});

describe("GET /api/profile/courses (N1)", () => {
  it("[N1] holds the caller's enrollments and progress and the courses and lessons they name, and nothing of another learner", async () => {
    const response = await get("/api/profile/courses", learner);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual([
      "courses",
      "enrollments",
      "lessons",
      "progress",
    ]);
    expect(body.enrollments).toEqual(
      [course.p.id, course.e.id]
        .sort((a, b) => a - b)
        .map((id) => ({ course_id: id, created_at: expect.any(String) })),
    );
    expect(body.progress).toEqual(
      ids("x", "q1").map((id) => ({
        lesson_id: id,
        completed_at: expect.any(String),
      })),
    );
    // Q through the progress alone; the empty and paid courses are named by nothing of the learner's.
    expect(body.courses.map((row: { id: number }) => row.id)).toEqual(
      [course.p.id, course.q.id, course.e.id].sort((a, b) => a - b),
    );
    expect(body.courses[0]).toEqual({
      id: expect.any(Number),
      name: expect.any(String),
      slug: expect.any(String),
      image_url: null,
    });
    expect(body.lessons.map((row: { id: number }) => row.id)).toEqual(
      ids("l1", "l2", "l3", "y", "loose", "x", "z", "q1", "e1"),
    );
    const loose = body.lessons.find(
      (row: { id: number }) => row.id === lesson.loose.id,
    );
    expect(loose).toEqual({
      id: lesson.loose.id,
      slug: lesson.loose.slug,
      course_id: course.p.id,
      order_index: 1,
      created_at: expect.any(String),
      chapters: null,
    });
    const l3 = body.lessons.find(
      (row: { id: number }) => row.id === lesson.l3.id,
    );
    expect(l3.chapters).toEqual({ id: expect.any(Number), order_index: 2 });
  });

  it("[N1] a user with no enrollment and no progress gets empty lists, and no session is 401", async () => {
    expect(await (await get("/api/profile/courses", plain)).json()).toEqual({
      courses: [],
      lessons: [],
      progress: [],
      enrollments: [],
    });
    await expectRefusal(await get("/api/profile/courses"), 401);
  });
});

describe("POST /api/learn/progress (AC3, AC4, unit decision 1)", () => {
  // Each row first asserts that what it targets is in the state the row needs, so a row that ran in another order,
  // or alone, fails on its precondition instead of passing on someone else's write.
  it("[AC4] no session is 401, a malformed body 400, an unknown lesson 404, and none writes", async () => {
    const before = await progressOf(learner);
    expect(before, "the learner has not done l2").not.toContain(lesson.l2.id);
    await expectRefusal(
      await write(null, { lessonId: lesson.l2.id, via: "lesson" }),
      401,
    );
    for (const body of [
      {},
      { lessonId: lesson.l2.id },
      { lessonId: lesson.l2.id, via: "exercise" },
      { lessonId: String(lesson.l2.id), via: "lesson" },
      { lessonId: 0, via: "lesson" },
      { lessonId: 1.5, via: "lesson" },
    ])
      await expect400(await write(learner, body), JSON.stringify(body));
    await expectRefusal(
      await write(learner, { lessonId: 2_000_000_000, via: "lesson" }),
      404,
    );
    expect(await progressOf(learner)).toEqual(before);
  });

  it("[AC4] a caller with no access to the lesson's own course is 403 and writes nothing", async () => {
    const before = await progressOf(learner);
    expect(await progressOf(plain), "the plain user has no progress").toEqual(
      [],
    );
    for (const id of [lesson.r1.id, lesson.z.id])
      expect(before, "the learner has not done the target").not.toContain(id);
    await expectRefusal(
      await write(plain, { lessonId: lesson.l2.id, via: "lesson" }),
      403,
    );
    await expectRefusal(
      await write(learner, { lessonId: lesson.r1.id, via: "lesson" }),
      403,
    );
    // Z is filed under P's chapter, where the learner is enrolled, but belongs to Q, where they are not.
    await expectRefusal(
      await write(learner, { lessonId: lesson.z.id, via: "lesson" }),
      403,
    );
    expect(await progressOf(plain)).toEqual([]);
    expect(await progressOf(learner)).toEqual(before);
  });

  it("[AC3] completing a lesson that has exercises saves nothing and reports them", async () => {
    const caller = writer.exercise;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    const lessonWrite = await write(caller, {
      lessonId: lesson.l1.id,
      via: "lesson",
    });
    expect(lessonWrite.status).toBe(200);
    expect(await lessonWrite.json()).toEqual({
      saved: false,
      hasExercise: true,
    });
    expect(await progressOf(caller)).toEqual([]);
  });

  it("[TM-U15 AC11] the retired quiz path is 400 and writes nothing, with exercises or without", async () => {
    const caller = writer.exercise;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    for (const key of ["l1", "l2"] as const)
      await expect400(
        await write(caller, { lessonId: lesson[key].id, via: "quiz" }),
        key,
      );
    expect(await progressOf(caller)).toEqual([]);
  });

  it("[AC3] [G2] completing a lesson without exercises saves it once, and a repeat is harmless", async () => {
    const caller = writer.repeat;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await write(caller, {
        lessonId: lesson.l2.id,
        via: "lesson",
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        saved: true,
        hasExercise: false,
      });
    }
    expect(await progressOf(caller)).toEqual(ids("l2"));
  });

  it("[N2] a body naming another user saves the caller's progress only", async () => {
    const caller = writer.named;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    const otherBefore = await progressOf(other);
    expect(otherBefore, "the other learner has not done l3").not.toContain(
      lesson.l3.id,
    );
    const response = await write(caller, {
      lessonId: lesson.l3.id,
      via: "lesson",
      userId: other.userId,
      user_id: other.userId,
    });
    expect(await response.json()).toEqual({ saved: true, hasExercise: false });
    expect(await progressOf(caller)).toEqual(ids("l3"));
    expect(await progressOf(other)).toEqual(otherBefore);
  });

  it("[AC4] an admin not enrolled saves their own progress", async () => {
    const caller = writer.admin;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    const response = await write(caller, {
      lessonId: lesson.l2.id,
      via: "lesson",
    });
    expect(await response.json()).toEqual({ saved: true, hasExercise: false });
    expect(await progressOf(caller)).toEqual(ids("l2"));
  });

  it("[AC4] the progress read follows the writes, and once every lesson is done the allowed lesson is the last one", async () => {
    // One learner's sequence, written and read by this row alone.
    const caller = writer.sequence;
    expect(await progressOf(caller), "the row's own writer").toEqual([]);
    expect(
      await (await get(progressPath(course.p.slug), caller)).json(),
    ).toEqual({ completedLessonIds: [], allowedLesson: pick("l1") });
    // L1 has a question, so its completion comes from grading it.
    const graded = await fetch(`${api.url}/api/learn/quiz/answer`, {
      method: "POST",
      headers: { "content-type": "application/json", ...bearer(caller) },
      body: JSON.stringify({ exerciseId: questionId, answer: "a" }),
    });
    expect(await graded.json()).toEqual({ correct: true, completed: true });
    for (const body of [
      { lessonId: lesson.l2.id, via: "lesson" },
      { lessonId: lesson.l3.id, via: "lesson" },
    ])
      expect((await write(caller, body)).status).toBe(200);
    expect(
      await (await get(progressPath(course.p.slug), caller)).json(),
    ).toEqual({
      completedLessonIds: ids("l1", "l2", "l3"),
      allowedLesson: pick("y"),
    });
    expect(
      (await write(caller, { lessonId: lesson.y.id, via: "lesson" })).status,
    ).toBe(200);
    expect(
      await (await get(progressPath(course.p.slug), caller)).json(),
    ).toEqual({
      completedLessonIds: ids("l1", "l2", "l3", "y"),
      allowedLesson: pick("y"),
    });
    // The continue lesson also counts the lesson with no chapter, which comes last.
    expect(
      await (await get(`/api/courses/${course.p.id}/continue`, caller)).json(),
    ).toEqual({
      lessonSlug: lesson.loose.slug,
    });
  });
});
