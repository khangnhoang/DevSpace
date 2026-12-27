import { describe, expect, it, vi } from "vitest";
import {
  callApi,
  completionResult,
  courseStateResult,
  dashboardAnswer,
  enrollAnswer,
  enrollResult,
  learningOrderRedirect,
  progressAnswer,
  progressWriteAnswer,
  quizAnswerResult,
  quizGradeAnswer,
} from "@/lib/my-learning-api";

const answer = (status: number, body?: unknown) => async () =>
  body === undefined
    ? new Response(null, { status })
    : Response.json(body, { status });

describe("callApi (TM-U13 G3)", () => {
  it("parses the route's success status and refuses by the API's own codes", async () => {
    expect(
      await callApi(
        "r",
        answer(201, { slug: "s", extra: 1 }),
        enrollAnswer,
        201,
      ),
    ).toEqual({ status: "ok", data: { slug: "s" } });
    for (const code of [400, 401, 403, 404, 409])
      expect(await callApi("r", answer(code), enrollAnswer, 201)).toEqual({
        status: "refused",
        code,
      });
  });

  it("treats a 5xx, another success status, a redirect, a wrong shape, a body that is no JSON and a rejected call as unavailable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: (() => Promise<Response>)[] = [
      answer(500, { message: "x" }),
      answer(200, { slug: "s" }),
      answer(302),
      answer(201, { unexpected: true }),
      async () => new Response("not json", { status: 201 }),
      async () => {
        throw new TypeError("fetch failed");
      },
    ];
    for (const call of cases)
      expect(await callApi("r", call, enrollAnswer, 201)).toEqual({
        status: "unavailable",
      });
    // The log holds the route and a status or an error type, never a body.
    for (const [first, second] of error.mock.calls)
      expect(`${first} ${second ?? ""}`).not.toMatch(/unexpected|not json|"x"/);
    error.mockRestore();
  });

  it("passes a thrown error to the rethrow hook before mapping it", async () => {
    const rethrow = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const thrown = new Error("signal");
    await callApi(
      "r",
      async () => {
        throw thrown;
      },
      enrollAnswer,
      201,
      rethrow,
    );
    expect(rethrow).toHaveBeenCalledWith(thrown);
  });
});

