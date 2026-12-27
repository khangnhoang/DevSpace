// Test plan
// Goal: POST /api/enrollments enrolls the session's user in a free course and notifies every admin in the same
//   transaction, and refuses everything else without writing (TM-U13 AC1, AC2, G1, G2; the api half of E1 to E3).
// Layer: api (the production build as a process on the test stack, under the network guard).
// Subject: POST /api/enrollments.
// Data: minted users (a named learner, an unnamed one, a second learner, one for the repeat row, one per race,
//   fault and failed-begin row, an admin) and owned fixture courses (free, paid, race, fault). Every row the API
//   writes is reserved before the request (the enrollment by user and course, the notifications by actor) and
//   removed by the scope. The race and fault rows commit a function and a trigger that fire only for their own fixture
//   course, drop them in `finally` and read back that neither remains.
// Invariants: a refused or failed request leaves no enrollment and no notification; one enrollment means one
//   notification per admin; the user is always the session's.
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

let api: RunningApi;
let named: MintedSession;
let unnamed: MintedSession;
let other: MintedSession;
let repeater: MintedSession;
let racer: MintedSession;
let faulted: MintedSession;
let beginner: MintedSession;
let admin: MintedSession;
const course: Record<
  "free" | "paid" | "race" | "fault",
  { id: number; name: string; slug: string }
> = {} as never;
const learnerName = scope.label("TM-U13 Học viên");

beforeAll(async () => {
  named = await sessions.mint("enroll-named");
  unnamed = await sessions.mint("enroll-unnamed");
  other = await sessions.mint("enroll-other");
  repeater = await sessions.mint("enroll-repeat");
  racer = await sessions.mint("enroll-racer");
  faulted = await sessions.mint("enroll-fault");
  beginner = await sessions.mint("enroll-begin");
  admin = await sessions.mint("enroll-admin");

  await scope.acquire("profiles", admin.userId, ["role"], { role: "user" });
  must(
    await scope.db
      .from("profiles")
      .update({ role: "admin" })
      .eq("id", admin.userId),
  );
  await scope.acquire("profiles", named.userId, ["full_name"]);
  must(
    await scope.db
      .from("profiles")
      .update({ full_name: learnerName })
      .eq("id", named.userId),
  );

  for (const [key, price] of [
    ["free", 0],
    ["paid", 150000],
    ["race", 0],
    ["fault", 0],
  ] as const) {
    const name = scope.label(`TM-U13 ${key} course`);
    const slug = `tm-u13-enroll-${key}-${scope.tag}`;
    await scope.reserve("courses", { name });
    const row = must(
      await scope.db
        .from("courses")
        .insert({ name, slug, price })
        .select("id")
        .single(),
    ) as { id: number };
    course[key] = { id: row.id, name, slug };
  }

  // Every row a request below may write, reserved before it is sent: one notification per admin and actor.
  const admins = await adminIds();
  for (const user of [
    named,
    unnamed,
    other,
    repeater,
    racer,
    faulted,
    beginner,
  ]) {
    for (const receiver of admins)
      await scope.reserve("notifications", {
        actor_id: user.userId,
        receiver_id: receiver,
      });
    for (const key of ["free", "paid", "race", "fault"] as const) {
      await scope.reserve("enrollments", {
        user_id: user.userId,
        course_id: course[key].id,
      });
    }
  }
  api = await startApi(apiTestEnv(stack));
});

afterAll(
  afterAllCleanup("enrollment", () => [
    () => api?.stop(),
    () => sessions.cleanup(),
  ]),
);

// What a caller has written so far; a refusal row compares it before and after its request, so it does not depend on
// which rows ran before it.
const writtenBy = async (user: MintedSession) => ({
  enrollments: await enrollmentsOf(user.userId),
  notifications: await notificationsBy(user.userId),
});

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const enroll = (
  session: MintedSession | null,
  body: unknown,
  raw?: string,
  target = api.url,
) =>
  fetch(`${target}/api/enrollments`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(session ? bearer(session) : {}),
    },
    body: raw ?? JSON.stringify(body),
  });

async function enrollmentsOf(userId: string, courseId?: number) {
  let query = scope.db
    .from("enrollments")
    .select("course_id")
    .eq("user_id", userId);
  if (courseId !== undefined) query = query.eq("course_id", courseId);
  return must(await query) as { course_id: number }[];
}

async function notificationsBy(userId: string) {
  return must(
    await scope.db
      .from("notifications")
      .select("receiver_id, title, message, link, type, is_read")
      .eq("actor_id", userId)
      .order("receiver_id"),
  ) as {
    receiver_id: string;
    title: string;
    message: string;
    link: string;
    type: string;
    is_read: boolean;
  }[];
}

async function adminIds() {
  return (
    must(
      await scope.db
        .from("profiles")
        .select("id")
        .eq("role", "admin")
        .order("id"),
    ) as { id: string }[]
  ).map((row) => row.id);
}

