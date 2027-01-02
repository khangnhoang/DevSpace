import { describe, expect, it } from "vitest";
import {
  learnLessonQuery,
  learnOutlineQuery,
  learnProgressQuery,
  progressWrite,
  quizAnswerWrite,
} from "../../lib/schemas/learn";

describe("learn query schemas", () => {
  it("accepts the slugs the /learn URLs carry", () => {
    expect(
      learnLessonQuery.safeParse({
        course: "javascript-can-ban",
        lesson: "bien-va-kieu-du-lieu",
      }).success,
    ).toBe(true);
    expect(learnOutlineQuery.safeParse({ course: "lam quen" }).success).toBe(
      true,
    );
  });

  it("accepts a stored slug of any length, because the admin lesson form sets no limit", () => {
    expect(
      learnLessonQuery.safeParse({
        course: "a".repeat(256),
        lesson: "b".repeat(1000),
      }).success,
    ).toBe(true);
  });

  it("rejects a missing, empty, repeated or NUL-carrying slug", () => {
    for (const input of [
      {},
      { course: "" },
      { course: ["a", "b"] },
      { course: "a\0b" },
    ]) {
      expect(
        learnOutlineQuery.safeParse(input).success,
        JSON.stringify(input),
      ).toBe(false);
    }
    expect(learnLessonQuery.safeParse({ course: "a" }).success).toBe(false);
    expect(
      learnLessonQuery.safeParse({ course: "a", lesson: "" }).success,
    ).toBe(false);
  });

  it("strips keys the routes do not take", () => {
    expect(
      learnOutlineQuery.parse({ course: "a", courseId: "2", userId: "x" }),
    ).toEqual({ course: "a" });
  });
});

describe("progress schemas (TM-U13)", () => {
  it("reads the progress of a course by its slug, as the outline does", () => {
    expect(learnProgressQuery.parse({ course: "lam-quen-voi-html" })).toEqual({
      course: "lam-quen-voi-html",
    });
    expect(learnProgressQuery.safeParse({ course: "" }).success).toBe(false);
  });

  it("accepts a completion through the lesson path", () => {
    expect(progressWrite.parse({ lessonId: 12, via: "lesson" })).toEqual({
      lessonId: 12,
      via: "lesson",
    });
  });

  it("refuses a missing, non-integer or non-positive lesson id and any other path, the retired quiz one included", () => {
    for (const input of [
      {},
      { via: "lesson" },
      { lessonId: 12 },
      { lessonId: "12", via: "lesson" },
      { lessonId: 0, via: "lesson" },
      { lessonId: -1, via: "lesson" },
      { lessonId: 1.5, via: "lesson" },
      { lessonId: 12, via: "quiz" },
      { lessonId: 12, via: "exercise" },
      { lessonId: 12, via: null },
    ]) {
      expect(
        progressWrite.safeParse(input).success,
        JSON.stringify(input),
      ).toBe(false);
    }
  });

  it("strips a user id the caller sends, so the route can only use the session's", () => {
    expect(
      progressWrite.parse({
        lessonId: 12,
        via: "lesson",
        userId: "x",
        user_id: "y",
      }),
    ).toEqual({ lessonId: 12, via: "lesson" });
  });
});

describe("quiz answer schema (TM-U15)", () => {
  it.each(["a", "b", "c", "d"] as const)("accepts option %s", (answer) => {
    expect(quizAnswerWrite.parse({ exerciseId: 7, answer })).toEqual({
      exerciseId: 7,
      answer,
    });
  });

  it("refuses a missing or malformed question id and anything that is not one of the four options", () => {
    for (const input of [
      {},
      { exerciseId: 7 },
      { answer: "a" },
      { exerciseId: "7", answer: "a" },
      { exerciseId: 0, answer: "a" },
      { exerciseId: -1, answer: "a" },
      { exerciseId: 1.5, answer: "a" },
      { exerciseId: 7, answer: "e" },
      { exerciseId: 7, answer: "A" },
      { exerciseId: 7, answer: " a" },
      { exerciseId: 7, answer: "" },
      { exerciseId: 7, answer: null },
    ])
      expect(
        quizAnswerWrite.safeParse(input).success,
        JSON.stringify(input),
      ).toBe(false);
  });

  it("strips a user, lesson or course the caller sends", () => {
    expect(
      quizAnswerWrite.parse({
        exerciseId: 7,
        answer: "a",
        userId: "x",
        lessonId: 1,
        courseId: 2,
      }),
    ).toEqual({ exerciseId: 7, answer: "a" });
  });
});
