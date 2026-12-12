import "server-only";
import { z } from "zod";
import { unstable_rethrow } from "next/navigation";
import { apiFetch } from "./api.server";
import { callApi, type ApiCall } from "./my-learning-api";

// A queued action must not silently follow an account switch. The expected session only vetoes mismatches.
export async function privateCall<T>(
  key: string,
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
): Promise<ApiCall<T>> {
  const session = z.uuid().safeParse(key);
  if (!session.success) return { status: "refused", code: 400 };
  const result = await callApi(
    "private data",
    () =>
      apiFetch(path, {
        headers: {
          "x-expected-session": session.data,
          "content-type": "application/json",
        },
        ...(body === undefined
          ? {}
          : { method: "POST", body: JSON.stringify(body) }),
      }),
    schema,
    200,
    unstable_rethrow,
  );
  if (
    result.status === "refused" &&
    ((result.code === 409 && path !== "/api/learn/notes") ||
      (result.code === 404 &&
        path.startsWith("/api/learn/notes") &&
        !path.endsWith("/delete")))
  )
    return { status: "unavailable" };
  return result;
}
