import { afterEach, describe, expect, it, vi } from "vitest";
import {
  firstOutcome,
  learnOutcome,
  lessonAnswer,
  outlineAnswer,
  queryValue,
  quizAnswer,
  readLearn,
  routeParam,
  type LearnRead,
} from "../../lib/learn-api";

const access = {
  user: { id: "u1" },
  course: { id: 2, slug: "js" },
  isAdmin: false,
};
const chapters = [
  {
    id: 1,
    title: "Chương 1",
    order_index: 1,
    lessons: [
      {
        id: 3,
        title: "Bài 3",
        slug: "b3",
        has_video: false,
        has_exercise: true,
      },
    ],
  },
];
const lesson = {
  id: 3,
  title: "Bài 3",
  slug: "b3",
  course_id: 2,
  chapter_id: 1,
  order_index: 1,
  created_at: "2026-01-01T00:00:00+00:00",
  has_video: false,
};

const json = (status: number, body: unknown = {}) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.restoreAllMocks());

describe("readLearn: how a /api/learn answer reaches a page", () => {
  it("maps the API's own refusals: 401 to unauthenticated, 403 to forbidden, 404 to missing", async () => {
    for (const [status, expected] of [
      [401, "unauthenticated"],
      [403, "forbidden"],
      [404, "missing"],
    ] as const) {
      const read = await readLearn(() => json(status), outlineAnswer);
      expect(read.status, String(status)).toBe(expected);
    }
  });

  it("returns the parsed body of a 200 that matches its schema, without the keys the pages do not read", async () => {
    const read = await readLearn(
      () => json(200, { ...access, chapters, extra: "dropped" }),
      outlineAnswer,
    );
    expect(read).toEqual({ status: "ok", data: { ...access, chapters } });
  });

  it("treats a 5xx, an unreadable body, a redirect and a 200 of the wrong shape as unavailable, never as a refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: (() => Promise<Response>)[] = [
      () => json(500),
      () => json(502),
      () => json(503),
      () => json(302),
      () => json(200, { unexpected: true }),
      () => json(200, { ...access, chapters: "nope" }),
      () => Promise.resolve(new Response("not json", { status: 200 })),
    ];
    for (const call of calls) {
      expect((await readLearn(call, outlineAnswer)).status).toBe("unavailable");
    }
  });

  it("treats an unreachable API as unavailable and logs the error's type only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = await readLearn(
      () => Promise.reject(new TypeError("fetch failed: secret-cookie=abc")),
      outlineAnswer,
    );
    expect(read.status).toBe("unavailable");
    expect(JSON.stringify(log.mock.calls)).toContain("TypeError");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-cookie");
  });

  it("logs a status and not the body of an unavailable answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await readLearn(
      () => json(500, { content: "private lesson text" }),
      lessonAnswer,
    );
    expect(JSON.stringify(log.mock.calls)).toContain("500");
    expect(JSON.stringify(log.mock.calls)).not.toContain("private lesson text");
  });

  it("lets the framework's own signal through instead of swallowing it as an outage", async () => {
    const signal = new Error("NEXT_PRERENDER_INTERRUPTED");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      readLearn(
        () => Promise.reject(signal),
        outlineAnswer,
        (error) => {
          throw error;
        },
      ),
    ).rejects.toBe(signal);
  });
});

