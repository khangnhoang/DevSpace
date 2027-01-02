import { z } from "zod";

// The answers of the TM-U13 routes (enrollment, progress, course state, dashboard) and the mapping of a response to
// what a server action or a page does. No Next or Supabase import, so a unit test runs it with a fake call; the server
// code that calls the API through `apiFetch` is in app/action/*.ts and lib/learn.server.ts. Every success body is
// parsed with its route's schema before use (G3): a body that does not match is an unavailable API, never data guessed
// from a shape.

export const enrollAnswer = z.object({ slug: z.string().min(1) });

export const progressAnswer = z.object({
  completedLessonIds: z.array(z.number().int()),
  allowedLesson: z
    .object({ id: z.number().int(), slug: z.string().min(1) })
    .nullable(),
});

// The write's answer by the path it took: a lesson completion saves a lesson without exercises and reports one with
// them; a quiz completion saves a lesson with exercises. Any other pair is a contract break, so an unavailable API,
// never a save shown as done or a silent no-op (TM-U13 AC9, G3).
const PROGRESS_WRITE_ANSWERS = {
  lesson: z.union([
    z.object({ saved: z.literal(true), hasExercise: z.literal(false) }),
    z.object({ saved: z.literal(false), hasExercise: z.literal(true) }),
  ]),
  quiz: z.object({ saved: z.literal(true), hasExercise: z.literal(true) }),
};

export function progressWriteAnswer(
  via: "lesson" | "quiz",
): z.ZodType<{ saved: boolean; hasExercise: boolean }> {
  return PROGRESS_WRITE_ANSWERS[via];
}

export const courseStateAnswer = z.object({ enrolled: z.boolean() });

export const continueAnswer = z.object({ lessonSlug: z.string().nullable() });

export const dashboardAnswer = z.object({
  courses: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      slug: z.string(),
      image_url: z.string().nullable(),
    }),
  ),
  lessons: z.array(
    z.object({
      id: z.number().int(),
      slug: z.string(),
      course_id: z.number().int(),
      order_index: z.number().int().nullable(),
      created_at: z.string(),
      chapters: z
        .object({
          id: z.number().int(),
          order_index: z.number().int().nullable(),
        })
        .nullable(),
    }),
  ),
  progress: z.array(
    z.object({
      lesson_id: z.number().int(),
      completed_at: z.string().nullable(),
    }),
  ),
  enrollments: z.array(
    z.object({ course_id: z.number().int(), created_at: z.string() }),
  ),
});

export type ProgressAnswer = z.output<typeof progressAnswer>;
export type DashboardAnswer = z.output<typeof dashboardAnswer>;

// The API's own refusals by status; anything else (a 5xx, a network error, a redirect, a success body of the wrong
// shape, an unexpected status) is `unavailable`, which no caller turns into a refusal or into empty data.
export type ApiCall<T> =
  | { status: "ok"; data: T }
  | { status: "refused"; code: 400 | 401 | 403 | 404 | 409 }
  | { status: "unavailable" };

type Parser<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
};

const REFUSALS = new Set([400, 401, 403, 404, 409]);

// `rethrow` lets the Next side pass `unstable_rethrow`. The log names the route, a status or the type of an error
// only: never the body, a cookie or a field of the answer.
export async function callApi<T>(
  route: string,
  call: () => Promise<Response>,
  schema: Parser<T>,
  success: 200 | 201 = 200,
  rethrow: (error: unknown) => void = () => {},
): Promise<ApiCall<T>> {
  let response: Response;
  try {
    response = await call();
  } catch (error) {
    rethrow(error);
    console.error(
      `${route}: the API call failed`,
      error instanceof Error ? error.name : "unknown error",
    );
    return { status: "unavailable" };
  }
  if (REFUSALS.has(response.status))
    return {
      status: "refused",
      code: response.status as 400 | 401 | 403 | 404 | 409,
    };
  if (response.status !== success) {
    console.error(`${route}: the API answered ${response.status}`);
    return { status: "unavailable" };
  }
  try {
    const parsed = schema.safeParse(await response.json());
    if (parsed.success) return { status: "ok", data: parsed.data };
  } catch (error) {
    console.error(
      `${route}: the API answer could not be read`,
      error instanceof Error ? error.name : "unknown error",
    );
    return { status: "unavailable" };
  }
  console.error(`${route}: the API answer does not match its schema`);
  return { status: "unavailable" };
}