const REFUSALS: Record<number, { message: string; statusCode: number }> = {
  401: { message: "Unauthorized", statusCode: 401 },
  403: { message: "Forbidden", statusCode: 403 },
  404: { message: "Not Found", statusCode: 404 },
  409: { message: "Conflict", statusCode: 409 },
};

async function expectRefusal(
  response: Response,
  status: keyof typeof REFUSALS,
) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(REFUSALS[status]);
}

// A function and a trigger committed on the test stack, so the API's own connection sees them, and removed in
// `finally` whatever the row did, then read back as absent.
async function withHook<T>(
  name: string,
  create: string[],
  run: (owner: pg.Client) => Promise<T>,
): Promise<T> {
  const owner = new pg.Client({
    connectionString: stack.dbUrl,
    application_name: "devspace-fixtures",
  });
  await owner.connect();
  try {
    await owner.query("begin");
    try {
      for (const statement of create) await owner.query(statement);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
    return await run(owner);
  } finally {
    try {
      await owner.query(`drop function if exists public.${name}() cascade`);
      const left = await owner.query(
        `select (select count(*)::int from pg_proc where proname = $1)
              + (select count(*)::int from pg_trigger where tgname = $1) as n`,
        [name],
      );
      expect(left.rows[0].n, "the hook is gone").toBe(0);
    } finally {
      await owner.end();
    }
  }
}

describe("a free enrollment (AC1)", () => {
  it("[AC1] [E1] enrolls the caller, answers 201 with the slug, and notifies every admin once, naming the learner and the course", async () => {
    const admins = await adminIds();
    expect(admins, "the seed admin and the minted admin").toContain(
      admin.userId,
    );
    expect(admins.length).toBeGreaterThanOrEqual(2);

    const response = await enroll(named, { courseId: course.free.id });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ slug: course.free.slug });
    expect(await enrollmentsOf(named.userId)).toEqual([
      { course_id: course.free.id },
    ]);
    const sent = await notificationsBy(named.userId);
    expect(sent.map((row) => row.receiver_id)).toEqual(admins);
    for (const row of sent) {
      expect(row).toEqual({
        receiver_id: row.receiver_id,
        title: "Đăng ký khóa học mới",
        message: `${learnerName} đã đăng ký khóa học ${course.free.name}`,
        link: "/admin",
        type: "enrollment",
        is_read: false,
      });
    }
  });

  it("[AC1] a learner with no name is named 'Một học viên' in the notification", async () => {
    expect((await enroll(unnamed, { courseId: course.free.id })).status).toBe(
      201,
    );
    const sent = await notificationsBy(unnamed.userId);
    expect(sent.length).toBe((await adminIds()).length);
    expect(new Set(sent.map((row) => row.message))).toEqual(
      new Set([`Một học viên đã đăng ký khóa học ${course.free.name}`]),
    );
  });

  it("[AC1] [G2] enrolling again is 409 and adds no row and no notification", async () => {
    // The row's own learner: the first enrollment is part of the sequence under test.
    expect((await enroll(repeater, { courseId: course.free.id })).status).toBe(
      201,
    );
    const before = (await notificationsBy(repeater.userId)).length;
    expect(before).toBe((await adminIds()).length);
    await expectRefusal(
      await enroll(repeater, { courseId: course.free.id }),
      409,
    );
    expect(await enrollmentsOf(repeater.userId, course.free.id)).toHaveLength(
      1,
    );
    expect(await notificationsBy(repeater.userId)).toHaveLength(before);
  });

  it("[AC1] [E2] a paid course is 403 and writes nothing", async () => {
    const before = await writtenBy(other);
    await expectRefusal(await enroll(other, { courseId: course.paid.id }), 403);
    expect(await writtenBy(other)).toEqual(before);
  });

  it("[AC1] an unknown course id is 404 and writes nothing", async () => {
    const before = await writtenBy(other);
    await expectRefusal(await enroll(other, { courseId: 2_000_000_000 }), 404);
    expect(await writtenBy(other)).toEqual(before);
  });

  it("[AC1] [V1] a malformed body is the generic 400 and writes nothing", async () => {
    const before = await writtenBy(other);
    for (const body of [
      {},
      { courseId: "1" },
      { courseId: 0 },
      { courseId: -3 },
      { courseId: 1.5 },
      { course_id: course.free.id },
    ]) {
      const response = await enroll(other, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toMatchObject({
        message: "Dữ liệu không hợp lệ.",
      });
    }
    expect((await enroll(other, null, "not json")).status).toBe(400);
    expect(await writtenBy(other)).toEqual(before);
  });

  it("[AC1] a request with no session is 401 and writes nothing", async () => {
    const enrolledIn = async () =>
      (
        must(
          await scope.db
            .from("enrollments")
            .select("user_id")
            .eq("course_id", course.free.id)
            .order("user_id"),
        ) as { user_id: string }[]
      ).map((row) => row.user_id);
    const before = await enrolledIn();
    await expectRefusal(await enroll(null, { courseId: course.free.id }), 401);
    expect(await enrolledIn()).toEqual(before);
  });

  it("[AC2] [E3] a body naming another user enrolls the caller only", async () => {
    const response = await enroll(other, {
      courseId: course.race.id,
      userId: named.userId,
      user_id: named.userId,
    });
    expect(response.status).toBe(201);
    expect(await enrollmentsOf(other.userId)).toEqual([
      { course_id: course.race.id },
    ]);
    expect(await enrollmentsOf(named.userId, course.race.id)).toEqual([]);
    expect(
      (await notificationsBy(other.userId)).length,
      "the notifications name the caller as the actor",
    ).toBe((await adminIds()).length);
  });
});