describe("the response schemas", () => {
  it("accepts the lesson answer the API sends, with a null video address and null content", () => {
    const parsed = lessonAnswer.safeParse({
      ...access,
      lesson,
      content: null,
      video_url: null,
      chapters,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an answer that lacks the verdict, the lesson or the outline", () => {
    for (const body of [
      { lesson, content: "x", video_url: null, chapters },
      { ...access, content: "x", video_url: null, chapters },
      { ...access, lesson, content: "x", video_url: null },
    ]) {
      expect(lessonAnswer.safeParse(body).success).toBe(false);
    }
    expect(quizAnswer.safeParse({ ...access, chapters }).success).toBe(false);
  });

  const question = {
    id: 7,
    question: "HTML là gì?",
    options: ["w", "x", "y", "z"],
    solved: false,
  };
  const quiz = {
    ...access,
    lesson: { id: 3, title: "Bài 3", slug: "b3" },
    completed: false,
    questions: [question],
    chapters,
  };

  it("accepts the quiz answer with its questions and without any, and drops an answer key or explanation (TM-U15 AC1)", () => {
    expect(quizAnswer.safeParse({ ...quiz, questions: [] }).success).toBe(true);
    const parsed = quizAnswer.parse({
      ...quiz,
      questions: [{ ...question, correct_answer: "a", explanation: "vì" }],
    });
    expect(parsed.questions).toEqual([question]);
    expect(parsed.completed).toBe(false);
  });

  it("rejects a quiz answer without the caller's state or with a question of another shape", () => {
    for (const body of [
      { ...quiz, completed: undefined },
      { ...quiz, questions: undefined },
      { ...quiz, questions: [{ ...question, solved: undefined }] },
      { ...quiz, questions: [{ ...question, options: ["w", "x", "y"] }] },
    ])
      expect(quizAnswer.safeParse(body).success).toBe(false);
  });
});

describe("learnOutcome", () => {
  const read = (status: LearnRead<unknown>["status"]) =>
    ({ status, data: {} }) as LearnRead<unknown>;

  it("sends a visitor to /login, a learner who is not enrolled to the course page, and maps a missing course to not found", () => {
    expect(learnOutcome(read("unauthenticated"), "js")).toEqual({
      redirect: "/login",
    });
    expect(learnOutcome(read("forbidden"), "js")).toEqual({
      redirect: "/course/js",
    });
    expect(learnOutcome(read("missing"), "js")).toEqual({ notFound: true });
  });

  it("maps an outage to unavailable, which is no redirect, and a read with data to null", () => {
    expect(learnOutcome(read("unavailable"), "js")).toEqual({
      unavailable: true,
    });
    expect(learnOutcome(read("ok"), "js")).toBeNull();
  });
});

describe("firstOutcome (the lesson page's lesson and progress reads, TM-U13 G3)", () => {
  const read = (status: LearnRead<unknown>["status"]) =>
    ({ status, data: {} }) as LearnRead<unknown>;

  it("maps a refused progress read after an ok lesson read as the lesson read would be mapped, not as an outage", () => {
    expect(firstOutcome([read("ok"), read("unauthenticated")], "js")).toEqual({
      redirect: "/login",
    });
    expect(firstOutcome([read("ok"), read("forbidden")], "js")).toEqual({
      redirect: "/course/js",
    });
    expect(firstOutcome([read("ok"), read("missing")], "js")).toEqual({
      notFound: true,
    });
  });

  it("keeps the unavailable message for an outage only, lets the lesson read decide first, and is null when both are ok", () => {
    expect(firstOutcome([read("ok"), read("unavailable")], "js")).toEqual({
      unavailable: true,
    });
    expect(
      firstOutcome([read("forbidden"), read("unavailable")], "js"),
    ).toEqual({ redirect: "/course/js" });
    expect(
      firstOutcome([read("unavailable"), read("forbidden")], "js"),
    ).toEqual({ unavailable: true });
    expect(firstOutcome([read("ok"), read("ok")], "js")).toBeNull();
  });
});

describe("queryValue", () => {
  it("escapes what apiFetch refuses raw: dots, quotes, brackets and spaces", () => {
    expect(queryValue("a.b")).toBe("a%2Eb");
    expect(queryValue("it's (a) *b*!")).toBe("it%27s%20%28a%29%20%2Ab%2A%21");
    expect(queryValue("bài học")).toBe("b%C3%A0i%20h%E1%BB%8Dc");
  });
});

describe("routeParam", () => {
  it("returns the stored slug of an encoded route param", () => {
    expect(routeParam("bien%0A")).toBe("bien\n");
    expect(routeParam("b%C3%A0i-1")).toBe("bài-1");
    expect(routeParam("a%2523b")).toBe("a%23b");
    expect(routeParam("bien")).toBe("bien");
  });

  it("keeps a value that is not valid encoding", () => {
    expect(routeParam("50%")).toBe("50%");
  });
});
