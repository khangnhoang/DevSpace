import { it, expect, vi } from "vitest";
import {
  readHeader,
  readProfile,
  readFinish,
  saveProfile,
} from "@/app/action/profile";
import { profileUpdate } from "@/lib/schemas/own-profile";
vi.mock("server-only", () => ({}));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api.server", () => ({ apiFetch }));
const key = crypto.randomUUID(),
  fields = { full_name: "Name", gender: null, province: null, dob: null };
it("validates normalized values and rejects malformed paths, calendar dates and protected fields locally", async () => {
  expect(
    profileUpdate.parse({ ...fields, gender: "other", dob: "2000-02-29" })
      .gender,
  ).toBe("other");
  for (const bad of [
    { role: "admin" },
    { dob: "1900-02-29" },
    { dob: "" },
    { email: null },
    { avatarPath: key + "/avatar_1_%2e%2e" },
    { avatarPath: key + "/avatar_1_../x" },
  ]) {
    expect(await saveProfile({ ...fields, ...bad }, key)).toEqual({
      status: "refused",
      code: 400,
    });
  }
  expect(apiFetch).not.toHaveBeenCalled();
});
it("rejects a wrong projection, bad acknowledgement, redirect or timeout and preserves a session refusal", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const read of [readHeader, readFinish, readProfile]) {
      apiFetch.mockResolvedValueOnce(
        Response.json({ ...fields, avatar_url: null, email: "private" }),
      );
      expect(await read(key)).toEqual({ status: "unavailable" });
    }
    for (const response of [
      Response.json({ ...fields, full_name: "different", avatar_url: null }),
      new Response(null, { status: 302 }),
      new Response(null, { status: 504 }),
      new Response(null, { status: 201 }),
    ]) {
      apiFetch.mockResolvedValueOnce(response);
      expect(await saveProfile(fields, key)).toEqual({ status: "unavailable" });
    }
    apiFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await readProfile(key)).toEqual({ status: "refused", code: 401 });
    expect(JSON.stringify(log.mock.calls)).not.toContain("email");
  } finally {
    log.mockRestore();
  }
});
// The API vetoes a queued action after an account switch only when Next sends the session it was made for.
it("sends the expected session with a read and a write, and refuses a malformed one without a call", async () => {
  apiFetch.mockReset();
  apiFetch.mockImplementation(async () =>
    Response.json({ ...fields, avatar_url: null }),
  );
  expect((await readProfile(key)).status).toBe("ok");
  expect((await saveProfile(fields, key)).status).toBe("ok");
  expect(
    apiFetch.mock.calls.map(([path, init]) => [
      path,
      init.method,
      new Headers(init.headers).get("x-expected-session"),
    ]),
  ).toEqual([
    ["/api/profile/me?view=details", undefined, key],
    ["/api/profile/me", "POST", key],
  ]);
  apiFetch.mockClear();
  for (const result of [
    await readProfile("not-a-session"),
    await saveProfile(fields, ""),
  ])
    expect(result).toEqual({ status: "refused", code: 400 });
  expect(apiFetch).not.toHaveBeenCalled();
});