describe("one transaction and repeat safety (AC2, G2)", () => {
  it("[AC2] a failed notification insert leaves neither the enrollment nor any notification, and a retry succeeds", async () => {
    const hook = `tm_u13_fault_${scope.tag}`;
    // Fires only for a notification that names the fault course, so no other request is affected while it exists.
    await withHook(
      hook,
      [
        `create function public.${hook}() returns trigger language plpgsql as $$
         begin
           raise exception 'tm-u13 notification fault';
         end $$`,
        `revoke all on function public.${hook}() from public`,
        `create trigger ${hook} before insert on public.notifications for each row
         when (position('${course.fault.name.replaceAll("'", "''")}' in new.message) > 0)
         execute function public.${hook}()`,
      ],
      async () => {
        const response = await enroll(faulted, { courseId: course.fault.id });
        expect(response.status).toBe(503);
        // The trigger's own code, which Drizzle keeps on the error's cause.
        expect(api.output()).toContain("enrollment write failed (P0001)");
        expect(await response.text()).not.toMatch(/tm-u13|notification|P0001/);
        expect(await enrollmentsOf(faulted.userId)).toEqual([]);
        expect(await notificationsBy(faulted.userId)).toEqual([]);
      },
    );
    const retry = await enroll(faulted, { courseId: course.fault.id });
    expect(retry.status).toBe(201);
    expect(await enrollmentsOf(faulted.userId)).toEqual([
      { course_id: course.fault.id },
    ]);
    expect(await notificationsBy(faulted.userId)).toHaveLength(
      (await adminIds()).length,
    );
  });

  it("[AC2] two competing requests of one learner for one course end with one row and one notification set", async () => {
    const hook = `tm_u13_race_${scope.tag}`;
    const key = Number.parseInt(scope.tag.slice(0, 7), 16);
    // Each request waits before its insert on a shared advisory lock the test holds exclusively; once both wait, the
    // test lets them go together, so their inserts overlap instead of running one after the other.
    await withHook(
      hook,
      [
        `create function public.${hook}() returns trigger language plpgsql as $$
         begin
           perform pg_advisory_xact_lock_shared(${key});
           return new;
         end $$`,
        `revoke all on function public.${hook}() from public`,
        `create trigger ${hook} before insert on public.enrollments for each row
         when (new.course_id = ${course.race.id})
         execute function public.${hook}()`,
      ],
      async (owner) => {
        await owner.query("begin");
        await owner.query("select pg_advisory_xact_lock($1)", [key]);
        let released = false;
        try {
          const requests = [
            enroll(racer, { courseId: course.race.id }),
            enroll(racer, { courseId: course.race.id }),
          ];
          const deadline = Date.now() + 15_000;
          for (;;) {
            const waiting = (
              await owner.query(
                `select count(*)::int as n from pg_locks
                 where locktype = 'advisory' and objid = $1 and not granted`,
                [key],
              )
            ).rows[0].n as number;
            if (waiting === 2) break;
            if (Date.now() > deadline)
              throw new Error(`only ${waiting} request(s) reached the insert`);
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          await owner.query("commit");
          released = true;
          const statuses = (await Promise.all(requests))
            .map((response) => response.status)
            .sort();
          expect(statuses).toEqual([201, 409]);
        } finally {
          if (!released) await owner.query("rollback").catch(() => undefined);
        }
      },
    );
    expect(await enrollmentsOf(racer.userId)).toEqual([
      { course_id: course.race.id },
    ]);
    expect(await notificationsBy(racer.userId)).toHaveLength(
      (await adminIds()).length,
    );
  });

  it("[AC2] enrollments whose connection ends as their transaction begins, more of them than the pool holds, leave the API serving", async () => {
    const proxied = await startApiThroughProxy(stack);
    const request = () =>
      enroll(
        beginner,
        { courseId: course.race.id },
        undefined,
        proxied.api.url,
      );
    try {
      const before = await writtenBy(beginner);
      proxied.proxy.cutOn = /^begin/i;
      for (let n = 0; n <= POOL_MAX; n++)
        expect((await request()).status).toBe(503);
      const begins = proxied.proxy.statements.filter((s) => /^begin/i.test(s));
      expect(begins, "every failure was at `begin`").toHaveLength(POOL_MAX + 1);
      expect(await writtenBy(beginner)).toEqual(before);

      proxied.proxy.cutOn = null;
      expect((await request()).status).toBe(201);
    } finally {
      await proxied.stop();
    }
  });
});
