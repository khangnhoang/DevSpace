"use server";

import { unstable_rethrow } from "next/navigation";
import { apiFetch } from "@/lib/api.server";
import {
  callApi,
  completionResult,
  progressAnswer,
  progressWriteAnswer,
  quizAnswerResult,
  quizGradeAnswer,
  type CompletionResult,
  type QuizAnswerResult,
} from "@/lib/my-learning-api";
import {
  learnProgressQuery,
  progressWrite,
  quizAnswerWrite,
} from "@/lib/schemas/learn";
import { parseFailure } from "@/lib/schemas/parse-failure";
import { queryValue } from "@/lib/learn-api";

// Progress writes and the sidebar's refetch through the API (TM-U13). The API takes the user from the session and
// checks access to the lesson's own course (unit decision 1); these actions keep their own parse and forward.

// The complete button of a lesson: a lesson with exercises saves nothing and reports them, so the button opens its quiz.
export async function completeLesson(
  lessonId: number,
): Promise<CompletionResult> {
  const parsed = progressWrite.safeParse({ lessonId, via: "lesson" });
  if (!parsed.success) return { error: parseFailure(parsed.error) };
  return completionResult(
    await callApi(
      "progress write",
      () =>
        apiFetch("/api/learn/progress", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        }),
      progressWriteAnswer(parsed.data.via),
      200,
      unstable_rethrow,
    ),
  );
}

// One answer of a lesson's quiz (TM-U15): the API grades it, stores it and completes the lesson with the last one.
export async function submitQuizAnswer(
  exerciseId: number,
  answer: string,
): Promise<QuizAnswerResult> {
  const parsed = quizAnswerWrite.safeParse({ exerciseId, answer });
  if (!parsed.success) return { error: parseFailure(parsed.error) };
  return quizAnswerResult(
    await callApi(
      "quiz answer",
      () =>
        apiFetch("/api/learn/quiz/answer", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        }),
      quizGradeAnswer,
      200,
      unstable_rethrow,
    ),
  );
}

// The caller's completed lessons of a course, for the sidebar's refetch after a completion or a return to the tab.
export async function getCourseProgress(
  courseSlug: string,
): Promise<{ completedLessonIds: number[] } | { error: string }> {
  const parsed = learnProgressQuery.safeParse({ course: courseSlug });
  if (!parsed.success) return { error: parseFailure(parsed.error) };
  const answer = await callApi(
    "course progress",
    () =>
      apiFetch(`/api/learn/progress?course=${queryValue(parsed.data.course)}`),
    progressAnswer,
    200,
    unstable_rethrow,
  );
  if (answer.status !== "ok") return { error: "Không thể tải tiến độ." };
  return { completedLessonIds: answer.data.completedLessonIds };
}