// The result shape of enrollCourse, unchanged from the Supabase version (its callers test `"error" in result`).
export type EnrollResult = { success: true; slug: string } | { error: string };

export const ENROLL_MESSAGES = {
  unauthenticated: "Bạn chưa đăng nhập",
  missing: "Khóa học không tồn tại",
  paid: "Khóa học có phí, vui lòng thanh toán để đăng ký",
  already: "Bạn đã đăng ký khóa học này.",
  failed: "Không thể đăng ký khóa học. Vui lòng thử lại.",
  invalid: "Dữ liệu không hợp lệ.",
} as const;

export function enrollResult(answer: ApiCall<{ slug: string }>): EnrollResult {
  if (answer.status === "ok") return { success: true, slug: answer.data.slug };
  if (answer.status === "unavailable") return { error: ENROLL_MESSAGES.failed };
  switch (answer.code) {
    case 401:
      return { error: ENROLL_MESSAGES.unauthenticated };
    case 403:
      return { error: ENROLL_MESSAGES.paid };
    case 404:
      return { error: ENROLL_MESSAGES.missing };
    case 409:
      return { error: ENROLL_MESSAGES.already };
    case 400:
      return { error: ENROLL_MESSAGES.invalid };
  }
}

export const PROGRESS_MESSAGES = {
  unauthenticated: "Bạn chưa đăng nhập",
  failed: "Không thể lưu tiến độ.",
} as const;

// A completion: the saved flag and the exercise marker, or an error the button shows as its own toast. A refusal and
// an outage both save nothing, so the learner can press again.
export type CompletionResult =
  { saved: boolean; hasExercise: boolean } | { error: string };

export function completionResult(
  answer: ApiCall<{ saved: boolean; hasExercise: boolean }>,
): CompletionResult {
  if (answer.status === "ok") return answer.data;
  if (answer.status === "refused" && answer.code === 401)
    return { error: PROGRESS_MESSAGES.unauthenticated };
  return { error: PROGRESS_MESSAGES.failed };
}

// One graded quiz answer (TM-U15): right or wrong, and whether the caller's completion of the lesson exists now.
export const quizGradeAnswer = z.object({
  correct: z.boolean(),
  completed: z.boolean(),
});

// `missing` (404) is a question that no longer exists, so the quiz reloads its questions. Every other failure is an
// error that says neither right nor wrong, and the learner can press again.
export type QuizAnswerResult =
  | { correct: boolean; completed: boolean }
  | { missing: true }
  | { error: string };

export const QUIZ_ANSWER_FAILED =
  "Không thể chấm câu trả lời. Vui lòng thử lại.";

export function quizAnswerResult(
  answer: ApiCall<{ correct: boolean; completed: boolean }>,
): QuizAnswerResult {
  if (answer.status === "ok") return answer.data;
  if (answer.status === "refused" && answer.code === 401)
    return { error: PROGRESS_MESSAGES.unauthenticated };
  if (answer.status === "refused" && answer.code === 404)
    return { missing: true };
  return { error: QUIZ_ANSWER_FAILED };
}

// The course page's enrollment state. On that page 401 means "not signed in", which shows the enroll button (G3); any
// other refusal or an outage is the page's access failure state with retry.
export type CourseStateResult = { enrolled: boolean } | { error: string };

export const COURSE_STATE_FAILED = "Không thể kiểm tra trạng thái khóa học.";

export function courseStateResult(
  answer: ApiCall<{ enrolled: boolean }>,
): CourseStateResult {
  if (answer.status === "ok") return answer.data;
  if (answer.status === "refused" && answer.code === 401)
    return { enrolled: false };
  return { error: COURSE_STATE_FAILED };
}

// The lesson page's learning-order check (AC5), as LearnClient ran it in the browser before: an admin skips it; a
// learner may open a completed lesson and the allowed one; with no allowed lesson (no lesson under a chapter) every
// lesson opens. Otherwise the answer is the slug of the allowed lesson to go to, and the asked lesson is not sent.
export function learningOrderRedirect(
  progress: ProgressAnswer,
  lessonId: number,
  isAdmin: boolean,
): string | null {
  const allowed = progress.allowedLesson;
  if (isAdmin || !allowed) return null;
  if (allowed.id === lessonId || progress.completedLessonIds.includes(lessonId))
    return null;
  return allowed.slug;
}
