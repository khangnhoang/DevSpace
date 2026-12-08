"use server";

import { unstable_rethrow } from "next/navigation";
import { apiFetch } from "@/lib/api.server";
import {
  callApi,
  continueAnswer,
  COURSE_STATE_FAILED,
  courseStateAnswer,
  courseStateResult,
  dashboardAnswer,
  type CourseStateResult,
} from "@/lib/my-learning-api";
import { buildDashboardCourses } from "@/lib/profile-courses";
import { courseIdSchema } from "@/lib/schemas/enrollment";
import { parseFailure } from "@/lib/schemas/parse-failure";
import type { DashboardCourse } from "@/lib/types";

// The course page's enrollment state and continue link, and the profile's course dashboard, through the API (TM-U13).
// Each answer holds the caller's own rows only; the API takes the user from the session.

export async function getMyCourseState(
  courseId: number,
): Promise<CourseStateResult> {
  const parsed = courseIdSchema.safeParse(courseId);
  if (!parsed.success) return { error: parseFailure(parsed.error) };
  return courseStateResult(
    await callApi(
      "course state",
      () => apiFetch(`/api/courses/${parsed.data}/me`),
      courseStateAnswer,
      200,
      unstable_rethrow,
    ),
  );
}

// Read when "Tiếp tục học" is pressed, so a lesson completed in another tab after the page opened counts (AC7).
export async function getContinueLesson(
  courseId: number,
): Promise<{ lessonSlug: string | null } | { error: string }> {
  const parsed = courseIdSchema.safeParse(courseId);
  if (!parsed.success) return { error: parseFailure(parsed.error) };
  const answer = await callApi(
    "continue lesson",
    () => apiFetch(`/api/courses/${parsed.data}/continue`),
    continueAnswer,
    200,
    unstable_rethrow,
  );
  if (answer.status !== "ok") return { error: COURSE_STATE_FAILED };
  return answer.data;
}

// The dashboard is built here from the API's rows (buildDashboardCourses imports lib/lesson-order through the `@/`
// alias, which the API build does not resolve). A failure is an error, never an empty list (AC9).
export async function getMyDashboard(): Promise<
  { courses: DashboardCourse[] } | { error: string }
> {
  const answer = await callApi(
    "profile courses",
    () => apiFetch("/api/profile/courses"),
    dashboardAnswer,
    200,
    unstable_rethrow,
  );
  if (answer.status !== "ok")
    return { error: "Không thể tải khóa học của bạn" };
  const { courses, lessons, progress, enrollments } = answer.data;
  return {
    courses: buildDashboardCourses(courses, lessons, progress, enrollments),
  };
}
