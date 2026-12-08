"use server";

import { unstable_rethrow } from "next/navigation";
import { apiFetch } from "@/lib/api.server";
import {
  callApi,
  completionResult,
  progressAnswer,
  progressWriteAnswer,
  type CompletionResult,
} from "@/lib/my-learning-api";
import { learnProgressQuery, progressWrite } from "@/lib/schemas/learn";
import { parseFailure } from "@/lib/schemas/parse-failure";
import { queryValue } from "@/lib/learn-api";

// Progress writes and the sidebar's refetch through the API (TM-U13). The API takes the user from the session and
// checks access to the lesson's own course (unit decision 1); these actions keep their own parse and forward.

async function writeProgress(
  lessonId: number,
  via: "lesson" | "quiz",
): Promise<CompletionResult> {
  const parsed = progressWrite.safeParse({ lessonId, via });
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

// The complete button of a lesson: a lesson with exercises saves nothing and reports them, so the button opens its quiz.
export async function completeLesson(lessonId: number) {
  return writeProgress(lessonId, "lesson");
}

// The end of a lesson's quiz: saves the completion, ungraded until TM-U15 (TM-P6).
export async function completeQuiz(
  lessonId: number,
): Promise<{ success: true } | { error: string }> {
  const result = await writeProgress(lessonId, "quiz");
  return "error" in result ? result : { success: true };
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