describe("the result shapes", () => {
  it("enrollCourse keeps its messages", () => {
    expect(enrollResult({ status: "ok", data: { slug: "s" } })).toEqual({
      success: true,
      slug: "s",
    });
    const refused = (code: 400 | 401 | 403 | 404 | 409) =>
      enrollResult({ status: "refused", code });
    expect(refused(401)).toEqual({ error: "Bạn chưa đăng nhập" });
    expect(refused(403)).toEqual({
      error: "Khóa học có phí, vui lòng thanh toán để đăng ký",
    });
    expect(refused(404)).toEqual({ error: "Khóa học không tồn tại" });
    expect(refused(409)).toEqual({ error: "Bạn đã đăng ký khóa học này." });
    expect(refused(400)).toEqual({ error: "Dữ liệu không hợp lệ." });
    expect(enrollResult({ status: "unavailable" })).toEqual({
      error: "Không thể đăng ký khóa học. Vui lòng thử lại.",
    });
  });

  it("a completion is its answer or an error, never a guessed save", () => {
    expect(
      completionResult({
        status: "ok",
        data: { saved: true, hasExercise: false },
      }),
    ).toEqual({ saved: true, hasExercise: false });
    expect(completionResult({ status: "refused", code: 401 })).toEqual({
      error: "Bạn chưa đăng nhập",
    });
    for (const code of [403, 404, 409] as const)
      expect(completionResult({ status: "refused", code })).toHaveProperty(
        "error",
      );
    expect(completionResult({ status: "unavailable" })).toHaveProperty("error");
  });

  it("a graded answer is its two flags, a missing question its own marker, and any other failure an error (TM-U15 AC7)", () => {
    const failed = { error: "Không thể chấm câu trả lời. Vui lòng thử lại." };
    expect(
      quizAnswerResult({
        status: "ok",
        data: { correct: false, completed: true },
      }),
    ).toEqual({ correct: false, completed: true });
    expect(quizAnswerResult({ status: "refused", code: 404 })).toEqual({
      missing: true,
    });
    expect(quizAnswerResult({ status: "refused", code: 401 })).toEqual({
      error: "Bạn chưa đăng nhập",
    });
    for (const code of [400, 403, 409] as const)
      expect(quizAnswerResult({ status: "refused", code })).toEqual(failed);
    expect(quizAnswerResult({ status: "unavailable" })).toEqual(failed);
  });

  it("the grading answer needs both flags and drops anything else", () => {
    expect(
      quizGradeAnswer.parse({ correct: true, completed: false, answer: "a" }),
    ).toEqual({ correct: true, completed: false });
    for (const body of [
      {},
      { correct: true },
      { completed: true },
      { correct: "true", completed: false },
      { correct: null, completed: false },
    ])
      expect(quizGradeAnswer.safeParse(body).success).toBe(false);
  });

  it("the course state reads 401 as not signed in and anything else as a failure", () => {
    expect(
      courseStateResult({ status: "ok", data: { enrolled: true } }),
    ).toEqual({ enrolled: true });
    expect(courseStateResult({ status: "refused", code: 401 })).toEqual({
      enrolled: false,
    });
    expect(courseStateResult({ status: "refused", code: 403 })).toHaveProperty(
      "error",
    );
    expect(courseStateResult({ status: "unavailable" })).toHaveProperty(
      "error",
    );
  });

  it("a progress write accepts only the answers its path can give", () => {
    const parses = (
      via: "lesson" | "quiz",
      saved: boolean,
      hasExercise: boolean,
    ) => progressWriteAnswer(via).safeParse({ saved, hasExercise }).success;
    expect(parses("lesson", true, false)).toBe(true);
    expect(parses("lesson", false, true)).toBe(true);
    expect(parses("lesson", true, true)).toBe(false);
    expect(parses("lesson", false, false)).toBe(false);
    expect(parses("quiz", true, true)).toBe(true);
    expect(parses("quiz", false, true)).toBe(false);
    expect(parses("quiz", true, false)).toBe(false);
    expect(parses("quiz", false, false)).toBe(false);
  });

  it("a well-typed but contract-invalid write answer is unavailable, so the completion reports an error", async () => {
    for (const [via, body] of [
      ["quiz", { saved: false, hasExercise: true }],
      ["lesson", { saved: false, hasExercise: false }],
    ] as const) {
      const answer = await callApi(
        "progress write",
        async () => Response.json(body),
        progressWriteAnswer(via),
      );
      expect(answer, via).toEqual({ status: "unavailable" });
      expect(completionResult(answer), via).toEqual({
        error: "Không thể lưu tiến độ.",
      });
    }
  });

  it("the schemas refuse a success body of the wrong shape", () => {
    expect(
      progressWriteAnswer("lesson").safeParse({ saved: "yes" }).success,
    ).toBe(false);
    expect(
      progressAnswer.safeParse({ completedLessonIds: [1], allowedLesson: {} })
        .success,
    ).toBe(false);
    expect(dashboardAnswer.safeParse({ courses: [] }).success).toBe(false);
  });
});

describe("learningOrderRedirect (TM-U13 AC5)", () => {
  const progress = (completed: number[], allowed: number | null) => ({
    completedLessonIds: completed,
    allowedLesson:
      allowed === null ? null : { id: allowed, slug: `l${allowed}` },
  });

  it("opens the allowed lesson and a completed one, and sends a lesson not reached to the allowed one", () => {
    expect(learningOrderRedirect(progress([1], 2), 2, false)).toBeNull();
    expect(learningOrderRedirect(progress([1], 2), 1, false)).toBeNull();
    expect(learningOrderRedirect(progress([1], 2), 3, false)).toBe("l2");
  });

  it("opens every lesson for an admin and when there is no allowed lesson", () => {
    expect(learningOrderRedirect(progress([], 2), 3, true)).toBeNull();
    expect(learningOrderRedirect(progress([], null), 3, false)).toBeNull();
  });
});
