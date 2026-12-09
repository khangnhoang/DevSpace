import { describe, expect, it, vi } from "vitest";

// The API call and Next's cache are the boundaries; the action's own mapping and the path it revalidates run for real.
const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/api.server", () => ({ apiFetch: mocks.apiFetch }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { enrollCourse } from "@/app/action/enroll";

describe("enrollCourse (TM-U13)", () => {
  it("revalidates the course page the learner enrolled from, at /course/<slug>", async () => {
    mocks.apiFetch.mockResolvedValue(
      Response.json({ slug: "lam-quen-voi-html" }, { status: 201 }),
    );
    expect(await enrollCourse(1)).toEqual({
      success: true,
      slug: "lam-quen-voi-html",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/course/lam-quen-voi-html",
    );
  });

  it("revalidates nothing when the enrollment is refused", async () => {
    mocks.revalidatePath.mockClear();
    mocks.apiFetch.mockResolvedValue(
      Response.json({ message: "Conflict" }, { status: 409 }),
    );
    expect(await enrollCourse(1)).toEqual({
      error: "Bạn đã đăng ký khóa học này.",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
