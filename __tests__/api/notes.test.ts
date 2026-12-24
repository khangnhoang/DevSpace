// Test plan: TM-U14 AC1–4a. Production API, real roles, independent users per write.
// Owned lessons and accounts, reservations by user before any note or enrollment.
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { afterAllCleanup } from "../helpers/api-timeout-note";
import { apiTestEnv, startApi, type RunningApi } from "../helpers/api-process";
import {
  apiSessions,
  bearer,
  type MintedSession,
} from "../helpers/api-session";

const stack = inject("apiStack"),
  sessions = apiSessions(stack),
  { scope } = sessions;
let api: RunningApi, course: number, lesson: number, second: number;
let a: MintedSession,
  b: MintedSession,
  admin: MintedSession,
  lost: MintedSession,
  racer: MintedSession,
  writer: MintedSession;
const path = "/api/learn/notes";
async function add(table: string, fields: Record<string, unknown>) {
  const { data, error } = await scope.db
    .from(table)
    .insert(fields)
    .select("id")
    .single();
  if (error) throw error;
  return Number(data.id);
}
const enroll = (u: MintedSession) =>
  add("enrollments", { user_id: u.userId, course_id: course });
beforeAll(async () => {
  const name = scope.label("Notes");
  await scope.reserve("courses", { name });
  course = await add("courses", { name, slug: "notes-" + scope.tag, price: 0 });
  async function createLesson(n: number) {
    const title = scope.label("Notes " + n);
    await scope.reserve("lessons", { title });
    return add("lessons", {
      title,
      slug: "notes-" + n + scope.tag,
      course_id: course,
    });
  }
  lesson = await createLesson(1);
  second = await createLesson(2);
  async function actor(label: string) {
    const u = await sessions.mint("notes-" + label);
    if (label !== "a" && label !== "race")
      await scope.reserve("notes", { user_id: u.userId });
    await scope.reserve("enrollments", {
      user_id: u.userId,
      course_id: course,
    });
    if (label !== "admin") await enroll(u);
    return u;
  }
  a = await actor("a");
  b = await actor("b");
  admin = await actor("admin");
  lost = await actor("lost");
  racer = await actor("race");
  writer = await actor("writer");
  await scope.acquire("profiles", admin.userId, ["role"], { role: "user" });
  const { error } = await scope.db
    .from("profiles")
    .update({ role: "admin" })
    .eq("id", admin.userId);
  if (error) throw error;
  api = await startApi(apiTestEnv(stack));
});
afterAll(
  afterAllCleanup("notes", () => [() => api?.stop(), () => sessions.cleanup()]),
);
function send(
  u: MintedSession | undefined,
  body?: unknown,
  suffix = "",
  headers: Record<string, string> = {},
) {
  return fetch(api.url + path + suffix, {
    method: body ? "POST" : "GET",
    headers: {
      ...(u ? bearer(u) : {}),
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
const list = (u: MintedSession, id = lesson) =>
  send(u, undefined, "?lessonId=" + id);
const remove = (u: MintedSession, id: number, lessonId = lesson) =>
  send(u, { lessonId, id }, "/delete");
const payload = () => ({
  lessonId: lesson,
  content: "test",
  timestamp: 12,
  requestId: crypto.randomUUID(),
});
async function read(u: MintedSession) {
  const { data, error } = await scope.db
    .from("notes")
    .select("*")
    .eq("user_id", u.userId)
    .order("id");
  if (error) throw error;
  return data;
}
async function ok(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}
it("[N1] isolates enrolled owners and lessons even for an admin and preserves null timestamps", async () => {
  for (const content of ["late", "early", "elsewhere"])
    await scope.reserve("notes", { user_id: a.userId, content });
  const seed = (
    u: MintedSession,
    id: number,
    content: string,
    timestamp: number | null,
  ) => add("notes", { user_id: u.userId, lesson_id: id, content, timestamp });
  const late = await seed(a, lesson, "late", 20),
    early = await seed(a, lesson, "early", null);
  const foreign = await seed(b, lesson, "private", 2),
    other = await seed(a, second, "elsewhere", 0);
  const before = await read(a),
    theirs = await read(b);
  expect(before).toHaveLength(3);
  expect(theirs).toHaveLength(1);
  expect(await ok(await list(a))).toEqual({
    notes: [
      { id: early, content: "early", timestamp: 0 },
      { id: late, content: "late", timestamp: 20 },
    ],
  });
  expect(await ok(await list(b))).toEqual({
    notes: [{ id: foreign, content: "private", timestamp: 2 }],
  });
  expect(await ok(await list(admin))).toEqual({ notes: [] });
  for (const response of [
    await remove(a, foreign),
    await remove(admin, foreign),
    await remove(a, other),
    await remove(a, 2000000000),
  ]) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      message: "Not Found",
      statusCode: 404,
    });
  }
  expect(await read(a)).toEqual(before);
  expect(await read(b)).toEqual(theirs);
  const own = await ok(await send(admin, payload()));
  expect(await ok(await remove(admin, own.id))).toEqual({ id: own.id });
  expect((await remove(admin, own.id)).status).toBe(404);
  expect(await read(admin)).toEqual([]);
});
it("[N2] rejects forged ownership, invalid input, stale sessions and cross-site writes, then stores only the session owner", async () => {
  const input = payload(),
    before = await read(b);
  expect(await read(writer)).toEqual([]);
  for (const bad of [
    { userId: b.userId },
    { role: "admin" },
    { timestamp: -1 },
    { content: " " },
    { requestId: "bad" },
  ])
    expect((await send(writer, { ...input, ...bad })).status).toBe(400);
  expect(
    (await send(writer, undefined, "?lessonId=" + lesson + "&owner=x")).status,
  ).toBe(400);
  expect(
    (
      await send(
        writer,
        { lessonId: lesson, id: 1, userId: b.userId },
        "/delete",
      )
    ).status,
  ).toBe(400);
  expect((await send(undefined, undefined, "?lessonId=" + lesson)).status).toBe(
    401,
  );
  expect(
    (
      await send(writer, input, "", {
        "x-expected-session": crypto.randomUUID(),
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await send(undefined, input, "", {
        cookie: writer.cookie,
        "sec-fetch-site": "cross-site",
      })
    ).status,
  ).toBe(403);
  expect(await read(writer)).toEqual([]);
  expect(await read(b)).toEqual(before);
  expect((await send(writer, input, "?userId=" + b.userId)).status).toBe(400);
  expect(
    (await send(writer, { lessonId: lesson, id: 1 }, "/delete?role=admin"))
      .status,
  ).toBe(400);
  const created = await ok(await send(writer, { ...input, content: " test " }));
  expect(await read(writer)).toEqual([
    expect.objectContaining({
      id: created.id,
      user_id: writer.userId,
      content: "test",
      lesson_id: lesson,
    }),
  ]);
});
it("[AC3] losing the actual course denies list, insert, retry and delete without erasing notes", async () => {
  const input = payload(),
    note = await ok(await send(lost, input));
  const before = await read(lost);
  expect(before).toHaveLength(1);
  const { data, error } = await scope.db
    .from("enrollments")
    .delete()
    .match({ user_id: lost.userId, course_id: course })
    .select("id");
  if (error) throw error;
  expect(data).toHaveLength(1);
  for (const response of [
    await list(lost),
    await send(lost, payload()),
    await send(lost, input),
    await remove(lost, note.id),
  ])
    expect(response.status).toBe(403);
  expect(await read(lost)).toEqual(before);
  await enroll(lost);
  expect(await ok(await list(lost))).toEqual({ notes: [note] });
});
it("[AC4a] overlaps two inserts, recovers the same row on late retry and rejects a changed payload", async () => {
  const input = payload(),
    owner = new pg.Client({ connectionString: stack.dbUrl });
  const intentional = payload();
  const another = await sessions.mint("same-key");
  await scope.reserve("notes", { user_id: another.userId });
  await scope.reserve("enrollments", {
    user_id: another.userId,
    course_id: course,
  });
  await enroll(another);
  for (const request of [input, intentional])
    await scope.reserve("notes", {
      user_id: racer.userId,
      request_id: request.requestId,
    });
  await owner.connect();
  let pair: Promise<Response[]> | undefined;
  try {
    await owner.query("begin");
    // Hold both INSERT statements at their table lock before allowing either to write.
    await owner.query("lock table public.notes in share mode");
    pair = Promise.all([send(racer, input), send(racer, input)]);
    await expect
      .poll(
        async () =>
          Number(
            (
              await owner.query(`select count(*) as n from pg_locks
 where relation='public.notes'::regclass and mode='RowExclusiveLock' and not granted`)
            ).rows[0].n,
          ),
        { timeout: 10000 },
      )
      .toBe(2);
  } finally {
    await owner.query("rollback");
    await owner.end();
    await pair;
  }
  const [one, two] = await pair;
  const result = await ok(one);
  expect(await ok(two)).toEqual(result);
  expect(await ok(await send(racer, input))).toEqual(result);
  for (const change of [
    { content: "changed" },
    { timestamp: 13 },
    { lessonId: second },
  ])
    expect((await send(racer, { ...input, ...change })).status).toBe(409);
  expect(await read(racer)).toEqual([
    expect.objectContaining({
      id: result.id,
      request_id: input.requestId,
      content: "test",
      timestamp: 12,
      lesson_id: lesson,
    }),
  ]);
  expect((await ok(await send(racer, intentional))).id).not.toBe(result.id);
  expect(await read(racer)).toHaveLength(2);
  expect((await ok(await send(another, input))).id).not.toBe(result.id);
  expect(await read(another)).toEqual([
    expect.objectContaining({
      user_id: another.userId,
      request_id: input.requestId,
    }),
  ]);
});
