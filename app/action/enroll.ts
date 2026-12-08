"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { apiFetch } from "@/lib/api.server";
import { callApi, enrollAnswer, enrollResult } from "@/lib/my-learning-api";
import { courseIdSchema } from "@/lib/schemas/enrollment";
import { parseFailure } from "@/lib/schemas/parse-failure";

// A free enrollment through the API (TM-U13), which takes the user from the session, the price from the course row, and
// writes the enrollment and every admin's notification in one transaction. The action keeps its own parse and its
// result shape and relies on the API's authentication: a 401 is the sign-in message requireUser() gave before.
export async function enrollCourse(courseId: number) {
  const parsed = courseIdSchema.safeParse(courseId);
  if (!parsed.success) return { error: parseFailure(parsed.error) };

  const result = enrollResult(
    await callApi(
      "enrollCourse",
      () =>
        apiFetch("/api/enrollments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ courseId: parsed.data }),
        }),
      enrollAnswer,
      201,
      unstable_rethrow,
    ),
  );
  if ("success" in result) revalidatePath(`/courses/${result.slug}`);
  return result;
}
