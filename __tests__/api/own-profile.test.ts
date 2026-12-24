// TM-U14 AC1, AC5–8. Each identity and its provisioned profile belong to this scope.
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { afterAllCleanup } from "../helpers/api-timeout-note";
import { apiTestEnv, startApi, type RunningApi } from "../helpers/api-process";
import {
  apiSessions,
  bearer,
  type MintedSession,
} from "../helpers/api-session";
const stack = inject("apiStack"),
  sessions = apiSessions(stack),
  { scope } = sessions;
let api: RunningApi,
  learner: MintedSession,
  admin: MintedSession,
  missing: MintedSession;
const blank = { full_name: null, province: null, gender: null, dob: null };
const fields = {
  full_name: "New",
  gender: "legacy",
  dob: "2000-02-29",
  province: "Hà Nội",
};
const path = (u: MintedSession) => u.userId + "/avatar_123_my_image.png";
async function row(u: MintedSession) {
  const { data, error } = await scope.db
    .from("profiles")
    .select("*")
    .eq("id", u.userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
beforeAll(async () => {
  learner = await sessions.mint("profile-a");
  admin = await sessions.mint("profile-b");
  missing = await sessions.mint("profile-c");
  for (const [u, role] of [
    [learner, "user"],
    [admin, "admin"],
  ] as const) {
    const { error } = await scope.db
      .from("profiles")
      .update({ full_name: role, role, avatar_url: role + ".png" })
      .eq("id", u.userId);
    if (error) throw error;
  }
  expect(await row(missing)).toBeTruthy();
  const { error } = await scope.db
    .from("profiles")
    .delete()
    .eq("id", missing.userId);
  if (error) throw error;
  expect(await row(missing)).toBeNull();
  api = await startApi(apiTestEnv(stack));
});
afterAll(
  afterAllCleanup("own profile", () => [
    () => api?.stop(),
    () => sessions.cleanup(),
  ]),
);
function request(
  u?: MintedSession,
  query = "",
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return fetch(api.url + "/api/profile/me" + query, {
    method: body ? "POST" : "GET",
    headers: {
      ...(u ? bearer(u) : {}),
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
const send = (u: MintedSession, body: unknown) => request(u, "", body);
async function success(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}
const all = () => Promise.all([row(learner), row(admin), row(missing)]);
it("[P1] requires a session on every view and write, and refuses a cross-site write", async () => {
  const before = await all();
  for (const view of ["header", "details", "finish"])
    expect((await request(undefined, "?view=" + view)).status).toBe(401);
  expect((await request(learner, "?id=" + admin.userId, fields)).status).toBe(
    400,
  );
  expect((await request(undefined, "", fields)).status).toBe(401);
  expect(
    (
      await request(undefined, "", fields, {
        cookie: learner.cookie,
        "sec-fetch-site": "cross-site",
      })
    ).status,
  ).toBe(403);
  expect(await all()).toEqual(before);
});
it("[P2] returns only the actor's requested fields", async () => {
  for (const [u, role] of [
    [learner, "user"],
    [admin, "admin"],
  ] as const) {
    const avatar_url = role + ".png";
    expect(await success(await request(u, "?view=details"))).toEqual({
      ...blank,
      full_name: role,
      avatar_url,
    });
    expect(await success(await request(u, "?view=header"))).toEqual({
      role,
      avatar_url,
    });
    expect(await success(await request(u, "?view=finish"))).toEqual({
      full_name: role,
    });
    for (const query of ["", "?view=all", "?view=details&id=" + missing.userId])
      expect((await request(u, query)).status).toBe(400);
  }
});
for (const [id, extra] of [
  ["P7", () => [{ role: "admin" }, { phone: "123" }, { created_at: null }]],
  [
    "P8",
    (u: MintedSession) => [
      { userId: u === admin ? learner.userId : admin.userId },
      { id: u === admin ? learner.userId : admin.userId },
    ],
  ],
  [
    "K3",
    (u: MintedSession) => [
      { email: "new@devspace.test" },
      { email: null },
      { email: u.email },
      { email: null, role: "admin" },
    ],
  ],
  ["P18", () => [{ id: missing.userId }]],
  ["P14 identity", (u: MintedSession) => [{ id: u.userId }]],
] as const) {
  it(
    "[" + id + "] refuses protected keys atomically for both roles",
    async () => {
      const before = await all();
      for (const u of [learner, admin])
        for (const bad of extra(u)) {
          expect((await send(u, { ...fields, ...bad })).status).toBe(400);
          expect(await all()).toEqual(before);
        }
    },
  );
}
it("rejects invalid dates, foreign, ambiguous and absolute object references", async () => {
  const before = await all();
  for (const bad of [
    { dob: "2025-02-29" },
    { dob: "0000-01-01" },
    { avatar_url: null },
    ...[
      path(admin),
      "https://example.com/" + path(learner),
      path(learner) + "/../x",
      path(learner) + "%2fx",
      path(learner) + "?x",
    ].map((avatarPath) => ({ avatarPath })),
  ])
    expect((await send(learner, { ...fields, ...bad })).status).toBe(400);
  expect(await all()).toEqual(before);
});
it("cannot create a missing profile", async () => {
  expect((await request(missing, "?view=details")).status).toBe(404);
  expect((await send(missing, fields)).status).toBe(404);
  expect(await row(missing)).toBeNull();
});
it("[P14] saves five fields, preserves identity and leaves the avatar unchanged on clearing text", async () => {
  for (const u of [learner, admin]) {
    const before = await row(u),
      other = u === learner ? admin : learner,
      foreign = await row(other);
    const avatarPath = path(u),
      avatar_url =
        stack.apiUrl + "/storage/v1/object/public/avatars/" + avatarPath;
    expect(await success(await send(u, { ...fields, avatarPath }))).toEqual({
      ...fields,
      avatar_url,
    });
    expect(await row(u)).toEqual({ ...before, ...fields, avatar_url });
    expect(await success(await request(u, "?view=details"))).toEqual({
      ...fields,
      avatar_url,
    });
    expect(await success(await send(u, blank))).toEqual({
      ...blank,
      avatar_url,
    });
    expect(await row(u)).toEqual({ ...before, ...blank, avatar_url });
    expect(await row(other)).toEqual(foreign);
  }
});
